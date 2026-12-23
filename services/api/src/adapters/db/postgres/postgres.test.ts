import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../../app.js';
import { createPool } from './index.js';

const testDbUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe('@rms/api PostgreSQL persistence', { skip: !testDbUrl }, () => {
  it('migrates, seeds, persists mutations, and survives full restart', async () => {
    const branchId = 'branch_01';

    // Boot #1: auto-migrates, auto-seeds, executes full workflow
    const boot1 = await createApp({
      dbAdapter: 'postgres',
      databaseUrl: testDbUrl!,
      dbSsl: false,
      dbAutoMigrate: true,
      branchId,
      escalationIntervalMs: 60_000,
    });

    const health = await boot1.app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().dbAdapter, 'postgres');
    assert.equal(health.json().db.ok, true);
    assert.ok(health.json().db.appliedMigrations >= 1);

    // Trigger entry -> auto-seat with idempotency key
    const idemKey = `idem_${Date.now()}`;
    const entryRes = await boot1.app.inject({
      method: 'POST',
      url: '/v1/entry/events',
      headers: { 'x-event-id': idemKey },
      payload: { direction: 'IN', partySize: 2, source: 'CAMERA_AI', confidence: 0.98 },
    });
    assert.equal(entryRes.statusCode, 201);
    const tableId = entryRes.json().assignedTable.id as string;
    const sessionId = entryRes.json().session.id as string;

    // Place order
    const orderRes = await boot1.app.inject({
      method: 'POST',
      url: '/v1/orders',
      payload: {
        type: 'DINE_IN',
        tableId,
        sessionId,
        items: [{ menuItemId: 'item_lotus_stem', quantity: 2, selectedModifiers: [] }],
      },
    });
    assert.equal(orderRes.statusCode, 201);
    const orderId = orderRes.json().order.id as string;
    const orderNumber = orderRes.json().order.orderNumber as string;

    // Raise request
    const reqRes = await boot1.app.inject({
      method: 'POST',
      url: '/v1/requests',
      payload: { tableId, type: 'NAPKINS', note: 'Extra napkins please' },
    });
    assert.equal(reqRes.statusCode, 201);
    const reqId = reqRes.json().request.id as string;

    // Full clean shutdown
    await boot1.app.close();

    // Boot #2: fresh process/store hydrated purely from PostgreSQL
    const boot2 = await createApp({
      dbAdapter: 'postgres',
      databaseUrl: testDbUrl!,
      dbSsl: false,
      dbAutoMigrate: false,
      branchId,
      escalationIntervalMs: 60_000,
    });

    try {
      const ordersAfter = await boot2.app.inject({ method: 'GET', url: '/v1/orders' });
      const foundOrder = ordersAfter.json().orders.find((o: { id: string }) => o.id === orderId);
      assert.ok(foundOrder, 'Order must survive server restart in PostgreSQL');
      assert.equal(foundOrder.orderNumber, orderNumber);
      assert.equal(foundOrder.subtotalMinor, 58000);

      const reqsAfter = await boot2.app.inject({ method: 'GET', url: '/v1/requests' });
      const foundReq = reqsAfter.json().requests.find((r: { id: string }) => r.id === reqId);
      assert.ok(foundReq, 'Service request must survive server restart in PostgreSQL');
      assert.equal(foundReq.note, 'Extra napkins please');

      // Idempotency key must survive restart!
      const dupEntry = await boot2.app.inject({
        method: 'POST',
        url: '/v1/entry/events',
        headers: { 'x-event-id': idemKey },
        payload: { direction: 'IN', partySize: 2, source: 'CAMERA_AI', confidence: 0.98 },
      });
      assert.equal(dupEntry.statusCode, 200);
      assert.equal(dupEntry.json().deduplicated, true);
    } finally {
      await boot2.app.close();
      // Reset test branch cleanly only if explicitly requested
      if (process.env.TEST_CLEAN_BRANCH === 'true') {
        const pool = createPool(testDbUrl!, false);
        await pool.query('DELETE FROM branches WHERE id = $1', [branchId]);
        await pool.end();
      }
    }
  });
});
