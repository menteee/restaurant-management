import type { FastifyInstance } from 'fastify';
import {
  QrSessionExchangeSchema,
  UpdateTableStateSchema,
  canTransitionTable,
  rooms,
} from '@rms/shared';
import type { OccupancySnapshot, TableSession } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { logAudit, newId, sendError } from '../../context.js';
import { extractClaims, signQrToken, signToken } from '../auth/index.js';

export function computeOccupancy(ctx: AppContext): OccupancySnapshot {
  const tables = [...ctx.store.tables.values()];
  const totalCapacity = tables.reduce((sum, t) => sum + t.capacity, 0);
  const tablesAvailable = tables.filter((t) => t.state === 'AVAILABLE').length;
  const tablesOccupied = tables.filter(
    (t) => t.state === 'OCCUPIED' || t.state === 'BILL_REQUESTED',
  ).length;
  const tablesReserved = tables.filter((t) => t.state === 'RESERVED').length;
  const tablesCleaning = tables.filter((t) => t.state === 'CLEANING').length;

  const activeHeadcount = [...ctx.store.sessions.values()]
    .filter((s) => s.status !== 'CLOSED')
    .reduce((sum, s) => sum + s.partySize, 0);

  const oneHourAgo = Date.now() - 60 * 60_000;
  const recentEntriesLastHour = ctx.store.entryEvents
    .filter((e) => e.direction === 'IN' && Date.parse(e.detectedAt) >= oneHourAgo)
    .reduce((sum, e) => sum + e.partySize, 0);
  const recentExitsLastHour = ctx.store.entryEvents
    .filter((e) => e.direction === 'OUT' && Date.parse(e.detectedAt) >= oneHourAgo)
    .reduce((sum, e) => sum + e.partySize, 0);

  const waitlistCount = [...ctx.store.waitlist.values()].filter(
    (w) => w.status === 'WAITING' || w.status === 'CALLED',
  ).length;
  const estimatedWaitMin =
    tablesAvailable > 0 ? 0 : Math.max(8, (waitlistCount + 1) * 10);

  return {
    branchId: ctx.config.branchId,
    currentHeadcount: Math.min(activeHeadcount, totalCapacity),
    totalCapacity,
    utilizationPct: totalCapacity > 0 ? Math.round((activeHeadcount / totalCapacity) * 100) : 0,
    tablesAvailable,
    tablesOccupied,
    tablesReserved,
    tablesCleaning,
    tablesTotal: tables.length,
    waitlistCount,
    estimatedWaitMin,
    recentEntriesLastHour,
    recentExitsLastHour,
    updatedAt: new Date().toISOString(),
  };
}

