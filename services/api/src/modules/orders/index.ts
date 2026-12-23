import type { FastifyInstance } from 'fastify';
import {
  CancelOrderSchema,
  CreateOrderSchema,
  UpdateOrderItemStatusSchema,
  canTransitionOrderItem,
  computeTaxMinor,
  deriveOrderStatusFromItems,
  rooms,
} from '@rms/shared';
import type { Order, OrderItem, PrepStation, SelectedModifier } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { newId, sendError } from '../../context.js';
import { extractClaims } from '../auth/index.js';

export function registerOrderRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/orders', async (req) => {
    const query = req.query as {
      status?: string;
      station?: PrepStation;
      tableId?: string;
      sessionId?: string;
    };
    let orders = [...ctx.store.orders.values()].sort((a, b) =>
      b.placedAt.localeCompare(a.placedAt),
    );
    if (query.status) {
      const allowed = new Set(query.status.split(','));
      orders = orders.filter((o) => allowed.has(o.status));
    }
    if (query.tableId) orders = orders.filter((o) => o.tableId === query.tableId);
    if (query.sessionId) orders = orders.filter((o) => o.sessionId === query.sessionId);
    if (query.station) {
      orders = orders.filter((o) => o.items.some((i) => i.station === query.station));
    }
    return { orders };
  });

  app.get('/v1/orders/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const order = ctx.store.orders.get(id);
    if (!order) return sendError(reply, 404, 'ORDER_NOT_FOUND', 'Order not found');
    return { order };
  });

  app.post('/v1/orders', async (req, reply) => {
    const parsed = CreateOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid order');
    }

    const claims = extractClaims(req, ctx.config.jwtSecret);
    const tableId = parsed.data.tableId ?? claims?.tableId ?? null;
    const table = tableId ? ctx.store.tables.get(tableId) : null;
    if (parsed.data.type === 'DINE_IN' && !table) {
      return sendError(reply, 400, 'TABLE_REQUIRED', 'Dine-in orders require a valid tableId');
    }

    const now = new Date().toISOString();
    const orderId = newId('ord');
    const orderNumber = `#${ctx.store.nextOrderSeq++}`;

    const orderItems: OrderItem[] = [];
    let subtotalMinor = 0;
    let maxPrepTimeMin = 5;

    for (const reqItem of parsed.data.items) {
      const menuItem = ctx.store.menuItems.get(reqItem.menuItemId);
      if (!menuItem) {
        return sendError(reply, 400, 'MENU_ITEM_NOT_FOUND', `Menu item ${reqItem.menuItemId} not found`);
      }
      if (!menuItem.isAvailable) {
        return sendError(reply, 409, 'ITEM_UNAVAILABLE', `${menuItem.name} is currently sold out`);
      }

      const selectedModifiers: SelectedModifier[] = [];
      let modifierDelta = 0;
      for (const sm of reqItem.selectedModifiers) {
        const group = menuItem.modifierGroups.find((g) => g.id === sm.groupId);
        const option = group?.options.find((o) => o.id === sm.optionId);
        if (group && option) {
          selectedModifiers.push({
            groupId: group.id,
            groupName: group.name,
            optionId: option.id,
            label: option.label,
            priceDeltaMinor: option.priceDeltaMinor,
          });
          modifierDelta += option.priceDeltaMinor;
        }
      }

      const unitPriceMinor = menuItem.priceMinor + modifierDelta;
      subtotalMinor += unitPriceMinor * reqItem.quantity;
      maxPrepTimeMin = Math.max(maxPrepTimeMin, menuItem.prepTimeMin);

      orderItems.push({
        id: newId('oi'),
        orderId,
        menuItemId: menuItem.id,
        nameSnapshot: menuItem.name,
        unitPriceMinor,
        quantity: reqItem.quantity,
        selectedModifiers,
        station: menuItem.station,
        status: 'QUEUED',
        specialInstructions: reqItem.specialInstructions ?? null,
        startedAt: null,
        readyAt: null,
      });
    }

    let sessionId = parsed.data.sessionId ?? table?.currentSessionId ?? claims?.sessionId ?? null;
    if (table && !sessionId) {
      sessionId = newId('ses');
      ctx.store.sessions.set(sessionId, {
        id: sessionId,
        branchId: ctx.config.branchId,
        tableId: table.id,
        partySize: 2,
        source: 'QR_DIRECT',
        status: 'ACTIVE',
        startedAt: now,
        endedAt: null,
        tokenHash: sessionId,
        createdAt: now,
        updatedAt: now,
      });
      table.currentSessionId = sessionId;
      if (table.state === 'AVAILABLE' || table.state === 'RESERVED') {
        table.state = 'OCCUPIED';
        table.lastStateChangedAt = now;
        table.updatedAt = now;
      }
    }

    const taxMinor = computeTaxMinor(subtotalMinor, ctx.config.taxRateBps);
    const order: Order = {
      id: orderId,
      branchId: ctx.config.branchId,
      orderNumber,
      sessionId,
      tableId: table?.id ?? null,
      tableCode: table?.code ?? null,
      type: parsed.data.type,
      status: 'ACCEPTED',
      notes: parsed.data.notes ?? null,
      subtotalMinor,
      taxMinor,
      totalMinor: subtotalMinor + taxMinor,
      items: orderItems,
      placedAt: now,
      estimatedReadyAt: new Date(Date.now() + maxPrepTimeMin * 60_000).toISOString(),
      readyAt: null,
      servedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    ctx.store.orders.set(order.id, order);

    const stationRooms = [...new Set(order.items.map((i) => rooms.station(i.station)))];
    const notifyRooms = [
      ...stationRooms,
      rooms.displayStatus(),
      rooms.opsManagers(),
      rooms.opsRunners(),
      ...(table ? [rooms.table(table.id)] : []),
    ];
    ctx.realtime.emit(notifyRooms, 'order.created', { order });
    ctx.notifications.send({
      level: 'info',
      title: `New Order ${order.orderNumber}`,
      body: `${table ? `Table ${table.code}` : 'Takeaway'} • ${order.items.length} item(s)`,
      targetRooms: stationRooms,
    });

    return reply.code(201).send({ order });
  });

  app.patch('/v1/orders/:id/items/:itemId/status', async (req, reply) => {
    const { id, itemId } = req.params as { id: string; itemId: string };
    const order = ctx.store.orders.get(id);
    if (!order) return sendError(reply, 404, 'ORDER_NOT_FOUND', 'Order not found');
    const item = order.items.find((i) => i.id === itemId);
    if (!item) return sendError(reply, 404, 'ITEM_NOT_FOUND', 'Order item not found');

    const parsed = UpdateOrderItemStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid status');
    }

    const nextStatus = parsed.data.status;
    if (!canTransitionOrderItem(item.status, nextStatus)) {
      return sendError(
        reply,
        409,
        'INVALID_TRANSITION',
        `Cannot transition item from ${item.status} to ${nextStatus}`,
      );
    }

    const now = new Date().toISOString();
    const prevOrderStatus = order.status;
    item.status = nextStatus;
    if (nextStatus === 'PREPARING' && !item.startedAt) item.startedAt = now;
    if (nextStatus === 'READY' && !item.readyAt) item.readyAt = now;

    order.status = deriveOrderStatusFromItems(order.items.map((i) => i.status));
    if (order.status === 'READY' && !order.readyAt) order.readyAt = now;
    if (order.status === 'SERVED' && !order.servedAt) order.servedAt = now;
    order.updatedAt = now;

    const targetRooms = [
      rooms.station(item.station),
      rooms.displayStatus(),
      rooms.opsManagers(),
      rooms.opsRunners(),
      ...(order.tableId ? [rooms.table(order.tableId)] : []),
    ];
    ctx.realtime.emit(targetRooms, 'order.item_updated', { order, itemId: item.id });

    if (order.status !== prevOrderStatus) {
      ctx.realtime.emit(targetRooms, 'order.status_changed', { order });
      if (order.status === 'READY') {
        ctx.realtime.emit([rooms.opsRunners(), rooms.opsManagers(), rooms.displayStatus()], 'order.ready_for_pickup', {
          order,
        });
        ctx.notifications.send({
          level: 'warning',
          title: `Order ${order.orderNumber} ready`,
          body: `${order.tableCode ? `Deliver to Table ${order.tableCode}` : 'Ready at takeaway counter'}`,
          targetRooms: [rooms.opsRunners()],
        });
      }
    }

    return { order };
  });

  app.post('/v1/orders/:id/bump', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { targetStatus } = (req.body as { targetStatus?: 'PREPARING' | 'READY' | 'SERVED' }) ?? {};
    const order = ctx.store.orders.get(id);
    if (!order) return sendError(reply, 404, 'ORDER_NOT_FOUND', 'Order not found');

    const now = new Date().toISOString();
    const next =
      targetStatus ??
      (order.status === 'ACCEPTED' || order.status === 'PENDING'
        ? 'PREPARING'
        : order.status === 'PREPARING'
          ? 'READY'
          : 'SERVED');

    for (const item of order.items) {
      if (item.status === 'CANCELLED') continue;
      if (canTransitionOrderItem(item.status, next)) {
        item.status = next;
        if (next === 'PREPARING' && !item.startedAt) item.startedAt = now;
        if (next === 'READY' && !item.readyAt) item.readyAt = now;
      }
    }

    order.status = deriveOrderStatusFromItems(order.items.map((i) => i.status));
    if (order.status === 'READY' && !order.readyAt) order.readyAt = now;
    if (order.status === 'SERVED' && !order.servedAt) order.servedAt = now;
    order.updatedAt = now;

    const targetRooms = [
      ...new Set(order.items.map((i) => rooms.station(i.station))),
      rooms.displayStatus(),
      rooms.opsManagers(),
      rooms.opsRunners(),
      ...(order.tableId ? [rooms.table(order.tableId)] : []),
    ];
    ctx.realtime.emit(targetRooms, 'order.status_changed', { order });
    if (order.status === 'READY') {
      ctx.realtime.emit([rooms.opsRunners(), rooms.opsManagers()], 'order.ready_for_pickup', { order });
    }
    return { order };
  });

  app.post('/v1/orders/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    const order = ctx.store.orders.get(id);
    if (!order) return sendError(reply, 404, 'ORDER_NOT_FOUND', 'Order not found');

    const parsed = CancelOrderSchema.safeParse(req.body ?? {});
    if (order.status === 'SERVED' || order.status === 'COMPLETED') {
      return sendError(reply, 409, 'CANNOT_CANCEL', 'Cannot cancel an order that has already been served');
    }
    const now = new Date().toISOString();
    order.status = 'CANCELLED';
    for (const item of order.items) item.status = 'CANCELLED';
    order.updatedAt = now;

    ctx.realtime.broadcastAll('order.cancelled', { order, reason: parsed.success ? parsed.data.reason : undefined });
    return { order };
  });
}
