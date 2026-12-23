import type { FastifyInstance } from 'fastify';
import {
  CreateServiceRequestSchema,
  REQUEST_PRIORITY_MAP,
  rooms,
} from '@rms/shared';
import type { ServiceRequest } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { newId, sendError } from '../../context.js';
import { extractClaims } from '../auth/index.js';
import { computeOccupancy } from '../tables/index.js';

const PRIORITY_WEIGHT = { URGENT: 4, HIGH: 3, NORMAL: 2, LOW: 1 };

export function registerRequestRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/requests', async (req) => {
    const { status, tableId } = req.query as { status?: string; tableId?: string };
    let list = [...ctx.store.requests.values()];
    if (tableId) list = list.filter((r) => r.tableId === tableId);
    if (status) {
      const set = new Set(status.split(','));
      list = list.filter((r) => set.has(r.status));
    }
    list.sort((a, b) => {
      const escDiff = Number(b.status === 'ESCALATED') - Number(a.status === 'ESCALATED');
      if (escDiff !== 0) return escDiff;
      const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      if (pDiff !== 0) return pDiff;
      return a.slaDueAt.localeCompare(b.slaDueAt);
    });
    return { requests: list };
  });

  app.post('/v1/requests', async (req, reply) => {
    const parsed = CreateServiceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request');
    }

    const claims = extractClaims(req, ctx.config.jwtSecret);
    const tableId = parsed.data.tableId ?? claims?.tableId;
    const table = tableId ? ctx.store.tables.get(tableId) : undefined;
    if (!table) {
      return sendError(reply, 400, 'TABLE_REQUIRED', 'A valid tableId is required to raise a request');
    }

    // Deduplicate active identical requests for the same table
    const duplicate = [...ctx.store.requests.values()].find(
      (r) =>
        r.tableId === table.id &&
        r.type === parsed.data.type &&
        (r.status === 'OPEN' || r.status === 'ACKNOWLEDGED' || r.status === 'IN_PROGRESS' || r.status === 'ESCALATED'),
    );
    if (duplicate) {
      return reply.code(200).send({ request: duplicate, deduplicated: true });
    }

    const now = Date.now();
    const slaMin = ctx.store.branch.settings.slaMinutesByRequest[parsed.data.type] ?? 4;
    const priority = REQUEST_PRIORITY_MAP[parsed.data.type];
    const request: ServiceRequest = {
      id: newId('req'),
      branchId: ctx.config.branchId,
      tableId: table.id,
      tableCode: table.code,
      sessionId: parsed.data.sessionId ?? table.currentSessionId,
      type: parsed.data.type,
      priority,
      note: parsed.data.note ?? null,
      status: 'OPEN',
      assignedStaffId: null,
      assignedStaffName: null,
      slaDueAt: new Date(now + slaMin * 60_000).toISOString(),
      acknowledgedAt: null,
      resolvedAt: null,
      escalatedAt: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };

    ctx.store.requests.set(request.id, request);

    if (parsed.data.type === 'BILL' && table.state === 'OCCUPIED') {
      table.state = 'BILL_REQUESTED';
      table.lastStateChangedAt = new Date(now).toISOString();
      table.updatedAt = table.lastStateChangedAt;
      ctx.realtime.emit(
        [rooms.table(table.id), rooms.opsRunners(), rooms.opsManagers()],
        'table.updated',
        { table, occupancy: computeOccupancy(ctx) },
      );
    }

    ctx.realtime.emit(
      [rooms.table(table.id), rooms.opsRunners(), rooms.opsManagers()],
      'request.created',
      { request },
    );
    ctx.notifications.send({
      level: priority === 'URGENT' ? 'urgent' : priority === 'HIGH' ? 'warning' : 'info',
      title: `${table.code}: ${request.type.replace(/_/g, ' ')}`,
      body: request.note ?? `SLA target: ${slaMin} min`,
      targetRooms: [rooms.opsRunners(), rooms.opsManagers()],
    });

    return reply.code(201).send({ request });
  });

  app.patch('/v1/requests/:id/claim', async (req, reply) => {
    const { id } = req.params as { id: string };
    const request = ctx.store.requests.get(id);
    if (!request) return sendError(reply, 404, 'REQUEST_NOT_FOUND', 'Request not found');
    const claims = extractClaims(req, ctx.config.jwtSecret);
    const body = (req.body as { staffName?: string; staffId?: string }) ?? {};

    const now = new Date().toISOString();
    request.status = 'ACKNOWLEDGED';
    request.assignedStaffId = body.staffId ?? claims?.sub ?? 'stf_run';
    request.assignedStaffName = body.staffName ?? claims?.name ?? 'Runner';
    request.acknowledgedAt = now;
    request.updatedAt = now;

    ctx.realtime.emit(
      [rooms.table(request.tableId), rooms.opsRunners(), rooms.opsManagers()],
      'request.updated',
      { request },
    );
    return { request };
  });

  app.patch('/v1/requests/:id/resolve', async (req, reply) => {
    const { id } = req.params as { id: string };
    const request = ctx.store.requests.get(id);
    if (!request) return sendError(reply, 404, 'REQUEST_NOT_FOUND', 'Request not found');
    const now = new Date().toISOString();
    request.status = 'RESOLVED';
    request.resolvedAt = now;
    request.updatedAt = now;

    ctx.realtime.emit(
      [rooms.table(request.tableId), rooms.opsRunners(), rooms.opsManagers()],
      'request.updated',
      { request },
    );
    return { request };
  });
}
