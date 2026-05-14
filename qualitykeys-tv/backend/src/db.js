import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
fs.mkdirSync(config.mediaDir, { recursive: true });
fs.mkdirSync(path.join(config.mediaDir, 'thumbnails'), { recursive: true });

export const db = new Database(config.databasePath);
db.pragma('foreign_keys = ON');

export function nowIso() {
  return new Date().toISOString();
}

export function createId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 18)}`;
}

export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      filename TEXT NOT NULL UNIQUE,
      originalName TEXT NOT NULL,
      mimeType TEXT NOT NULL,
      size INTEGER NOT NULL,
      duration REAL,
      videoCodec TEXT,
      width INTEGER,
      height INTEGER,
      fps REAL,
      bitrate INTEGER,
      tvReady INTEGER NOT NULL DEFAULT 0,
      optimizationStatus TEXT NOT NULL DEFAULT 'unknown',
      optimizationMessage TEXT,
      optimizedAt TEXT,
      thumbnailFilename TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      isActive INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS screens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      key TEXT NOT NULL UNIQUE,
      assignedPlaylistId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (assignedPlaylistId) REFERENCES playlists(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS playlist_items (
      id TEXT PRIMARY KEY,
      playlistId TEXT NOT NULL,
      videoId TEXT NOT NULL,
      sortOrder INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (playlistId) REFERENCES playlists(id) ON DELETE CASCADE,
      FOREIGN KEY (videoId) REFERENCES videos(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_playlist_items_playlist ON playlist_items(playlistId, sortOrder);

    CREATE TABLE IF NOT EXISTS player_heartbeats (
      screenKey TEXT PRIMARY KEY,
      screenId TEXT,
      status TEXT NOT NULL DEFAULT 'online',
      playlistId TEXT,
      playlistName TEXT,
      currentItemId TEXT,
      currentTitle TEXT,
      userAgent TEXT,
      appVersion TEXT,
      lastSeenAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (screenId) REFERENCES screens(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS player_events (
      id TEXT PRIMARY KEY,
      screenKey TEXT NOT NULL,
      level TEXT NOT NULL,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_player_events_created ON player_events(createdAt DESC);
  `);

  ensureColumn('videos', 'thumbnailFilename', 'TEXT');
  ensureColumn('videos', 'videoCodec', 'TEXT');
  ensureColumn('videos', 'width', 'INTEGER');
  ensureColumn('videos', 'height', 'INTEGER');
  ensureColumn('videos', 'fps', 'REAL');
  ensureColumn('videos', 'bitrate', 'INTEGER');
  ensureColumn('videos', 'tvReady', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('videos', 'optimizationStatus', "TEXT NOT NULL DEFAULT 'unknown'");
  ensureColumn('videos', 'optimizationMessage', 'TEXT');
  ensureColumn('videos', 'optimizedAt', 'TEXT');
  ensureColumn('player_heartbeats', 'appVersion', 'TEXT');
}

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((existing) => existing.name === column)) {
    db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  }
}

export function mapVideo(row, req) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    filename: row.filename,
    originalName: row.originalName,
    mimeType: row.mimeType,
    size: row.size,
    duration: row.duration,
    videoCodec: row.videoCodec,
    width: row.width,
    height: row.height,
    fps: row.fps,
    bitrate: row.bitrate,
    tvReady: Boolean(row.tvReady),
    optimizationStatus: row.optimizationStatus || 'unknown',
    optimizationMessage: row.optimizationMessage || null,
    optimizedAt: row.optimizedAt || null,
    thumbnailUrl: row.thumbnailFilename ? buildMediaUrl(req, row.thumbnailFilename) : null,
    url: buildMediaUrl(req, row.filename),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

export function buildBaseUrl(req) {
  if (config.publicBaseUrl) return config.publicBaseUrl.replace(/\/$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

export function buildRequestBaseUrl(req) {
  return `${req.protocol}://${req.get('host')}`;
}

export function buildMediaUrl(req, filename) {
  const encodedPath = String(filename).split('/').map((part) => encodeURIComponent(part)).join('/');
  return `${buildBaseUrl(req)}/media/${encodedPath}`;
}

export function buildRequestMediaUrl(req, filename) {
  const encodedPath = String(filename).split('/').map((part) => encodeURIComponent(part)).join('/');
  return `${buildRequestBaseUrl(req)}/media/${encodedPath}`;
}

export function buildPlayerUrl(req, screenKey) {
  return `${buildBaseUrl(req)}/player/${encodeURIComponent(screenKey)}`;
}
