const { app, BrowserWindow, ipcMain, shell, clipboard, dialog, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');

const APP_NAME = 'Baobab';
const DEFAULT_PORT = 4000;
const managedLogs = [];
const gotSingleInstanceLock = app.requestSingleInstanceLock();

let mainWindow = null;
let backendProcess = null;
let backendStarting = false;
let selectedIp = null;

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

function desktopLogPath() {
  return path.join(app.getPath('userData'), 'baobab-desktop.log');
}

function writeDesktopLog(line) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.appendFileSync(desktopLogPath(), `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch (_error) {
    // El log no debe impedir que la aplicacion arranque.
  }
}

process.on('uncaughtException', (error) => {
  writeDesktopLog(`uncaughtException: ${error.stack || error.message || error}`);
});

process.on('unhandledRejection', (error) => {
  writeDesktopLog(`unhandledRejection: ${error && error.stack ? error.stack : error}`);
});

function isPackaged() {
  return app.isPackaged;
}

function projectRoot() {
  if (isPackaged()) return path.join(process.resourcesPath, 'baobab');
  return path.resolve(__dirname, '..', '..');
}

function backendDir() {
  return path.join(projectRoot(), 'backend');
}

function bundledNodePath() {
  return path.join(projectRoot(), 'runtime', 'node.exe');
}

function adminUrl() {
  return `http://localhost:${getConfig().port || DEFAULT_PORT}/admin`;
}

function healthUrl() {
  return `http://localhost:${getConfig().port || DEFAULT_PORT}/api/health`;
}

function mediaDir() {
  const config = readEnv();
  return resolveBackendPath(config.MEDIA_DIR || './storage/media');
}

function backupDir() {
  const config = readEnv();
  return resolveBackendPath(config.BACKUP_DIR || './storage/backups');
}

function ffmpegPath() {
  const candidates = [
    path.join(projectRoot(), 'tools', 'ffmpeg', 'ffmpeg.exe'),
    path.join(projectRoot(), 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
    path.join(projectRoot(), 'desktop', 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
    path.join(__dirname, '..', '..', 'node_modules', 'ffmpeg-static', 'ffmpeg.exe')
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

function dbDir() {
  const config = readEnv();
  return path.dirname(resolveBackendPath(config.DATABASE_PATH || './storage/db/baobab.sqlite'));
}

function envPath() {
  if (isPackaged()) return path.join(app.getPath('userData'), 'backend.env');
  return path.join(backendDir(), '.env');
}

function envExamplePath() {
  return path.join(backendDir(), '.env.example');
}

function desktopDataDir() {
  return path.join(app.getPath('userData'), 'data');
}

function resolveBackendPath(value) {
  if (path.isAbsolute(value)) return value;
  return path.resolve(backendDir(), value);
}

function pushLog(line) {
  const message = String(line || '').trimEnd();
  if (!message) return;
  const stamped = `[${new Date().toLocaleString('es-ES')}] ${message}`;
  writeDesktopLog(message);
  managedLogs.push(stamped);
  while (managedLogs.length > 500) managedLogs.shift();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('backend:log', stamped);
  }
}

function parseEnv(content) {
  const result = {};
  String(content || '').split(/\r?\n/).forEach((line) => {
    if (!line || /^\s*#/.test(line) || !line.includes('=')) return;
    const index = line.indexOf('=');
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    result[key] = value;
  });
  return result;
}

function stringifyEnv(values) {
  const order = [
    'PORT',
    'HOST',
    'ADMIN_USER',
    'ADMIN_PASSWORD',
    'SESSION_SECRET',
    'DATABASE_PATH',
    'MEDIA_DIR',
    'MAX_UPLOAD_MB',
    'CORS_ORIGIN',
    'PUBLIC_BASE_URL',
    'AUTO_OPTIMIZE_UPLOADS',
    'NODE_ENV',
    'BACKUP_ON_START',
    'BACKUP_DIR'
  ];
  const lines = [];
  order.forEach((key) => {
    if (values[key] !== undefined) lines.push(`${key}=${values[key]}`);
  });
  Object.keys(values).sort().forEach((key) => {
    if (!order.includes(key)) lines.push(`${key}=${values[key]}`);
  });
  return `${lines.join('\n')}\n`;
}

function readEnv() {
  ensureEnv();
  return parseEnv(fs.readFileSync(envPath(), 'utf8'));
}

function readEnvWithoutEnsure() {
  if (!fs.existsSync(envPath())) return {};
  return parseEnv(fs.readFileSync(envPath(), 'utf8'));
}

function writeEnv(values) {
  fs.writeFileSync(envPath(), stringifyEnv(values), 'utf8');
}

function ensureEnv() {
  fs.mkdirSync(backendDir(), { recursive: true });
  if (!fs.existsSync(envPath())) {
    if (fs.existsSync(envExamplePath())) {
      fs.copyFileSync(envExamplePath(), envPath());
    } else {
      fs.writeFileSync(envPath(), '', 'utf8');
    }
  }

  const env = readEnvWithoutEnsure();
  const ip = selectedIp || getPreferredIp();
  let changed = false;
  let generatedPassword = '';

  function setDefault(key, value) {
    if (!env[key]) {
      env[key] = value;
      changed = true;
    }
  }

  setDefault('PORT', String(DEFAULT_PORT));
  env.HOST = '0.0.0.0';
  setDefault('ADMIN_USER', 'admin');
  if (!env.ADMIN_PASSWORD) {
    generatedPassword = crypto.randomBytes(12).toString('base64url');
    env.ADMIN_PASSWORD = generatedPassword;
    changed = true;
  }
  setDefault('SESSION_SECRET', crypto.randomBytes(48).toString('hex'));
  setDefault('MAX_UPLOAD_MB', '500');
  setDefault('AUTO_OPTIMIZE_UPLOADS', 'true');
  setDefault('NODE_ENV', 'production');
  setDefault('BACKUP_ON_START', 'false');

  if (['cambia-esta-contrasena', 'change-this-password-before-use', 'admin123', 'baobab-admin'].includes(String(env.ADMIN_PASSWORD || '').trim())) {
    generatedPassword = crypto.randomBytes(12).toString('base64url');
    env.ADMIN_PASSWORD = generatedPassword;
    changed = true;
  }

  if (['cambia-este-secreto-largo', 'change-this-long-random-secret', 'dev-session-secret-change-me'].includes(String(env.SESSION_SECRET || '').trim())) {
    env.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
    changed = true;
  }

  if (isPackaged() && env.NODE_ENV !== 'production') {
    env.NODE_ENV = 'production';
    changed = true;
  }

  if (isPackaged()) {
    const data = desktopDataDir();
    if (!env.DATABASE_PATH || !path.isAbsolute(env.DATABASE_PATH)) {
      env.DATABASE_PATH = path.join(data, 'db', 'baobab.sqlite');
      changed = true;
    }
    if (!env.MEDIA_DIR || !path.isAbsolute(env.MEDIA_DIR)) {
      env.MEDIA_DIR = path.join(data, 'media');
      changed = true;
    }
    if (!env.BACKUP_DIR || !path.isAbsolute(env.BACKUP_DIR)) {
      env.BACKUP_DIR = path.join(data, 'backups');
      changed = true;
    }
  } else {
    setDefault('DATABASE_PATH', './storage/db/baobab.sqlite');
    setDefault('MEDIA_DIR', './storage/media');
    setDefault('BACKUP_DIR', './storage/backups');
  }

  if (shouldRefreshPublicBaseUrl(env.PUBLIC_BASE_URL, ip)) {
    env.PUBLIC_BASE_URL = `http://${ip}:${env.PORT || DEFAULT_PORT}`;
    changed = true;
  }

  if (!env.CORS_ORIGIN) {
    env.CORS_ORIGIN = `http://localhost:5173,http://127.0.0.1:5173,http://${ip}:5173`;
    changed = true;
  }

  if (changed) {
    writeEnv(env);
    if (generatedPassword) {
      const firstRunPath = path.join(app.getPath('userData'), 'first-run-admin.txt');
      fs.writeFileSync(
        firstRunPath,
        `Baobab first-run login\n\nUser: ${env.ADMIN_USER || 'admin'}\nPassword: ${generatedPassword}\n\nChange this password from Settings before real use.\n`,
        'utf8'
      );
      pushLog(`Se genero una contrasena inicial. Archivo: ${firstRunPath}`);
    }
  }

  fs.mkdirSync(path.dirname(resolveBackendPath(env.DATABASE_PATH || './storage/db/baobab.sqlite')), { recursive: true });
  fs.mkdirSync(resolveBackendPath(env.MEDIA_DIR || './storage/media'), { recursive: true });
  fs.mkdirSync(resolveBackendPath(env.BACKUP_DIR || './storage/backups'), { recursive: true });
}

function getConfig() {
  const env = readEnv();
  return {
    port: Number(env.PORT || DEFAULT_PORT),
    host: env.HOST || '0.0.0.0',
    adminUser: env.ADMIN_USER || 'admin',
    adminPassword: env.ADMIN_PASSWORD || '',
    publicBaseUrl: env.PUBLIC_BASE_URL || '',
    databasePath: env.DATABASE_PATH || '',
    mediaDir: env.MEDIA_DIR || '',
    maxUploadMb: env.MAX_UPLOAD_MB || '500',
    backupDir: env.BACKUP_DIR || ''
  };
}

function getIps() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  Object.keys(interfaces).forEach((name) => {
    interfaces[name].forEach((item) => {
      if (item.family !== 'IPv4' || item.internal) return;
      addresses.push({ name, address: item.address, priority: ipPriority(item.address) });
    });
  });
  return addresses.sort((a, b) => a.priority - b.priority || a.address.localeCompare(b.address));
}

function ipPriority(ip) {
  if (/^192\.168\./.test(ip)) return 1;
  if (/^10\./.test(ip)) return 2;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 3;
  return 9;
}

function isLocalNetworkHost(host) {
  return host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    /^192\.168\./.test(host) ||
    /^10\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
}

function shouldRefreshPublicBaseUrl(value, ip) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return isLocalNetworkHost(url.hostname) && url.hostname !== ip;
  } catch (_error) {
    return true;
  }
}

function getPreferredIp() {
  const ips = getIps();
  return selectedIp || (ips[0] && ips[0].address) || '127.0.0.1';
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function checkHealth() {
  try {
    const data = await fetchJson(healthUrl(), { cache: 'no-store' });
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: readableError(error) };
  }
}

function readableError(error) {
  const text = String(error && error.message ? error.message : error);
  if (text.includes('ECONNREFUSED') || text.includes('fetch failed')) return 'El servidor local no responde todavia.';
  if (text.includes('EADDRINUSE')) return 'El puerto ya esta ocupado por otro proceso.';
  return text;
}

async function startBackend() {
  const current = await checkHealth();
  if (current.ok) {
    pushLog('Servidor detectado en funcionamiento. Se usara la instancia existente.');
    return { ok: true, attached: true };
  }

  if (backendProcess || backendStarting) return { ok: true, starting: true };

  ensureEnv();
  const config = getConfig();
  const portBusy = await isPortOpen(config.port);
  if (portBusy) {
    const message = `El puerto ${config.port} ya esta ocupado por otro programa. Cierra ese programa o cambia el puerto en Configuracion.`;
    pushLog(message);
    return { ok: false, error: message, portBusy: true };
  }

  backendStarting = true;
  const cwd = backendDir();
  const env = { ...process.env, ...readEnv() };
  let command = 'node';
  let args = [path.join(cwd, 'src', 'server.js')];
  let shell = false;

  if (isPackaged() && fs.existsSync(bundledNodePath())) {
    command = bundledNodePath();
    delete env.ELECTRON_RUN_AS_NODE;
  }

  pushLog(`Arrancando servidor local en puerto ${env.PORT || DEFAULT_PORT} con ${path.basename(command)}...`);
  backendProcess = spawn(command, args, {
    cwd,
    env,
    shell,
    windowsHide: true
  });

  backendProcess.stdout.on('data', (chunk) => pushLog(chunk.toString()));
  backendProcess.stderr.on('data', (chunk) => pushLog(chunk.toString()));
  backendProcess.on('exit', (code) => {
    pushLog(`Servidor detenido con codigo ${code}.`);
    backendProcess = null;
    backendStarting = false;
    sendStatus();
  });
  backendProcess.on('error', (error) => {
    pushLog(`No se pudo arrancar el servidor: ${readableError(error)}`);
    backendProcess = null;
    backendStarting = false;
    sendStatus();
  });

  for (let attempt = 0; attempt < 30; attempt += 1) {
    await delay(500);
    const health = await checkHealth();
    if (health.ok) {
      backendStarting = false;
      pushLog('Servidor activo.');
      sendStatus();
      return { ok: true, started: true };
    }
  }

  backendStarting = false;
  return { ok: false, error: 'El servidor tarda demasiado en responder. Revisa Diagnostico.' };
}

async function stopBackend() {
  if (!backendProcess) return { ok: true, attached: true };
  pushLog('Deteniendo servidor local...');
  const proc = backendProcess;
  backendProcess = null;
  proc.kill();
  await delay(700);
  sendStatus();
  return { ok: true };
}

async function restartBackend() {
  await stopBackend();
  await delay(1000);
  return startBackend();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port, timeout: 900 });
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => resolve(false));
  });
}

