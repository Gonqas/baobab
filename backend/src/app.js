import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import multer from 'multer';
import { lookup as mimeLookup } from 'mime-types';
import { config } from './config.js';
import { buildMediaUrl, buildPlayerUrl, buildRequestMediaUrl, db, createId, mapVideo, nowIso } from './db.js';
import { createBackup, listBackups } from './backup.js';
import { analyzeVideo, optimizeVideoForTv } from './videoProcessing.js';
import {
  buildPlayerSettings,
  listTvProfiles,
  normalizeBlobPlayback,
  normalizeObjectFit,
  normalizeTvProfile
} from './tvProfiles.js';

const allowedMimeTypes = new Set(['video/mp4', 'video/webm']);
const allowedThumbnailTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const tvAppDir = path.join(config.projectRoot, 'tv-app');
const adminDistDir = path.join(config.projectRoot, 'admin', 'dist');
const thumbnailDir = path.join(config.mediaDir, 'thumbnails');
const mediaEventThrottle = new Map();

function requireAuth(req, res, next) {
  if (req.session?.user) return next();
  return res.status(401).json({ error: 'Necesitas iniciar sesion para acceder al panel.' });
}

function isLocalAdminOrigin(origin) {
  try {
    const url = new URL(origin);
    const host = url.hostname;
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    const isPrivateNetwork = host.startsWith('192.168.') || host.startsWith('10.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
    return port === '5173' && (isLocalHost || isPrivateNetwork);
  } catch (_error) {
    return false;
  }
}

function normalizeKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function requireText(value, fieldName) {
  const clean = String(value || '').trim();
  if (!clean) {
    const err = new Error(`${fieldName} es obligatorio.`);
    err.status = 400;
    throw err;
  }
  return clean;
}

function parseDetails(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch (_error) {
    return { raw: value };
  }
}

function parseIssues(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_error) {
    return [];
  }
}

function mapScreen(row, req) {
  const profileId = normalizeTvProfile(row.playbackProfile);
  return {
    ...row,
    playbackProfile: profileId,
    objectFit: normalizeObjectFit(row.objectFit),
    blobPlayback: normalizeBlobPlayback(row.blobPlayback),
    playerProfile: buildPlayerSettings(row).profile,
    playerUrl: buildPlayerUrl(req, row.key)
  };
}

function mediaUrlForPlayer(req, filename, screenKey, itemId) {
  const url = new URL(buildRequestMediaUrl(req, filename));
  url.searchParams.set('screen', screenKey);
  if (itemId) url.searchParams.set('item', itemId);
  return url.toString();
}

function requestIp(req) {
  return String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
}

