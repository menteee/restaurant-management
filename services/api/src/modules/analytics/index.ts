import type { FastifyInstance } from 'fastify';
import type { AnalyticsSummary } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { computeOccupancy } from '../tables/index.js';

export function registerAnalyticsRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/analytics/summary', async () => {
    const orders = [...ctx.store.orders.values()];
    const activeOrders = orders.filter((o) =>
      ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status),
    ).length;
    const completedOrders = orders.filter((o) => o.status === 'SERVED' || o.status === 'COMPLETED').length;
    const cancelledOrders = orders.filter((o) => o.status === 'CANCELLED').length;
    const nonCancelled = orders.filter((o) => o.status !== 'CANCELLED');
    const revenueMinor = nonCancelled.reduce((sum, o) => sum + o.totalMinor, 0);
    const avgOrderValueMinor = nonCancelled.length ? Math.round(revenueMinor / nonCancelled.length) : 0;

    const readyDurations = orders
      .filter((o) => o.readyAt)
      .map((o) => Math.max(1, (Date.parse(o.readyAt!) - Date.parse(o.placedAt)) / 60_000));
    const avgPrepTimeMin = readyDurations.length
      ? Math.round((readyDurations.reduce((a, b) => a + b, 0) / readyDurations.length) * 10) / 10
      : 0;

    const requests = [...ctx.store.requests.values()];
    const openRequests = requests.filter((r) =>
      ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'ESCALATED'].includes(r.status),
    ).length;
    const escalatedRequests = requests.filter((r) => r.status === 'ESCALATED').length;
    const resolved = requests.filter((r) => r.resolvedAt);
    const avgRequestResolutionSec = resolved.length
      ? Math.round(
          resolved.reduce((sum, r) => sum + (Date.parse(r.resolvedAt!) - Date.parse(r.createdAt)) / 1000, 0) /
            resolved.length,
        )
      : 0;
    const compliant = requests.filter((r) => !r.escalatedAt).length;
    const slaCompliancePct = requests.length ? Math.round((compliant / requests.length) * 100) : 100;

    const itemMap = new Map<string, { menuItemId: string; name: string; quantity: number; revenueMinor: number }>();
    for (const order of nonCancelled) {
      for (const item of order.items) {
        if (item.status === 'CANCELLED') continue;
        const curr = itemMap.get(item.menuItemId) ?? {
          menuItemId: item.menuItemId,
          name: item.nameSnapshot,
          quantity: 0,
          revenueMinor: 0,
        };
        curr.quantity += item.quantity;
        curr.revenueMinor += item.unitPriceMinor * item.quantity;
        itemMap.set(item.menuItemId, curr);
      }
    }

    const totalEntriesToday = ctx.store.entryEvents
      .filter((e) => e.direction === 'IN')
      .reduce((sum, e) => sum + e.partySize, 0);
    const totalExitsToday = ctx.store.entryEvents
      .filter((e) => e.direction === 'OUT')
      .reduce((sum, e) => sum + e.partySize, 0);

    const hourlyBuckets = new Map<string, { hour: string; entries: number; exits: number; orders: number }>();
    const currentHour = new Date().getHours();
    for (let offset = 5; offset >= 0; offset -= 1) {
      const h = (currentHour - offset + 24) % 24;
      const label = `${String(h).padStart(2, '0')}:00`;
      hourlyBuckets.set(label, { hour: label, entries: 0, exits: 0, orders: 0 });
    }
    for (const ev of ctx.store.entryEvents) {
      const h = `${String(new Date(ev.detectedAt).getHours()).padStart(2, '0')}:00`;
      const bucket = hourlyBuckets.get(h);
      if (bucket) {
        if (ev.direction === 'IN') bucket.entries += ev.partySize;
        else bucket.exits += ev.partySize;
      }
    }
    for (const ord of nonCancelled) {
      const h = `${String(new Date(ord.placedAt).getHours()).padStart(2, '0')}:00`;
      const bucket = hourlyBuckets.get(h);
      if (bucket) bucket.orders += 1;
    }

    const summary: AnalyticsSummary = {
      branchId: ctx.config.branchId,
      totalOrders: orders.length,
      activeOrders,
      completedOrders,
      cancelledOrders,
      revenueMinor,
      avgOrderValueMinor,
      avgPrepTimeMin,
      openRequests,
      escalatedRequests,
      avgRequestResolutionSec,
      slaCompliancePct,
      totalEntriesToday,
      totalExitsToday,
      hourlyFootfall: [...hourlyBuckets.values()],
      topItems: [...itemMap.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5),
      generatedAt: new Date().toISOString(),
    };

    return {
      summary,
      occupancy: computeOccupancy(ctx),
      recentAlerts: ctx.notifications.recent(15),
    };
  });
}
