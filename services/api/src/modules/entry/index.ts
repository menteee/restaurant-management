import type { FastifyInstance } from 'fastify';
import {
  CreateWaitlistSchema,
  EntryEventInputSchema,
  UpdateWaitlistSchema,
  canTransitionWaitlist,
  rooms,
} from '@rms/shared';
import type { EntryEvent, Table, TableSession, WaitlistEntry } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { newId, sendError } from '../../context.js';
import { signQrToken, signToken, verifyHmacWebhook } from '../auth/index.js';
import { computeOccupancy } from '../tables/index.js';

function findBestAvailableTable(ctx: AppContext, partySize: number): Table | null {
  const candidates = [...ctx.store.tables.values()]
    .filter((t) => t.state === 'AVAILABLE' && t.capacity >= partySize)
    .sort((a, b) => a.capacity - b.capacity || a.code.localeCompare(b.code));
  return candidates[0] ?? null;
}

export function registerEntryRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/entry/occupancy', async () => {
    return {
      occupancy: computeOccupancy(ctx),
      recentEvents: ctx.store.entryEvents.slice(0, 20),
      waitlist: [...ctx.store.waitlist.values()].filter(
        (w) => w.status === 'WAITING' || w.status === 'CALLED',
      ),
    };
  });

  app.post('/v1/entry/events', async (req, reply) => {
    const eventId = req.headers['x-event-id'] as string | undefined;
    if (eventId && ctx.store.processedEventIds.has(eventId)) {
      return { deduplicated: true, occupancy: computeOccupancy(ctx) };
    }

    // Optional HMAC enforcement for camera/sensor webhooks when signature header is provided
    const signature = req.headers['x-signature-256'] as string | undefined;
    if (signature) {
      const ts = req.headers['x-timestamp'] as string | undefined;
      const rawBody = JSON.stringify(req.body ?? {});
      if (!verifyHmacWebhook(rawBody, ts, signature, ctx.config.visionWebhookSecret)) {
        return sendError(reply, 401, 'INVALID_SIGNATURE', 'Vision webhook HMAC signature invalid or expired');
      }
    }

    const parsed = EntryEventInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid entry event');
    }

    const now = new Date().toISOString();
    const input = parsed.data;
    const entry: EntryEvent = {
      id: newId('ent'),
      branchId: ctx.config.branchId,
      deviceId: input.deviceId,
      direction: input.direction,
      partySize: input.partySize,
      zoneId: input.zoneId ?? 'zone_main',
      confidence: input.confidence,
      source: input.source,
      detectedAt: input.detectedAt ?? now,
      assignedTableId: null,
      waitlistId: null,
      createdAt: now,
      updatedAt: now,
    };

    let assignedTable: Table | null = null;
    let session: TableSession | null = null;
    let guestToken: string | null = null;
    let waitlistEntry: WaitlistEntry | null = null;

    if (input.direction === 'IN') {
      assignedTable = findBestAvailableTable(ctx, input.partySize);
      if (assignedTable) {
        const sessionId = newId('ses');
        session = {
          id: sessionId,
          branchId: ctx.config.branchId,
          tableId: assignedTable.id,
          partySize: input.partySize,
          source: input.source === 'CAMERA_AI' || input.source === 'IOT_SENSOR' ? 'VISION_AUTO' : 'KIOSK',
          status: 'ACTIVE',
          startedAt: now,
          endedAt: null,
          tokenHash: sessionId,
          createdAt: now,
          updatedAt: now,
        };
        ctx.store.sessions.set(session.id, session);
        assignedTable.state = 'OCCUPIED';
        assignedTable.currentSessionId = session.id;
        assignedTable.occupancyConfidence = input.confidence;
        assignedTable.lastStateChangedAt = now;
        assignedTable.updatedAt = now;
        entry.assignedTableId = assignedTable.id;

        guestToken = signToken(
          {
            sub: `guest:${session.id}`,
            role: 'GUEST',
            tableId: assignedTable.id,
            tableCode: assignedTable.code,
            sessionId: session.id,
          },
          ctx.config.jwtSecret,
        );
      } else {
        const tokenNumber = `W-${ctx.store.nextWaitlistSeq++}`;
        const waitingCount = [...ctx.store.waitlist.values()].filter((w) => w.status === 'WAITING').length;
        waitlistEntry = {
          id: newId('wl'),
          branchId: ctx.config.branchId,
          tokenNumber,
          partySize: input.partySize,
          guestLabel: null,
          contactChannel: null,
          status: 'WAITING',
          assignedTableId: null,
          estimatedWaitMin: Math.max(10, (waitingCount + 1) * 12),
          calledAt: null,
          createdAt: now,
          updatedAt: now,
        };
        ctx.store.waitlist.set(waitlistEntry.id, waitlistEntry);
        entry.waitlistId = waitlistEntry.id;
      }
    }

    ctx.store.entryEvents.unshift(entry);
    if (ctx.store.entryEvents.length > 200) ctx.store.entryEvents.pop();
    if (eventId) ctx.store.processedEventIds.add(eventId);

    const occupancy = computeOccupancy(ctx);
    ctx.realtime.emit(
      [rooms.opsManagers(), rooms.opsRunners(), rooms.displayStatus()],
      'entry.detected',
      { event: entry, occupancy },
    );

    if (assignedTable) {
      ctx.realtime.emit(
        [rooms.table(assignedTable.id), rooms.opsManagers(), rooms.opsRunners(), rooms.displayStatus()],
        'table.updated',
        { table: assignedTable, occupancy },
      );
    }

    if (waitlistEntry) {
      ctx.realtime.emit(
        [rooms.displayStatus(), rooms.opsManagers(), rooms.opsRunners()],
        'waitlist.updated',
        {
          entries: [...ctx.store.waitlist.values()].filter(
            (w) => w.status === 'WAITING' || w.status === 'CALLED',
          ),
          occupancy,
        },
      );
    }

    return reply.code(201).send({
      event: entry,
      occupancy,
      assignedTable: assignedTable
        ? {
            ...assignedTable,
            qrToken: signQrToken(assignedTable.id, assignedTable.qrSecretVersion, ctx.config.qrTokenSecret),
          }
        : null,
      session,
      guestToken,
      waitlistEntry,
    });
  });

  app.get('/v1/waitlist', async () => {
    return {
      entries: [...ctx.store.waitlist.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      occupancy: computeOccupancy(ctx),
    };
  });

  app.post('/v1/waitlist', async (req, reply) => {
    const parsed = CreateWaitlistSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid waitlist request');
    }
    const now = new Date().toISOString();
    const waitingCount = [...ctx.store.waitlist.values()].filter((w) => w.status === 'WAITING').length;
    const entry: WaitlistEntry = {
      id: newId('wl'),
      branchId: ctx.config.branchId,
      tokenNumber: `W-${ctx.store.nextWaitlistSeq++}`,
      partySize: parsed.data.partySize,
      guestLabel: parsed.data.guestLabel ?? null,
      contactChannel: parsed.data.contactChannel ?? null,
      status: 'WAITING',
      assignedTableId: null,
      estimatedWaitMin: Math.max(8, (waitingCount + 1) * 10),
      calledAt: null,
      createdAt: now,
      updatedAt: now,
    };
    ctx.store.waitlist.set(entry.id, entry);
    const occupancy = computeOccupancy(ctx);
    ctx.realtime.emit(
      [rooms.displayStatus(), rooms.opsManagers(), rooms.opsRunners()],
      'waitlist.updated',
      {
        entries: [...ctx.store.waitlist.values()].filter(
          (w) => w.status === 'WAITING' || w.status === 'CALLED',
        ),
        occupancy,
      },
    );
    return reply.code(201).send({ entry, occupancy });
  });

  app.post('/v1/waitlist/:id/call', async (req, reply) => {
    const { id } = req.params as { id: string };
    const entry = ctx.store.waitlist.get(id);
    if (!entry) return sendError(reply, 404, 'WAITLIST_NOT_FOUND', 'Waitlist entry not found');
    const table = findBestAvailableTable(ctx, entry.partySize);
    if (!table) {
      return sendError(reply, 409, 'NO_TABLE_AVAILABLE', `No available table fits party of ${entry.partySize}`);
    }
    const now = new Date().toISOString();
    entry.status = 'CALLED';
    entry.assignedTableId = table.id;
    entry.calledAt = now;
    entry.updatedAt = now;

    table.state = 'RESERVED';
    table.lastStateChangedAt = now;
    table.updatedAt = now;

    const occupancy = computeOccupancy(ctx);
    ctx.realtime.emit(
      [rooms.displayStatus(), rooms.opsManagers(), rooms.opsRunners()],
      'table.updated',
      { table, occupancy },
    );
    ctx.realtime.emit(
      [rooms.displayStatus(), rooms.opsManagers(), rooms.opsRunners()],
      'waitlist.updated',
      {
        entries: [...ctx.store.waitlist.values()].filter(
          (w) => w.status === 'WAITING' || w.status === 'CALLED',
        ),
        occupancy,
      },
    );
    return { entry, table, occupancy };
  });

  app.patch('/v1/waitlist/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const entry = ctx.store.waitlist.get(id);
    if (!entry) return sendError(reply, 404, 'WAITLIST_NOT_FOUND', 'Waitlist entry not found');
    const parsed = UpdateWaitlistSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid update');
    }
    if (!canTransitionWaitlist(entry.status, parsed.data.status)) {
      return sendError(
        reply,
        409,
        'INVALID_TRANSITION',
        `Cannot transition waitlist ${entry.tokenNumber} from ${entry.status} to ${parsed.data.status}`,
      );
    }
    const now = new Date().toISOString();
    entry.status = parsed.data.status;
    if (parsed.data.assignedTableId !== undefined) entry.assignedTableId = parsed.data.assignedTableId;
    entry.updatedAt = now;

    if (parsed.data.status === 'SEATED' && entry.assignedTableId) {
      const table = ctx.store.tables.get(entry.assignedTableId);
      if (table && (table.state === 'AVAILABLE' || table.state === 'RESERVED')) {
        const sessionId = newId('ses');
        ctx.store.sessions.set(sessionId, {
          id: sessionId,
          branchId: ctx.config.branchId,
          tableId: table.id,
          partySize: entry.partySize,
          source: 'KIOSK',
          status: 'ACTIVE',
          startedAt: now,
          endedAt: null,
          tokenHash: sessionId,
          createdAt: now,
          updatedAt: now,
        });
        table.state = 'OCCUPIED';
        table.currentSessionId = sessionId;
        table.lastStateChangedAt = now;
        table.updatedAt = now;
      }
    }

    const occupancy = computeOccupancy(ctx);
    ctx.realtime.emit(
      [rooms.displayStatus(), rooms.opsManagers(), rooms.opsRunners()],
      'waitlist.updated',
      {
        entries: [...ctx.store.waitlist.values()].filter(
          (w) => w.status === 'WAITING' || w.status === 'CALLED',
        ),
        occupancy,
      },
    );
    return { entry, occupancy };
  });
}