function insertPlayerEvent({ screenKey, level = 'info', type, message, details }) {
  try {
    db.prepare(`
      INSERT INTO player_events (id, screenKey, level, type, message, details, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      createId('evt'),
      String(screenKey || '').slice(0, 120),
      String(level || 'info').slice(0, 20),
      String(type || 'player').slice(0, 60),
      String(message || 'Player event').slice(0, 400),
      details ? JSON.stringify(details).slice(0, 3000) : null,
      nowIso()
    );
  } catch (error) {
    console.warn('No se pudo registrar evento del reproductor:', error.message);
  }
}

function shouldLogMediaRequest(screenKey, itemId, statusCode) {
  const now = Date.now();
  const key = `${screenKey}:${itemId || 'unknown'}:${statusCode}`;
  const last = mediaEventThrottle.get(key) || 0;
  if (now - last < 30000) return false;
  mediaEventThrottle.set(key, now);
  if (mediaEventThrottle.size > 500) {
    for (const [candidate, timestamp] of mediaEventThrottle.entries()) {
      if (now - timestamp > 120000) mediaEventThrottle.delete(candidate);
    }
  }
  return true;
}

function updateVideoRowFromAnalysis(video, stored, analysis, timestamp) {
  db.prepare(`
    UPDATE videos SET
      filename = ?,
      mimeType = ?,
      size = ?,
      duration = ?,
      videoCodec = ?,
      width = ?,
      height = ?,
      fps = ?,
      bitrate = ?,
      tvReady = ?,
      optimizationStatus = ?,
      optimizationMessage = ?,
      compatibilityStatus = ?,
      compatibilityIssues = ?,
      optimizedAt = ?,
      updatedAt = ?
    WHERE id = ?
  `).run(
    stored.filename,
    stored.mimeType,
    stored.size,
    analysis?.duration || video.duration || null,
    analysis?.videoCodec || null,
    analysis?.width || null,
    analysis?.height || null,
    analysis?.fps || null,
    analysis?.bitrate || null,
    analysis?.tvReady ? 1 : 0,
    analysis?.optimizationStatus || 'unknown',
    analysis?.optimizationMessage || null,
    analysis?.compatibilityStatus || 'unknown',
    JSON.stringify(analysis?.compatibilityIssues || []),
    analysis?.optimizationStatus === 'optimized' ? timestamp : video.optimizedAt || null,
    timestamp,
    video.id
  );
}

function getPlaylistWithItems(id, req) {
  const playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
  if (!playlist) return null;

  const items = db.prepare(`
    SELECT pi.*, v.title, v.filename, v.originalName, v.mimeType, v.size, v.duration,
      v.videoCodec, v.width, v.height, v.fps, v.bitrate, v.tvReady, v.optimizationStatus,
      v.optimizationMessage, v.compatibilityStatus, v.compatibilityIssues,
      v.optimizedAt, v.thumbnailFilename
    FROM playlist_items pi
    JOIN videos v ON v.id = pi.videoId
    WHERE pi.playlistId = ?
    ORDER BY pi.sortOrder ASC, pi.createdAt ASC
  `).all(id);

  return {
    ...playlist,
    isActive: Boolean(playlist.isActive),
    items: items.map((item) => ({
      id: item.id,
      playlistId: item.playlistId,
      videoId: item.videoId,
      sortOrder: item.sortOrder,
      enabled: Boolean(item.enabled),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      video: mapVideo({
        id: item.videoId,
        title: item.title,
        filename: item.filename,
        originalName: item.originalName,
        mimeType: item.mimeType,
        size: item.size,
        duration: item.duration,
        videoCodec: item.videoCodec,
        width: item.width,
        height: item.height,
        fps: item.fps,
        bitrate: item.bitrate,
        tvReady: item.tvReady,
        optimizationStatus: item.optimizationStatus,
        optimizationMessage: item.optimizationMessage,
        compatibilityStatus: item.compatibilityStatus,
        compatibilityIssues: item.compatibilityIssues,
        optimizedAt: item.optimizedAt,
        thumbnailFilename: item.thumbnailFilename,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt
      }, req)
    }))
  };
}

const storage = multer.diskStorage({
  destination: (_req, file, cb) => cb(null, file.fieldname === 'thumbnail' ? thumbnailDir : config.mediaDir),
  filename: (_req, file, cb) => {
    const fallbackExt = file.fieldname === 'thumbnail' ? '.jpg' : '.mp4';
    const ext = path.extname(file.originalname).toLowerCase() || fallbackExt;
    const prefix = file.fieldname === 'thumbnail' ? 'thumbfile' : 'vidfile';
    cb(null, `${Date.now()}-${createId(prefix)}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const detectedMime = file.mimetype || mimeLookup(file.originalname);
    if (file.fieldname === 'thumbnail' && !allowedThumbnailTypes.has(detectedMime)) {
      cb(new Error('La miniatura debe ser JPG, PNG o WebP.'));
      return;
    }
    if (file.fieldname !== 'thumbnail' && !allowedMimeTypes.has(detectedMime)) {
      cb(new Error('Solo se permiten videos MP4 o WebM.'));
      return;
    }
    cb(null, true);
  }
});

