import { initDb } from '../src/db.js';
import { seedInitialData } from '../src/seedData.js';

initDb();
seedInitialData();
console.log('Seed completado: Display 1, Display 2 y Demo playlist.');
