import crypto from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { DataStore } from './adapters/db/types.js';
import type { NotificationAdapter } from './adapters/notifications/index.js';
import type { PaymentAdapter } from './adapters/payments/index.js';
import type { AppConfig } from './config/index.js';
import type { RealtimeHub } from './realtime/index.js';

export interface AppContext {
  config: AppConfig;
  store: DataStore;
  realtime: RealtimeHub;
  payments: PaymentAdapter;
  notifications: NotificationAdapter;
  persist?: () => Promise<void>;
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export function logAudit(
  ctx: AppContext,
  actorId: string,
  actorRole: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
): void {
  ctx.store.auditLogs.unshift({
    id: newId('aud'),
    branchId: ctx.config.branchId,
    actorId,
    actorRole,
    action,
    targetType,
    targetId,
    metadata,
    timestamp: new Date().toISOString(),
  });
  if (ctx.store.auditLogs.length > 500) {
    ctx.store.auditLogs.pop();
  }
}

export function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}