export function createApp() {
  const app = express();
  const corsOrigins = config.corsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean);

  app.set('trust proxy', true);
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: false,
    frameguard: false,
    strictTransportSecurity: false
  }));
  app.use(morgan('dev', {
    skip: (req) => req.path.startsWith('/media/')
  }));
  app.use(cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (corsOrigins.includes('*') || corsOrigins.includes(origin)) return callback(null, true);
      if (isLocalAdminOrigin(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(
    session({
      name: 'baobab.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        maxAge: 1000 * 60 * 60 * 12
      }
    })
  );

  app.use('/media', (req, res, next) => {
    const screenKey = String(req.query.screen || req.query.screenKey || '').slice(0, 120);
    if (!screenKey) return next();

    const startedAt = Date.now();
    res.on('finish', () => {
      if (!shouldLogMediaRequest(screenKey, req.query.item, res.statusCode)) return;
      insertPlayerEvent({
        screenKey,
        level: res.statusCode >= 400 ? 'warn' : 'info',
        type: 'media_request',
        message: res.statusCode === 206
          ? 'The TV requested a video segment and the server returned 206 Partial Content.'
          : 'The TV requested a media file.',
        details: {
          statusCode: res.statusCode,
          method: req.method,
          path: req.path,
          range: req.get('range') || null,
          contentRange: res.getHeader('Content-Range') || null,
          contentLength: res.getHeader('Content-Length') || null,
          itemId: req.query.item || null,
          ipAddress: requestIp(req),
          elapsedMs: Date.now() - startedAt,
          userAgent: req.get('user-agent') || ''
        }
      });
    });
    return next();
  });

  app.use('/media', express.static(config.mediaDir, {
    setHeaders(res) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable, no-transform');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Timing-Allow-Origin', '*');
    }
  }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'baobab-backend', timestamp: nowIso() });
  });

  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (username === config.adminUser && password === config.adminPassword) {
      req.session.user = { username };
      return res.json({ user: { username } });
    }
    return res.status(401).json({ error: 'Usuario o contrasena incorrectos.' });
  });

  app.post('/api/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('baobab.sid');
      res.json({ ok: true });
    });
  });

  app.get('/api/auth/me', (req, res) => {
    if (!req.session?.user) return res.status(401).json({ error: 'No hay sesion activa.' });
    return res.json({ user: req.session.user });
  });

  app.get('/api/player/status', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT s.id, s.name, s.key, s.assignedPlaylistId, s.playbackProfile, s.objectFit, s.blobPlayback,
        p.name AS playlistName,
        h.status, h.currentItemId, h.currentTitle, h.currentVideoUrl, h.playbackProfile AS activePlaybackProfile,
        h.ipAddress, h.userAgent, h.appVersion, h.lastSeenAt
      FROM screens s
      LEFT JOIN playlists p ON p.id = s.assignedPlaylistId
      LEFT JOIN player_heartbeats h ON h.screenKey = s.key
      ORDER BY s.createdAt ASC
    `).all();
    const latestEvent = db.prepare(`
      SELECT level, type, message, details, createdAt
      FROM player_events
      WHERE screenKey = ?
      ORDER BY createdAt DESC
      LIMIT 1
    `);
    const latestProblem = db.prepare(`
      SELECT level, type, message, details, createdAt
      FROM player_events
      WHERE screenKey = ? AND level IN ('warn', 'error')
      ORDER BY createdAt DESC
      LIMIT 1
    `);
    const currentVideo = db.prepare(`
      SELECT v.title, v.videoCodec, v.width, v.height, v.fps, v.bitrate,
        v.tvReady, v.optimizationStatus, v.optimizationMessage,
        v.compatibilityStatus, v.compatibilityIssues
      FROM playlist_items pi
      JOIN videos v ON v.id = pi.videoId
      WHERE pi.id = ?
    `);
    const now = Date.now();
    res.json({
      screens: rows.map((row) => {
        const lastSeenMs = row.lastSeenAt ? Date.parse(row.lastSeenAt) : null;
        const secondsSinceSeen = lastSeenMs ? Math.round((now - lastSeenMs) / 1000) : null;
        const event = latestEvent.get(row.key);
        const problem = latestProblem.get(row.key);
        const video = row.currentItemId ? currentVideo.get(row.currentItemId) : null;
        return {
          ...mapScreen(row, req),
          isOnline: secondsSinceSeen !== null && secondsSinceSeen <= 90,
          secondsSinceSeen,
          latestEvent: event ? { ...event, details: parseDetails(event.details) } : null,
          latestProblem: problem ? { ...problem, details: parseDetails(problem.details) } : null,
          currentVideo: video ? {
            ...video,
            tvReady: Boolean(video.tvReady),
            compatibilityIssues: parseIssues(video.compatibilityIssues)
          } : null
        };
      })
    });
  });

  app.get('/api/desktop/screens', (req, res) => {
    const screens = db.prepare(`
      SELECT s.id, s.name, s.key, s.assignedPlaylistId, s.playbackProfile, s.objectFit, s.blobPlayback,
        p.name AS playlistName
      FROM screens s
      LEFT JOIN playlists p ON p.id = s.assignedPlaylistId
      ORDER BY s.createdAt ASC
    `).all();
    res.json({
      screens: screens.map((screen) => mapScreen(screen, req))
    });
  });

  app.get('/api/player/profiles', requireAuth, (_req, res) => {
    res.json({ profiles: listTvProfiles() });
  });

  app.get('/api/player/events', requireAuth, (req, res) => {
    const limit = Math.min(Number(req.query.limit || 80), 200);
    const events = db.prepare(`
      SELECT * FROM player_events
      ORDER BY createdAt DESC
      LIMIT ?
    `).all(limit).map((event) => ({
      ...event,
      details: parseDetails(event.details)
    }));
    res.json({ events });
  });

  app.delete('/api/player/events', requireAuth, (_req, res) => {
    db.prepare('DELETE FROM player_events').run();
    res.json({ ok: true });
  });

  app.get('/api/player/:screenKey', (req, res) => {
    const screen = db.prepare('SELECT * FROM screens WHERE key = ?').get(req.params.screenKey);
    if (!screen) return res.status(404).json({ error: 'Pantalla no encontrada.', screen: null, playlist: null, items: [] });

    const playlist = screen.assignedPlaylistId
      ? db.prepare('SELECT * FROM playlists WHERE id = ? AND isActive = 1').get(screen.assignedPlaylistId)
      : null;

    const items = playlist
      ? db.prepare(`
          SELECT pi.id, pi.sortOrder, v.title, v.filename, v.mimeType, v.size, v.duration,
            v.videoCodec, v.width, v.height, v.fps, v.bitrate, v.tvReady,
            v.optimizationStatus, v.optimizationMessage, v.compatibilityStatus, v.compatibilityIssues
          FROM playlist_items pi
          JOIN videos v ON v.id = pi.videoId
          WHERE pi.playlistId = ? AND pi.enabled = 1
          ORDER BY pi.sortOrder ASC, pi.createdAt ASC
        `).all(playlist.id)
      : [];

    return res.json({
      screen: {
        id: screen.id,
        name: screen.name,
        key: screen.key,
        playbackProfile: normalizeTvProfile(screen.playbackProfile),
        objectFit: normalizeObjectFit(screen.objectFit),
        blobPlayback: normalizeBlobPlayback(screen.blobPlayback)
      },
      ...buildPlayerSettings(screen),
      playlist: playlist ? { id: playlist.id, name: playlist.name, updatedAt: playlist.updatedAt } : null,
      items: items.map((item) => ({
        id: item.id,
        title: item.title,
        url: mediaUrlForPlayer(req, item.filename, screen.key, item.id),
        directUrl: buildRequestMediaUrl(req, item.filename),
        sortOrder: item.sortOrder,
        duration: item.duration,
        mimeType: item.mimeType,
        size: item.size,
        videoCodec: item.videoCodec,
        width: item.width,
        height: item.height,
        fps: item.fps,
        bitrate: item.bitrate,
        tvReady: Boolean(item.tvReady),
        optimizationStatus: item.optimizationStatus || 'unknown',
        optimizationMessage: item.optimizationMessage || null,
        compatibilityStatus: item.compatibilityStatus || 'unknown',
        compatibilityIssues: parseIssues(item.compatibilityIssues)
      }))
    });
  });

  app.post('/api/player/:screenKey/heartbeat', (req, res) => {
    const screen = db.prepare('SELECT * FROM screens WHERE key = ?').get(req.params.screenKey);
    if (!screen) return res.status(404).json({ error: 'Pantalla no encontrada.' });
    const timestamp = nowIso();
    const payload = req.body || {};
    db.prepare(`
      INSERT INTO player_heartbeats (
        screenKey, screenId, status, playlistId, playlistName, currentItemId,
        currentTitle, currentVideoUrl, playbackProfile, ipAddress, userAgent, appVersion,
        lastSeenAt, updatedAt
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(screenKey) DO UPDATE SET
        screenId = excluded.screenId,
        status = excluded.status,
        playlistId = excluded.playlistId,
        playlistName = excluded.playlistName,
        currentItemId = excluded.currentItemId,
        currentTitle = excluded.currentTitle,
        currentVideoUrl = excluded.currentVideoUrl,
        playbackProfile = excluded.playbackProfile,
        ipAddress = excluded.ipAddress,
        userAgent = excluded.userAgent,
        appVersion = excluded.appVersion,
        lastSeenAt = excluded.lastSeenAt,
        updatedAt = excluded.updatedAt
    `).run(
      screen.key,
      screen.id,
      String(payload.status || 'online').slice(0, 40),
      payload.playlistId || null,
      payload.playlistName || null,
      payload.currentItemId || null,
      payload.currentTitle || null,
      payload.currentVideoUrl || null,
      payload.playbackProfile || normalizeTvProfile(screen.playbackProfile),
      requestIp(req),
      String(req.get('user-agent') || '').slice(0, 400),
      String(payload.appVersion || '').slice(0, 40),
      timestamp,
      timestamp
    );
    res.json({ ok: true, receivedAt: timestamp });
  });

  app.post('/api/player/:screenKey/events', (req, res) => {
    const screen = db.prepare('SELECT id FROM screens WHERE key = ?').get(req.params.screenKey);
    if (!screen) return res.status(404).json({ error: 'Pantalla no encontrada.' });
    const payload = req.body || {};
    insertPlayerEvent({
      screenKey: req.params.screenKey,
      level: payload.level || 'info',
      type: payload.type || 'player',
      message: payload.message || 'Evento del reproductor',
      details: { ...(payload.details || {}), ipAddress: requestIp(req) }
    });
    res.status(201).json({ ok: true });
  });

  app.get('/api/screens/:key/player-config', (req, res) => {
    const screen = db.prepare('SELECT * FROM screens WHERE key = ?').get(req.params.key);
    if (!screen) return res.status(404).json({ error: 'Pantalla no encontrada.' });
    res.json({ screen: mapScreen(screen, req), ...buildPlayerSettings(screen) });
  });

  app.get('/api/videos', requireAuth, (req, res) => {
    const videos = db.prepare('SELECT * FROM videos ORDER BY createdAt DESC').all().map((row) => mapVideo(row, req));
    res.json({ videos });
  });

  app.post('/api/videos/upload', requireAuth, upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 }
  ]), async (req, res, next) => {
    try {
    const videoFile = req.files?.video?.[0];
    const thumbnailFile = req.files?.thumbnail?.[0];
    if (!videoFile) return res.status(400).json({ error: 'Debes seleccionar un archivo de video.' });
    const title = String(req.body?.title || path.parse(videoFile.originalname).name).trim();
    const requestedDuration = Number(req.body?.duration || 0);
    const shouldOptimize = String(req.body?.optimizeForTv ?? config.autoOptimizeUploads).toLowerCase() !== 'false';
    let storedFilename = videoFile.filename;
    let storedMimeType = videoFile.mimetype;
    let storedSize = videoFile.size;
    let analysis = null;

    if (shouldOptimize) {
      const sourcePath = path.join(config.mediaDir, videoFile.filename);
      const optimizedFilename = `${path.parse(videoFile.filename).name}-tv.mp4`;
      const optimizedPath = path.join(config.mediaDir, optimizedFilename);
      try {
        await optimizeVideoForTv(sourcePath, optimizedPath);
        const stats = fs.statSync(optimizedPath);
        fs.rmSync(sourcePath, { force: true });
        storedFilename = optimizedFilename;
        storedMimeType = 'video/mp4';
        storedSize = stats.size;
        analysis = await analyzeVideo(optimizedPath);
        analysis.tvReady = true;
        analysis.optimizationStatus = 'optimized';
        analysis.optimizationMessage = 'Video optimizado para Smart TV.';
      } catch (error) {
        console.warn('No se pudo optimizar video automaticamente:', error);
        analysis = await analyzeVideo(sourcePath);
        analysis.optimizationStatus = 'needs_optimization';
        analysis.optimizationMessage = `No se pudo optimizar automaticamente. ${analysis.optimizationMessage || error.message}`;
      }
    } else {
      analysis = await analyzeVideo(path.join(config.mediaDir, videoFile.filename));
    }

    const timestamp = nowIso();
    const video = {
      id: createId('vid'),
      title: title || videoFile.originalname,
      filename: storedFilename,
      originalName: videoFile.originalname,
      mimeType: storedMimeType,
      size: storedSize,
      duration: analysis?.duration || (Number.isFinite(requestedDuration) && requestedDuration > 0 ? requestedDuration : null),
      videoCodec: analysis?.videoCodec || null,
      width: analysis?.width || null,
      height: analysis?.height || null,
      fps: analysis?.fps || null,
      bitrate: analysis?.bitrate || null,
      tvReady: analysis?.tvReady ? 1 : 0,
      optimizationStatus: analysis?.optimizationStatus || 'unknown',
      optimizationMessage: analysis?.optimizationMessage || null,
      compatibilityStatus: analysis?.compatibilityStatus || 'unknown',
      compatibilityIssues: JSON.stringify(analysis?.compatibilityIssues || []),
      optimizedAt: analysis?.optimizationStatus === 'optimized' ? timestamp : null,
      thumbnailFilename: thumbnailFile ? `thumbnails/${thumbnailFile.filename}` : null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    db.prepare(`
      INSERT INTO videos (
        id, title, filename, originalName, mimeType, size, duration, videoCodec, width, height,
        fps, bitrate, tvReady, optimizationStatus, optimizationMessage, optimizedAt,
        compatibilityStatus, compatibilityIssues, thumbnailFilename, createdAt, updatedAt
      )
      VALUES (
        @id, @title, @filename, @originalName, @mimeType, @size, @duration, @videoCodec, @width, @height,
        @fps, @bitrate, @tvReady, @optimizationStatus, @optimizationMessage, @optimizedAt,
        @compatibilityStatus, @compatibilityIssues, @thumbnailFilename, @createdAt, @updatedAt
      )
    `).run(video);
    res.status(201).json({ video: mapVideo(video, req) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/videos/:id/analyze', requireAuth, async (req, res, next) => {
    try {
      const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id);
      if (!video) return res.status(404).json({ error: 'Video no encontrado.' });
      const filePath = path.join(config.mediaDir, video.filename);
      const analysis = await analyzeVideo(filePath);
      const timestamp = nowIso();
      updateVideoRowFromAnalysis(video, {
        filename: video.filename,
        mimeType: video.mimeType,
        size: video.size
      }, analysis, timestamp);
      res.json({ video: mapVideo(db.prepare('SELECT * FROM videos WHERE id = ?').get(video.id), req) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/videos/:id/optimize', requireAuth, async (req, res, next) => {
    try {
      const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id);
      if (!video) return res.status(404).json({ error: 'Video no encontrado.' });

      const sourcePath = path.join(config.mediaDir, video.filename);
      if (!fs.existsSync(sourcePath)) return res.status(404).json({ error: 'No se encontro el archivo de video en disco.' });

      const base = path.parse(video.filename).name.replace(/-tv(?:-\d+)?$/, '');
      const optimizedFilename = `${base}-tv-${Date.now()}.mp4`;
      const optimizedPath = path.join(config.mediaDir, optimizedFilename);
      await optimizeVideoForTv(sourcePath, optimizedPath);
      const stats = fs.statSync(optimizedPath);
      const analysis = await analyzeVideo(optimizedPath);
      analysis.tvReady = true;
      analysis.optimizationStatus = 'optimized';
      analysis.optimizationMessage = 'Video optimizado para Smart TV.';
      analysis.compatibilityStatus = 'compatible';
      analysis.compatibilityIssues = [];

      const timestamp = nowIso();
      updateVideoRowFromAnalysis(video, {
        filename: optimizedFilename,
        mimeType: 'video/mp4',
        size: stats.size
      }, analysis, timestamp);

      if (video.filename !== optimizedFilename) fs.rmSync(sourcePath, { force: true });
      res.json({ video: mapVideo(db.prepare('SELECT * FROM videos WHERE id = ?').get(video.id), req) });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/videos/:id', requireAuth, (req, res) => {
    const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id);
    if (!video) return res.status(404).json({ error: 'Video no encontrado.' });
    const affectedPlaylists = db.prepare('SELECT DISTINCT playlistId FROM playlist_items WHERE videoId = ?').all(video.id);
    db.prepare('DELETE FROM videos WHERE id = ?').run(video.id);
    const timestamp = nowIso();
    for (const playlist of affectedPlaylists) {
      db.prepare('UPDATE playlists SET updatedAt = ? WHERE id = ?').run(timestamp, playlist.playlistId);
    }
    fs.rmSync(path.join(config.mediaDir, video.filename), { force: true });
    if (video.thumbnailFilename) {
      fs.rmSync(path.join(config.mediaDir, video.thumbnailFilename), { force: true });
    }
    res.json({ ok: true });
  });

  app.get('/api/screens', requireAuth, (req, res) => {
    const screens = db.prepare(`
      SELECT s.*, p.name AS playlistName
      FROM screens s
      LEFT JOIN playlists p ON p.id = s.assignedPlaylistId
      ORDER BY s.createdAt ASC
    `).all();
    res.json({
      screens: screens.map((screen) => mapScreen(screen, req))
    });
  });

  app.post('/api/screens', requireAuth, (req, res) => {
    const name = requireText(req.body?.name, 'El nombre');
    const key = normalizeKey(req.body?.key || name);
    if (!key) return res.status(400).json({ error: 'La key de pantalla no es valida.' });
    const assignedPlaylistId = req.body?.assignedPlaylistId || null;
    if (assignedPlaylistId && !db.prepare('SELECT id FROM playlists WHERE id = ?').get(assignedPlaylistId)) {
      return res.status(400).json({ error: 'La playlist asignada no existe.' });
    }
    const playbackProfile = normalizeTvProfile(req.body?.playbackProfile);
    const objectFit = normalizeObjectFit(req.body?.objectFit);
    const blobPlayback = normalizeBlobPlayback(req.body?.blobPlayback);
    const timestamp = nowIso();
    const screen = { id: createId('scr'), name, key, assignedPlaylistId, playbackProfile, objectFit, blobPlayback, createdAt: timestamp, updatedAt: timestamp };
    db.prepare(`
      INSERT INTO screens (id, name, key, assignedPlaylistId, playbackProfile, objectFit, blobPlayback, createdAt, updatedAt)
      VALUES (@id, @name, @key, @assignedPlaylistId, @playbackProfile, @objectFit, @blobPlayback, @createdAt, @updatedAt)
    `).run(screen);
    res.status(201).json({ screen: mapScreen(screen, req) });
  });

  app.put('/api/screens/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM screens WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Pantalla no encontrada.' });
    const name = requireText(req.body?.name ?? existing.name, 'El nombre');
    const key = normalizeKey(req.body?.key || existing.key);
    const assignedPlaylistId = req.body?.assignedPlaylistId || null;
    if (assignedPlaylistId && !db.prepare('SELECT id FROM playlists WHERE id = ?').get(assignedPlaylistId)) {
      return res.status(400).json({ error: 'La playlist asignada no existe.' });
    }
    const playbackProfile = normalizeTvProfile(req.body?.playbackProfile || existing.playbackProfile);
    const objectFit = normalizeObjectFit(req.body?.objectFit || existing.objectFit);
    const blobPlayback = normalizeBlobPlayback(req.body?.blobPlayback || existing.blobPlayback);
    const updatedAt = nowIso();
    db.prepare(`
      UPDATE screens SET name = ?, key = ?, assignedPlaylistId = ?, playbackProfile = ?, objectFit = ?, blobPlayback = ?, updatedAt = ? WHERE id = ?
    `).run(name, key, assignedPlaylistId, playbackProfile, objectFit, blobPlayback, updatedAt, existing.id);
    res.json({ screen: mapScreen(db.prepare('SELECT * FROM screens WHERE id = ?').get(existing.id), req) });
  });

  app.delete('/api/screens/:id', requireAuth, (req, res) => {
    const result = db.prepare('DELETE FROM screens WHERE id = ?').run(req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Pantalla no encontrada.' });
    res.json({ ok: true });
  });

  app.get('/api/playlists', requireAuth, (req, res) => {
    const playlists = db.prepare(`
      SELECT p.*,
        COUNT(pi.id) AS itemCount,
        SUM(CASE WHEN pi.enabled = 1 THEN 1 ELSE 0 END) AS enabledItemCount
      FROM playlists p
      LEFT JOIN playlist_items pi ON pi.playlistId = p.id
      GROUP BY p.id
      ORDER BY p.createdAt DESC
    `).all().map((playlist) => ({
      ...playlist,
      isActive: Boolean(playlist.isActive),
      itemCount: playlist.itemCount || 0,
      enabledItemCount: playlist.enabledItemCount || 0
    }));
    res.json({ playlists });
  });

  app.post('/api/playlists', requireAuth, (req, res) => {
    const name = requireText(req.body?.name, 'El nombre');
    const description = String(req.body?.description || '').trim() || null;
    const isActive = req.body?.isActive === undefined ? 1 : req.body.isActive ? 1 : 0;
    const timestamp = nowIso();
    const playlist = { id: createId('pl'), name, description, isActive, createdAt: timestamp, updatedAt: timestamp };
    db.prepare(`
      INSERT INTO playlists (id, name, description, isActive, createdAt, updatedAt)
      VALUES (@id, @name, @description, @isActive, @createdAt, @updatedAt)
    `).run(playlist);
    res.status(201).json({ playlist: getPlaylistWithItems(playlist.id, req) });
  });

  app.get('/api/playlists/:id', requireAuth, (req, res) => {
    const playlist = getPlaylistWithItems(req.params.id, req);
    if (!playlist) return res.status(404).json({ error: 'Playlist no encontrada.' });
    res.json({ playlist });
  });

  app.put('/api/playlists/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM playlists WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Playlist no encontrada.' });
    const name = requireText(req.body?.name ?? existing.name, 'El nombre');
    const description = String(req.body?.description ?? existing.description ?? '').trim() || null;
    const isActive = req.body?.isActive === undefined ? existing.isActive : req.body.isActive ? 1 : 0;
    db.prepare(`
      UPDATE playlists SET name = ?, description = ?, isActive = ?, updatedAt = ? WHERE id = ?
    `).run(name, description, isActive, nowIso(), existing.id);
    res.json({ playlist: getPlaylistWithItems(existing.id, req) });
  });

  app.delete('/api/playlists/:id', requireAuth, (req, res) => {
    const result = db.prepare('DELETE FROM playlists WHERE id = ?').run(req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Playlist no encontrada.' });
    res.json({ ok: true });
  });

  app.post('/api/playlists/:id/items', requireAuth, (req, res) => {
    const playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(req.params.id);
    if (!playlist) return res.status(404).json({ error: 'Playlist no encontrada.' });
    const videoId = requireText(req.body?.videoId, 'El video');
    const video = db.prepare('SELECT id, tvReady, optimizationStatus, optimizationMessage FROM videos WHERE id = ?').get(videoId);
    if (!video) {
      return res.status(400).json({ error: 'El video seleccionado no existe.' });
    }
    if (!video.tvReady && req.body?.allowUnoptimized !== true) {
      return res.status(400).json({
        error: video.optimizationMessage || 'Este video necesita optimizarse antes de anadirlo a una playlist de TV.'
      });
    }
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sortOrder), 0) AS maxOrder FROM playlist_items WHERE playlistId = ?').get(playlist.id).maxOrder;
    const timestamp = nowIso();
    db.prepare(`
      INSERT INTO playlist_items (id, playlistId, videoId, sortOrder, enabled, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(createId('pli'), playlist.id, videoId, maxOrder + 1, req.body?.enabled === false ? 0 : 1, timestamp, timestamp);
    db.prepare('UPDATE playlists SET updatedAt = ? WHERE id = ?').run(timestamp, playlist.id);
    res.status(201).json({ playlist: getPlaylistWithItems(playlist.id, req) });
  });

  app.put('/api/playlists/:id/items/reorder', requireAuth, (req, res) => {
    const playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(req.params.id);
    if (!playlist) return res.status(404).json({ error: 'Playlist no encontrada.' });
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'Debes enviar items para reordenar.' });
    const timestamp = nowIso();
    const update = db.prepare('UPDATE playlist_items SET sortOrder = ?, enabled = COALESCE(?, enabled), updatedAt = ? WHERE id = ? AND playlistId = ?');
    const transaction = db.transaction(() => {
      items.forEach((item, index) => {
        const sortOrder = Number(item.sortOrder || index + 1);
        const enabled = typeof item.enabled === 'boolean' ? (item.enabled ? 1 : 0) : null;
        update.run(sortOrder, enabled, timestamp, item.id, playlist.id);
      });
      db.prepare('UPDATE playlists SET updatedAt = ? WHERE id = ?').run(timestamp, playlist.id);
    });
    transaction();
    res.json({ playlist: getPlaylistWithItems(playlist.id, req) });
  });

  app.delete('/api/playlists/:id/items/:itemId', requireAuth, (req, res) => {
    const result = db.prepare('DELETE FROM playlist_items WHERE id = ? AND playlistId = ?').run(req.params.itemId, req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Item no encontrado en la playlist.' });
    db.prepare('UPDATE playlists SET updatedAt = ? WHERE id = ?').run(nowIso(), req.params.id);
    res.json({ playlist: getPlaylistWithItems(req.params.id, req) });
  });

  app.get('/api/maintenance/backups', requireAuth, (_req, res) => {
    res.json({ backups: listBackups() });
  });

  app.post('/api/maintenance/backup', requireAuth, (_req, res) => {
    res.status(201).json({ backup: createBackup() });
  });

  const playerStaticOptions = {
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  };

  app.use('/tv-app', express.static(tvAppDir, playerStaticOptions));
  app.use('/player/css', express.static(path.join(tvAppDir, 'css'), playerStaticOptions));
  app.use('/player/js', express.static(path.join(tvAppDir, 'js'), playerStaticOptions));
  app.use('/player/images', express.static(path.join(tvAppDir, 'images'), playerStaticOptions));
  app.get('/player/:screenKey', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(tvAppDir, 'index.html'));
  });

  if (fs.existsSync(path.join(adminDistDir, 'index.html'))) {
    app.use('/admin', express.static(adminDistDir));
    app.get(['/admin', '/admin/*'], (_req, res) => {
      return res.sendFile(path.join(adminDistDir, 'index.html'));
    });
  }

  app.use((req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada.' });
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    let message = err.code === 'LIMIT_FILE_SIZE'
      ? `El archivo supera el limite configurado de ${config.maxUploadMb} MB.`
      : err.message || 'Error interno del servidor.';
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      message = 'Ya existe un registro con esa key o nombre unico. Revisa los datos e intentalo de nuevo.';
    }
    res.status(status).json({ error: message });
  });

  return app;
}