async function getStatus() {
  const health = await checkHealth();
  const config = getConfig();
  const ip = getPreferredIp();
  return {
    appName: APP_NAME,
    server: health.ok ? 'active' : (backendStarting ? 'starting' : 'stopped'),
    serverText: health.ok ? 'Activo' : (backendStarting ? 'Iniciando' : 'Detenido'),
    managedByApp: Boolean(backendProcess),
    health,
    port: config.port,
    ip,
    ips: getIps(),
    adminUrl: adminUrl(),
    publicAdminUrl: `http://${ip}:${config.port}/admin`,
    logs: managedLogs.slice(-120),
    config
  };
}

async function sendStatus() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('app:status', await getStatus());
}

async function getScreens() {
  const config = getConfig();
  const ip = getPreferredIp();
  try {
    const data = await fetchJson(`http://localhost:${config.port}/api/desktop/screens`, { cache: 'no-store' });
    return {
      ok: true,
      screens: (data.screens || []).map((screen) => ({
        ...screen,
        url: `http://${ip}:${config.port}/player/${screen.key}`
      }))
    };
  } catch (_error) {
    return {
      ok: false,
      screens: [
        { name: 'Display 1', key: 'display-1', url: `http://${ip}:${config.port}/player/display-1` },
        { name: 'Display 2', key: 'display-2', url: `http://${ip}:${config.port}/player/display-2` }
      ]
    };
  }
}

