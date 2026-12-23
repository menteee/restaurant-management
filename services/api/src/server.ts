import { createApp } from './app.js';

async function main() {
  const { app, ctx } = await createApp();
  await app.listen({ port: ctx.config.port, host: ctx.config.host });
  console.log(
    `[rms-api] listening on http://localhost:${ctx.config.port} (ws://localhost:${ctx.config.port}/ws) — branch=${ctx.config.branchId} db=${ctx.config.dbAdapter}`,
  );
}

main().catch((err) => {
  console.error('[rms-api] failed to start:', err);
  process.exit(1);
});
