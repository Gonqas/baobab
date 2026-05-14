import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(backendRoot, '..');
const envPath = path.join(backendRoot, '.env');

ensureEnvFile();
dotenv.config({ path: envPath });

export const config = {
  backendRoot,
  projectRoot,
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || createRandomSecret(18),
  sessionSecret: process.env.SESSION_SECRET || createRandomSecret(48),
  databasePath: path.resolve(backendRoot, process.env.DATABASE_PATH || './storage/db/baobab.sqlite'),
  mediaDir: path.resolve(backendRoot, process.env.MEDIA_DIR || './storage/media'),
  backupDir: path.resolve(backendRoot, process.env.BACKUP_DIR || './storage/backups'),
  backupOnStart: String(process.env.BACKUP_ON_START || 'false').toLowerCase() === 'true',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 500),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
  autoOptimizeUploads: String(process.env.AUTO_OPTIMIZE_UPLOADS || 'true').toLowerCase() !== 'false'
};

function ensureEnvFile() {
  if (fs.existsSync(envPath)) {
    const env = parseEnv(fs.readFileSync(envPath, 'utf8'));
    let generatedPassword = '';
    let changed = false;

    if (!env.ADMIN_PASSWORD || ['admin123', 'baobab-admin', 'cambia-esta-contrasena', 'change-this-password-before-use'].includes(env.ADMIN_PASSWORD)) {
      generatedPassword = createRandomSecret(14);
      env.ADMIN_PASSWORD = generatedPassword;
      changed = true;
    }
    if (!env.SESSION_SECRET || ['dev-session-secret-change-me', 'cambia-este-secreto-largo', 'change-this-long-random-secret'].includes(env.SESSION_SECRET)) {
      env.SESSION_SECRET = createRandomSecret(48);
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(envPath, stringifyEnv(env), 'utf8');
      if (generatedPassword) writeFirstRunPassword(env.ADMIN_USER || 'admin', generatedPassword);
    }
    return;
  }

  const adminPassword = createRandomSecret(14);
  const sessionSecret = createRandomSecret(48);
  const contents = [
    'PORT=4000',
    'HOST=0.0.0.0',
    'ADMIN_USER=admin',
    `ADMIN_PASSWORD=${adminPassword}`,
    `SESSION_SECRET=${sessionSecret}`,
    'DATABASE_PATH=./storage/db/baobab.sqlite',
    'MEDIA_DIR=./storage/media',
    'MAX_UPLOAD_MB=500',
    'CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173',
    'PUBLIC_BASE_URL=http://localhost:4000',
    'AUTO_OPTIMIZE_UPLOADS=true',
    'NODE_ENV=development',
    'BACKUP_ON_START=false',
    'BACKUP_DIR=./storage/backups',
    ''
  ].join('\n');

  fs.mkdirSync(backendRoot, { recursive: true });
  fs.writeFileSync(envPath, contents, 'utf8');
  writeFirstRunPassword('admin', adminPassword);
  console.log(`[Baobab] Created backend/.env with a generated admin password.`);
  console.log(`[Baobab] First-run password saved to backend/storage/first-run-admin.txt`);
}

function createRandomSecret(bytes = 24) {
  return randomBytes(bytes).toString('base64url');
}

function parseEnv(content) {
  const result = {};
  String(content || '').split(/\r?\n/).forEach((line) => {
    if (!line || /^\s*#/.test(line) || !line.includes('=')) return;
    const index = line.indexOf('=');
    result[line.slice(0, index).trim()] = line.slice(index + 1).trim();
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

function writeFirstRunPassword(user, password) {
  fs.mkdirSync(path.join(backendRoot, 'storage'), { recursive: true });
  fs.writeFileSync(
    path.join(backendRoot, 'storage', 'first-run-admin.txt'),
    `Baobab first-run login\n\nUser: ${user}\nPassword: ${password}\n\nChange this password in backend/.env before real use.\n`,
    'utf8'
  );
}

export function assertSafeProductionConfig() {
  if (config.nodeEnv !== 'production') return;

  const insecureValues = [
    ['ADMIN_PASSWORD', config.adminPassword, 'admin123'],
    ['SESSION_SECRET', config.sessionSecret, 'dev-session-secret-change-me']
  ];

  const invalid = insecureValues
    .filter(([, value, fallback]) => !value || value === fallback || value.length < 12)
    .map(([name]) => name);

  if (invalid.length) {
    throw new Error(`Configuracion insegura para produccion. Revisa: ${invalid.join(', ')}.`);
  }
}
