import { loadConfig } from '../../../config/index.js';
import { createPool, runPostgresMigrations, seedBranchIfEmpty } from './index.js';

async function main() {
  const cmd = process.argv[2] ?? 'migrate';
  const cfg = loadConfig();
  if (!cfg.databaseUrl) {
    console.error('[db] DATABASE_URL environment variable is required.');
    process.exit(1);
  }

  const pool = createPool(cfg.databaseUrl, cfg.dbSsl);
  try {
    if (cmd === 'migrate') {
      const applied = await runPostgresMigrations(pool);
      console.log(
        applied.length
          ? `[db] Applied migrations: ${applied.join(', ')}`
          : '[db] Database schema is already up to date.',
      );
    } else if (cmd === 'seed') {
      await runPostgresMigrations(pool);
      const seeded = await seedBranchIfEmpty(pool, cfg.branchId);
      console.log(
        seeded
          ? `[db] Seeded branch ${cfg.branchId} with Rasoi Flow initial data.`
          : `[db] Branch ${cfg.branchId} already exists — skipping seed.`,
      );
    } else {
      console.error(`[db] Unknown command: ${cmd}. Use "migrate" or "seed".`);
      process.exit(1);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[db] Error:', err);
  process.exit(1);
});