function saveConfig(values) {
  const current = readEnv();
  const ip = selectedIp || getPreferredIp();
  const next = {
    ...current,
    PORT: String(values.port || current.PORT || DEFAULT_PORT),
    HOST: '0.0.0.0',
    ADMIN_USER: String(values.adminUser || current.ADMIN_USER || 'admin'),
    ADMIN_PASSWORD: String(values.adminPassword || current.ADMIN_PASSWORD || ''),
    PUBLIC_BASE_URL: String(values.publicBaseUrl || `http://${ip}:${values.port || current.PORT || DEFAULT_PORT}`),
    MEDIA_DIR: String(values.mediaDir || current.MEDIA_DIR || './storage/media'),
    MAX_UPLOAD_MB: String(values.maxUploadMb || current.MAX_UPLOAD_MB || '500')
  };
  if (!next.SESSION_SECRET) next.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
  writeEnv(next);
  fs.mkdirSync(mediaDir(), { recursive: true });
  return { ok: true, restartRequired: true, config: getConfig() };
}

function createBackupZip() {
  ensureEnv();
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '-');
  const targetDir = backupDir();
  fs.mkdirSync(targetDir, { recursive: true });
  const zipPath = path.join(targetDir, `baobab-backup-${stamp}.zip`);
  const dbPath = resolveBackendPath(readEnv().DATABASE_PATH || './storage/db/baobab.sqlite');
  const tempDir = path.join(app.getPath('temp'), `baobab-backup-${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  const items = [];
  if (fs.existsSync(dbPath)) items.push({ source: dbPath, name: 'baobab.sqlite' });
  if (fs.existsSync(mediaDir())) items.push({ source: mediaDir(), name: 'media' });
  if (fs.existsSync(envPath())) items.push({ source: envPath(), name: 'backend.env' });

  items.forEach((item) => {
    const target = path.join(tempDir, item.name);
    copyRecursive(item.source, target);
  });

  return new Promise((resolve) => {
    const command = [
      'Compress-Archive',
      '-Path',
      `"${path.join(tempDir, '*')}"`,
      '-DestinationPath',
      `"${zipPath}"`,
      '-Force'
    ].join(' ');
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], (error) => {
      fs.rmSync(tempDir, { recursive: true, force: true });
      if (error) {
        pushLog(`No se pudo crear backup: ${readableError(error)}`);
        resolve({ ok: false, error: readableError(error) });
        return;
      }
      pushLog(`Copia de seguridad creada: ${zipPath}`);
      resolve({ ok: true, path: zipPath });
    });
  });
}

function optimizeVideosForTv() {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) {
    return Promise.resolve({
      ok: false,
      error: 'No se encontro el optimizador de video incluido con la aplicacion. Reinstala Baobab.'
    });
  }

  const scriptPath = path.join(projectRoot(), 'ops', 'video', 'optimize-baobab-videos.ps1');
  if (!fs.existsSync(scriptPath)) {
    return Promise.resolve({
      ok: false,
      error: 'No se encontro la herramienta de optimizacion de videos. Reinstala Baobab.'
    });
  }

  const selection = dialog.showOpenDialogSync(mainWindow, {
    title: 'Selecciona la carpeta de videos originales',
    properties: ['openDirectory']
  });
  if (!selection || !selection[0]) return Promise.resolve({ ok: false, cancelled: true });

  const inputPath = selection[0];
  pushLog(`Optimizando videos para Smart TV desde: ${inputPath}`);

  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-InputPath',
      inputPath,
      '-Preset',
      'balanced'
    ], {
      cwd: projectRoot(),
      env: { ...process.env, FFMPEG_PATH: ffmpeg },
      windowsHide: true
    });

    child.stdout.on('data', (chunk) => pushLog(chunk.toString()));
    child.stderr.on('data', (chunk) => pushLog(chunk.toString()));
    child.on('error', (error) => {
      const message = readableError(error);
      pushLog(`No se pudo optimizar videos: ${message}`);
      resolve({ ok: false, error: message });
    });
    child.on('exit', (code) => {
      if (code === 0) {
        const outputPath = path.join(inputPath, 'Baobab-TV-Optimized');
        pushLog(`Videos optimizados correctamente: ${outputPath}`);
        resolve({ ok: true, outputPath });
      } else {
        const message = `El optimizador termino con codigo ${code}. Revisa Diagnostico.`;
        pushLog(message);
        resolve({ ok: false, error: message });
      }
    });
  });
}

function copyRecursive(source, target) {
  const stats = fs.statSync(source);
  if (stats.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    fs.readdirSync(source).forEach((entry) => copyRecursive(path.join(source, entry), path.join(target, entry)));
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

function createWindow() {
  writeDesktopLog('Creando ventana principal.');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1180,
    minHeight: 760,
    title: APP_NAME,
    show: false,
    backgroundColor: '#111111',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    writeDesktopLog('Ventana lista para mostrar.');
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    writeDesktopLog(`did-fail-load ${code} ${description} ${url}`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeDesktopLog(`render-process-gone ${JSON.stringify(details)}`);
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html')).catch((error) => {
    writeDesktopLog(`No se pudo cargar renderer: ${error.stack || error.message}`);
    mainWindow.show();
  });

  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      writeDesktopLog('Mostrando ventana por timeout de seguridad.');
      mainWindow.show();
      mainWindow.focus();
    }
  }, 2500);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    app.setAppUserModelId('org.baobab.signage');
    Menu.setApplicationMenu(null);
    writeDesktopLog(`App ready. Packaged=${isPackaged()} Resources=${process.resourcesPath}`);
    selectedIp = getPreferredIp();
    ensureEnv();
    createWindow();
    startBackend();
    setInterval(sendStatus, 5000);
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (backendProcess) backendProcess.kill();
});

ipcMain.handle('app:get-status', getStatus);
ipcMain.handle('backend:start', startBackend);
ipcMain.handle('backend:stop', stopBackend);
ipcMain.handle('backend:restart', restartBackend);
ipcMain.handle('screens:list', getScreens);
ipcMain.handle('config:get', () => getConfig());
ipcMain.handle('config:save', (_event, values) => saveConfig(values || {}));
ipcMain.handle('backup:create', createBackupZip);
ipcMain.handle('videos:optimize', optimizeVideosForTv);
ipcMain.handle('ip:set', (_event, ip) => {
  selectedIp = ip;
  const env = readEnv();
  env.PUBLIC_BASE_URL = `http://${ip}:${env.PORT || DEFAULT_PORT}`;
  writeEnv(env);
  return getStatus();
});
ipcMain.handle('open:external', (_event, url) => shell.openExternal(url));
ipcMain.handle('open:path', (_event, folder) => shell.openPath(folder));
ipcMain.handle('open:media-folder', () => shell.openPath(mediaDir()));
ipcMain.handle('open:backup-folder', () => shell.openPath(backupDir()));
ipcMain.handle('clipboard:write', (_event, text) => {
  clipboard.writeText(String(text || ''));
  return { ok: true };
});
ipcMain.handle('dialog:message', (_event, options) => dialog.showMessageBox(mainWindow, options || {}));
