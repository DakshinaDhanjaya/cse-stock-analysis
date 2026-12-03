import { closeDb, getDb } from '../server/db/connection.js';
import { backupDatabase, getDatabaseStats, optimizeDatabase, resetDatabase } from '../server/services/dbOps.js';

const command = process.argv[2] || 'stats';

try {
  if (command === 'backup') {
    getDb();
    const dest = backupDatabase();
    if (dest) {
      console.log(`Database backup created: ${dest}`);
    } else {
      console.log('No database file found to back up.');
    }
    closeDb();
  } else if (command === 'stats') {
    const stats = getDatabaseStats();
    console.log(JSON.stringify(stats, null, 2));
    closeDb();
  } else if (command === 'reset') {
    resetDatabase();
    console.log('SQLite database reset and re-migrated cleanly.');
    closeDb();
  } else if (command === 'optimize') {
    optimizeDatabase();
    console.log('SQLite PRAGMA optimize completed.');
    closeDb();
  } else {
    console.error(`Unknown command: ${command}. Expected backup | stats | reset | optimize`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error('Database operation failed:', err);
  closeDb();
  process.exitCode = 1;
}
