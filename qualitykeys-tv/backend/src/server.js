import { createApp } from './app.js';
import { assertSafeProductionConfig, config } from './config.js';
import { initDb } from './db.js';
import { seedInitialData } from './seedData.js';
import { createBackup } from './backup.js';

assertSafeProductionConfig();
initDb();
seedInitialData();

if (config.backupOnStart) {
  const backup = createBackup();
  console.log(`Backup automatico creado: ${backup.path}`);
}

const app = createApp();

app.listen(config.port, config.host, () => {
  console.log(`Baobab backend escuchando en http://${config.host}:${config.port}`);
});
