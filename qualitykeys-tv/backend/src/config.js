import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(backendRoot, '..');

export const config = {
  backendRoot,
  projectRoot,
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-me',
  databasePath: path.resolve(backendRoot, process.env.DATABASE_PATH || './storage/db/baobab.sqlite'),
  mediaDir: path.resolve(backendRoot, process.env.MEDIA_DIR || './storage/media'),
  backupDir: path.resolve(backendRoot, process.env.BACKUP_DIR || './storage/backups'),
  backupOnStart: String(process.env.BACKUP_ON_START || 'false').toLowerCase() === 'true',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 500),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
  autoOptimizeUploads: String(process.env.AUTO_OPTIMIZE_UPLOADS || 'true').toLowerCase() !== 'false'
};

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
