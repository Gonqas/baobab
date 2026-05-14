import { initDb } from '../src/db.js';
import { createBackup } from '../src/backup.js';

initDb();
const backup = createBackup();
console.log(`Backup creado: ${backup.path}`);
