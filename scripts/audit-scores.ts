import { closeDb, getDb } from '../server/db/connection.js';
import { runUniverseAudit } from '../server/services/diagnostics.js';

async function main() {
  getDb();
  const audit = await runUniverseAudit();
  console.log(JSON.stringify(audit, null, 2));
}

main()
  .catch((err) => {
    console.error('Audit failed:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDb();
  });
