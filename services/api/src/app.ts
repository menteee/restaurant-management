import Fastify from 'fastify';
import cors from '@fastify/cors';
import { createSeededMemoryStore } from './adapters/db/memory.js';
import { createPostgresStoreHandle } from './adapters/db/postgres/index.js';
import type { PostgresStoreHandle } from './adapters/db/postgres/index.js';
import { createNotificationAdapter } from './adapters/notifications/index.js';
import { createPaymentAdapter } from './adapters/payments/index.js';
import { loadConfig } from './config/index.js';
import type { AppConfig } from './config/index.js';
import type { AppContext } from './context.js';
import { startEscalationWatcher } from './jobs/escalation.js';
import { registerAnalyticsRoutes } from './modules/analytics/index.js';
import { registerAuthRoutes } from './modules/auth/index.js';
import { registerBillingRoutes } from './modules/billing/index.js';
import { registerEntryRoutes } from './modules/entry/index.js';
import { registerMenuRoutes } from './modules/menu/index.js';
import { registerOrderRoutes } from './modules/orders/index.js';
import { registerRequestRoutes } from './modules/requests/index.js';
import { registerTableRoutes } from './modules/tables/index.js';
import { createRealtimeHub } from './realtime/index.js';

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export async function createApp(overrides: Partial<AppConfig> = {}) {
  const config = { ...loadConfig(), ...overrides };
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: config.webOrigin === '*' ? true : config.webOrigin.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  let pgHandle: PostgresStoreHandle | null = null;
  if (config.dbAdapter === 'postgres') {
    pgHandle = await createPostgresStoreHandle({
      databaseUrl: config.databaseUrl,
      ssl: config.dbSsl,
      branchId: config.branchId,
      autoMigrate: config.dbAutoMigrate,
    });
  }

  const ctx: AppContext = {
    config,
    store: pgHandle ? pgHandle.store : createSeededMemoryStore(config.branchId),
    realtime: createRealtimeHub(config.branchId),
    payments: createPaymentAdapter(
      config.paymentProvider === 'upi_qr'
        ? 'UPI_QR'
        : config.paymentProvider === 'card_gateway'
          ? 'CARD_GATEWAY'
          : 'MOCK',
    ),
    notifications: createNotificationAdapter(),
    persist: pgHandle ? pgHandle.flush : undefined,
  };

  if (pgHandle) {
    app.addHook('preSerialization', async (req, reply, payload) => {
      if (MUTATING_METHODS.has(req.method) && reply.statusCode < 400) {
        await pgHandle!.flush();
      }
      return payload;
    });
  }

  app.get('/health', async () => {
    const dbStatus = pgHandle ? await pgHandle.healthCheck() : { ok: true, latencyMs: 0, appliedMigrations: 0 };
    return {
      status: 'ok',
      branch: ctx.store.branch.name,
      branchId: ctx.config.branchId,
      dbAdapter: config.dbAdapter,
      db: dbStatus,
      wsClients: ctx.realtime.clientCount(),
      uptimeSec: Math.round(process.uptime()),
    };
  });

  registerAuthRoutes(app, ctx);
  registerTableRoutes(app, ctx);
  registerEntryRoutes(app, ctx);
  registerMenuRoutes(app, ctx);
  registerOrderRoutes(app, ctx);
  registerRequestRoutes(app, ctx);
  registerBillingRoutes(app, ctx);
  registerAnalyticsRoutes(app, ctx);

  ctx.realtime.attach(app.server);
  const stopWatcher = startEscalationWatcher(ctx);

  app.addHook('onClose', async () => {
    stopWatcher();
    ctx.realtime.close();
    if (pgHandle) {
      await pgHandle.close();
    }
  });

  return { app, ctx };
}