export function registerTableRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/tables', async () => {
    const zones = [...ctx.store.zones.values()].sort((a, b) => a.sortOrder - b.sortOrder);
    const tables = [...ctx.store.tables.values()].map((t) => ({
      ...t,
      qrToken: signQrToken(t.id, t.qrSecretVersion, ctx.config.qrTokenSecret),
      activeSession: t.currentSessionId ? ctx.store.sessions.get(t.currentSessionId) ?? null : null,
    }));
    return {
      branch: ctx.store.branch,
      zones,
      tables,
      occupancy: computeOccupancy(ctx),
    };
  });

  app.post('/v1/tables/sessions/qr', async (req, reply) => {
    const parsed = QrSessionExchangeSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid QR request');
    }

    const { qrToken, tableCode, partySize } = parsed.data;
    let table = tableCode
      ? [...ctx.store.tables.values()].find((t) => t.code.toUpperCase() === tableCode.toUpperCase())
      : undefined;

    if (qrToken) {
      const [id, verStr] = qrToken.split('.');
      const candidate = id ? ctx.store.tables.get(id) : undefined;
      if (!candidate) return sendError(reply, 404, 'TABLE_NOT_FOUND', 'Invalid QR table token');
      const expected = signQrToken(candidate.id, candidate.qrSecretVersion, ctx.config.qrTokenSecret);
      if (qrToken !== expected || Number(verStr) !== candidate.qrSecretVersion) {
        return sendError(reply, 401, 'QR_EXPIRED', 'QR code has been rotated; please rescan the table code');
      }
      table = candidate;
    }

    if (!table) return sendError(reply, 404, 'TABLE_NOT_FOUND', 'Table not found');
    if (table.state === 'OUT_OF_SERVICE') {
      return sendError(reply, 409, 'TABLE_UNAVAILABLE', `Table ${table.code} is currently out of service`);
    }

    const now = new Date().toISOString();
    let session: TableSession | undefined = table.currentSessionId
      ? ctx.store.sessions.get(table.currentSessionId)
      : undefined;

    if (!session || session.status === 'CLOSED') {
      const sessionId = newId('ses');
      session = {
        id: sessionId,
        branchId: ctx.config.branchId,
        tableId: table.id,
        partySize: Math.min(partySize, table.capacity),
        source: 'QR_DIRECT',
        status: 'ACTIVE',
        startedAt: now,
        endedAt: null,
        tokenHash: sessionId,
        createdAt: now,
        updatedAt: now,
      };
      ctx.store.sessions.set(session.id, session);
      table.currentSessionId = session.id;
      if (table.state === 'AVAILABLE' || table.state === 'RESERVED') {
        table.state = 'OCCUPIED';
        table.lastStateChangedAt = now;
        table.occupancyConfidence = 1;
      }
      table.updatedAt = now;
    }

    const token = signToken(
      {
        sub: `guest:${session.id}`,
        role: 'GUEST',
        tableId: table.id,
        tableCode: table.code,
        sessionId: session.id,
      },
      ctx.config.jwtSecret,
    );

    const occupancy = computeOccupancy(ctx);
    ctx.realtime.emit(
      [rooms.table(table.id), rooms.opsRunners(), rooms.opsManagers()],
      'table.updated',
      { table, occupancy },
    );

    return { token, table, session };
  });

  app.patch('/v1/tables/:id/state', async (req, reply) => {
    const { id } = req.params as { id: string };
    const table = ctx.store.tables.get(id);
    if (!table) return sendError(reply, 404, 'TABLE_NOT_FOUND', 'Table not found');

    const parsed = UpdateTableStateSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid state');
    }

    const nextState = parsed.data.state;
    if (!canTransitionTable(table.state, nextState)) {
      return sendError(
        reply,
        409,
        'INVALID_TRANSITION',
        `Cannot transition table ${table.code} from ${table.state} to ${nextState}`,
      );
    }

    const now = new Date().toISOString();
    table.state = nextState;
    table.lastStateChangedAt = now;
    table.updatedAt = now;

    if (nextState === 'AVAILABLE' || nextState === 'CLEANING') {
      if (table.currentSessionId) {
        const prev = ctx.store.sessions.get(table.currentSessionId);
        if (prev && prev.status !== 'CLOSED') {
          prev.status = 'CLOSED';
          prev.endedAt = now;
          prev.updatedAt = now;
        }
        table.currentSessionId = null;
      }
      table.occupancyConfidence = nextState === 'AVAILABLE' ? 0.02 : 0.05;
    }

    const claims = extractClaims(req, ctx.config.jwtSecret);
    logAudit(ctx, claims?.sub ?? 'ops', claims?.role ?? 'RUNNER', 'table.state_changed', 'Table', table.id, {
      to: nextState,
    });

    const occupancy = computeOccupancy(ctx);
    ctx.realtime.emit(
      [rooms.table(table.id), rooms.opsRunners(), rooms.opsManagers(), rooms.displayStatus()],
      'table.updated',
      { table, occupancy },
    );

    if (nextState === 'CLEANING') {
      ctx.realtime.emit([rooms.opsRunners(), rooms.opsManagers()], 'table.needs_cleaning', { table });
    }

    return { table, occupancy };
  });

  app.post('/v1/tables/:id/rotate-qr', async (req, reply) => {
    const { id } = req.params as { id: string };
    const table = ctx.store.tables.get(id);
    if (!table) return sendError(reply, 404, 'TABLE_NOT_FOUND', 'Table not found');
    table.qrSecretVersion += 1;
    table.updatedAt = new Date().toISOString();
    const qrToken = signQrToken(table.id, table.qrSecretVersion, ctx.config.qrTokenSecret);
    logAudit(ctx, 'manager', 'MANAGER', 'table.qr_rotated', 'Table', table.id, {
      qrSecretVersion: table.qrSecretVersion,
    });
    return { table, qrToken };
  });
}
