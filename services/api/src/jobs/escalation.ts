import { rooms } from '@rms/shared';
import type { AppContext } from '../context.js';

export function runEscalationSweep(ctx: AppContext): number {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let escalated = 0;

  for (const request of ctx.store.requests.values()) {
    if (request.status === 'RESOLVED' || request.status === 'CANCELLED' || request.status === 'ESCALATED') {
      continue;
    }
    if (Date.parse(request.slaDueAt) < nowMs) {
      request.status = 'ESCALATED';
      request.escalatedAt = nowIso;
      request.updatedAt = nowIso;
      escalated += 1;

      ctx.realtime.emit(
        [rooms.table(request.tableId), rooms.opsRunners(), rooms.opsManagers()],
        'request.escalated',
        { request },
      );
      ctx.notifications.send({
        level: 'urgent',
        title: `SLA Breached — Table ${request.tableCode}`,
        body: `${request.type.replace(/_/g, ' ')} escalated to manager`,
        targetRooms: [rooms.opsManagers(), rooms.opsRunners()],
      });
    }
  }

  return escalated;
}

export function startEscalationWatcher(ctx: AppContext): () => void {
  const timer = setInterval(() => {
    const escalated = runEscalationSweep(ctx);
    if (escalated > 0 && ctx.persist) {
      ctx.persist().catch((err) => {
        console.error('[escalation] failed to persist escalated requests:', err);
      });
    }
  }, ctx.config.escalationIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
