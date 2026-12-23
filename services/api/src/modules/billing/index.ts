import type { FastifyInstance } from 'fastify';
import { PayBillSchema, computeTaxMinor, rooms } from '@rms/shared';
import type { Bill, BillLineItem } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { newId, sendError } from '../../context.js';
import { computeOccupancy } from '../tables/index.js';

function buildOrRefreshBill(ctx: AppContext, sessionId: string): Bill | null {
  const session = ctx.store.sessions.get(sessionId);
  if (!session) return null;
  const table = ctx.store.tables.get(session.tableId);
  if (!table) return null;

  const orders = [...ctx.store.orders.values()].filter(
    (o) => o.sessionId === sessionId && o.status !== 'CANCELLED',
  );

  const lineItems: BillLineItem[] = [];
  let subtotalMinor = 0;
  for (const order of orders) {
    for (const item of order.items) {
      if (item.status === 'CANCELLED') continue;
      const lineTotalMinor = item.unitPriceMinor * item.quantity;
      subtotalMinor += lineTotalMinor;
      lineItems.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        itemName: item.nameSnapshot,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        lineTotalMinor,
      });
    }
  }

  const taxMinor = computeTaxMinor(subtotalMinor, ctx.config.taxRateBps);
  const existing = [...ctx.store.bills.values()].find((b) => b.sessionId === sessionId);
  const now = new Date().toISOString();

  if (existing) {
    if (existing.status !== 'PAID') {
      existing.subtotalMinor = subtotalMinor;
      existing.taxMinor = taxMinor;
      existing.totalMinor = Math.max(0, subtotalMinor - existing.discountMinor + taxMinor + existing.tipMinor);
      existing.lineItems = lineItems;
      existing.updatedAt = now;
    }
    return existing;
  }

  const bill: Bill = {
    id: newId('bill'),
    branchId: ctx.config.branchId,
    sessionId,
    tableId: table.id,
    tableCode: table.code,
    subtotalMinor,
    discountMinor: 0,
    taxMinor,
    tipMinor: 0,
    totalMinor: subtotalMinor + taxMinor,
    paidMinor: 0,
    status: subtotalMinor > 0 ? 'PENDING_PAYMENT' : 'DRAFT',
    splitMode: 'NONE',
    lineItems,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  ctx.store.bills.set(bill.id, bill);
  return bill;
}

export function registerBillingRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/bills/session/:sessionId', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const bill = buildOrRefreshBill(ctx, sessionId);
    if (!bill) return sendError(reply, 404, 'SESSION_NOT_FOUND', 'Table session not found');
    const payments = [...ctx.store.payments.values()].filter((p) => p.billId === bill.id);
    return { bill, payments, currency: ctx.config.currency, taxRateBps: ctx.config.taxRateBps };
  });

  app.get('/v1/bills', async () => {
    for (const session of ctx.store.sessions.values()) {
      buildOrRefreshBill(ctx, session.id);
    }
    return { bills: [...ctx.store.bills.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
  });

  app.post('/v1/bills/:id/pay', async (req, reply) => {
    const { id } = req.params as { id: string };
    const bill = ctx.store.bills.get(id);
    if (!bill) return sendError(reply, 404, 'BILL_NOT_FOUND', 'Bill not found');
    if (bill.status === 'PAID') return sendError(reply, 409, 'ALREADY_PAID', 'Bill is already settled');

    const parsed = PayBillSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid payment');
    }

    bill.tipMinor = parsed.data.tipMinor;
    bill.splitMode = parsed.data.splitMode;
    bill.totalMinor = bill.subtotalMinor - bill.discountMinor + bill.taxMinor + bill.tipMinor;
    const dueMinor = Math.max(0, bill.totalMinor - bill.paidMinor);
    const chargeMinor = Math.min(dueMinor, parsed.data.amountMinor ?? dueMinor);

    const { payment, autoConfirmed } = await ctx.payments.initiate({
      billId: bill.id,
      branchId: ctx.config.branchId,
      tableCode: bill.tableCode,
      amountMinor: chargeMinor,
      currency: ctx.config.currency,
      provider: parsed.data.provider,
    });
    ctx.store.payments.set(payment.id, payment);

    const now = new Date().toISOString();
    if (autoConfirmed) {
      bill.paidMinor += payment.amountMinor;
      bill.status = bill.paidMinor >= bill.totalMinor ? 'PAID' : 'PARTIALLY_PAID';
      if (bill.status === 'PAID') {
        bill.closedAt = now;
        const table = ctx.store.tables.get(bill.tableId);
        const session = ctx.store.sessions.get(bill.sessionId);
        if (session) {
          session.status = 'CLOSED';
          session.endedAt = now;
          session.updatedAt = now;
        }
        if (table) {
          table.state = 'CLEANING';
          table.currentSessionId = null;
          table.lastStateChangedAt = now;
          table.updatedAt = now;
          ctx.realtime.emit([rooms.opsRunners(), rooms.opsManagers()], 'table.needs_cleaning', { table });
          ctx.realtime.emit(
            [rooms.table(table.id), rooms.opsRunners(), rooms.opsManagers()],
            'table.updated',
            { table, occupancy: computeOccupancy(ctx) },
          );
        }
      }
    }
    bill.updatedAt = now;

    ctx.realtime.emit([rooms.table(bill.tableId), rooms.opsManagers()], 'bill.updated', { bill });
    return { bill, payment };
  });

  app.post('/v1/payments/:paymentId/confirm', async (req, reply) => {
    const { paymentId } = req.params as { paymentId: string };
    const payment = ctx.store.payments.get(paymentId);
    if (!payment) return sendError(reply, 404, 'PAYMENT_NOT_FOUND', 'Payment not found');
    const bill = ctx.store.bills.get(payment.billId);
    if (!bill) return sendError(reply, 404, 'BILL_NOT_FOUND', 'Bill not found');

    if (payment.status !== 'SUCCEEDED') {
      const now = new Date().toISOString();
      payment.status = 'SUCCEEDED';
      payment.paidAt = now;
      payment.updatedAt = now;
      bill.paidMinor += payment.amountMinor;
      bill.status = bill.paidMinor >= bill.totalMinor ? 'PAID' : 'PARTIALLY_PAID';
      if (bill.status === 'PAID') {
        bill.closedAt = now;
        const table = ctx.store.tables.get(bill.tableId);
        const session = ctx.store.sessions.get(bill.sessionId);
        if (session) {
          session.status = 'CLOSED';
          session.endedAt = now;
          session.updatedAt = now;
        }
        if (table) {
          table.state = 'CLEANING';
          table.currentSessionId = null;
          table.lastStateChangedAt = now;
          table.updatedAt = now;
          ctx.realtime.emit([rooms.opsRunners(), rooms.opsManagers()], 'table.needs_cleaning', { table });
          ctx.realtime.emit(
            [rooms.table(table.id), rooms.opsRunners(), rooms.opsManagers()],
            'table.updated',
            { table, occupancy: computeOccupancy(ctx) },
          );
        }
      }
      bill.updatedAt = now;
      ctx.realtime.emit([rooms.table(bill.tableId), rooms.opsManagers()], 'bill.updated', { bill });
    }
    return { bill, payment };
  });
}
