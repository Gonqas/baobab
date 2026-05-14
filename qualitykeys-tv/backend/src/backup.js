import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

function backupStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export function createBackup() {
  const destination = path.join(config.backupDir, `backup-${backupStamp()}`);
  fs.mkdirSync(destination, { recursive: true });

  const dbDestination = path.join(destination, 'db');
  fs.mkdirSync(dbDestination, { recursive: true });

  if (fs.existsSync(config.databasePath)) {
    fs.copyFileSync(config.databasePath, path.join(dbDestination, path.basename(config.databasePath)));
  }

  const mediaDestination = path.join(destination, 'media');
  if (fs.existsSync(config.mediaDir)) {
    fs.cpSync(config.mediaDir, mediaDestination, {
      recursive: true,
      filter(source) {
        return !source.startsWith(config.backupDir);
      }
    });
  }

  return {
    name: path.basename(destination),
    path: destination,
    createdAt: new Date().toISOString()
  };
}

export function listBackups() {
  if (!fs.existsSync(config.backupDir)) return [];
  return fs.readdirSync(config.backupDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const fullPath = path.join(config.backupDir, entry.name);
      const stats = fs.statSync(fullPath);
      return {
        name: entry.name,
        path: fullPath,
        createdAt: stats.birthtime.toISOString(),
        size: directorySize(fullPath)
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function directorySize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) total += directorySize(fullPath);
    else total += fs.statSync(fullPath).size;
  }
  return total;
}
