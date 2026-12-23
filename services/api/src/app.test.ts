import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';

describe('@rms/api integration flows', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('supports entry detection -> auto-seating -> order -> KDS ready -> request -> billing', async () => {
    const { app } = await createApp({ escalationIntervalMs: 60_000 });
    cleanups.push(() => app.close());

    // 1. Entry event auto-assigns an available table
    const entryRes = await app.inject({
      method: 'POST',
      url: '/v1/entry/events',
      payload: { direction: 'IN', partySize: 2, source: 'CAMERA_AI', confidence: 0.97 },
    });
    assert.equal(entryRes.statusCode, 201);
    const entryData = entryRes.json();
    assert.ok(entryData.assignedTable, 'Expected an available table to be auto-assigned');
    assert.ok(entryData.session);
    const tableId = entryData.assignedTable.id as string;
    const sessionId = entryData.session.id as string;

    // 2. Guest places order using server-side pricing
    const orderRes = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      payload: {
        type: 'DINE_IN',
        tableId,
        sessionId,
        items: [{ menuItemId: 'item_paneer_tikka', quantity: 2, selectedModifiers: [] }],
      },
    });
    assert.equal(orderRes.statusCode, 201);
    const order = orderRes.json().order;
    assert.equal(order.subtotalMinor, 68000);
    assert.equal(order.taxMinor, 3400);

    // 3. Kitchen bumps order to READY then SERVED
    const readyRes = await app.inject({
      method: 'POST',
      url: `/v1/orders/${order.id}/bump`,
      payload: { targetStatus: 'READY' },
    });
    assert.equal(readyRes.statusCode, 200);
    assert.equal(readyRes.json().order.status, 'READY');

    // 4. Guest raises a request and duplicate is deduplicated
    const req1 = await app.inject({
      method: 'POST',
      url: '/v1/requests',
      payload: { tableId, type: 'WATER', note: 'Cold water' },
    });
    assert.equal(req1.statusCode, 201);
    const req2 = await app.inject({
      method: 'POST',
      url: '/v1/requests',
      payload: { tableId, type: 'WATER' },
    });
    assert.equal(req2.statusCode, 200);
    assert.equal(req2.json().deduplicated, true);

    // 5. Guest fetches bill and settles it -> table transitions to CLEANING
    const billRes = await app.inject({
      method: 'GET',
      url: `/v1/bills/session/${sessionId}`,
    });
    assert.equal(billRes.statusCode, 200);
    const bill = billRes.json().bill;
    assert.equal(bill.totalMinor, 71400);

    const payRes = await app.inject({
      method: 'POST',
      url: `/v1/bills/${bill.id}/pay`,
      payload: { provider: 'MOCK', tipMinor: 5000 },
    });
    assert.equal(payRes.statusCode, 200);
    assert.equal(payRes.json().bill.status, 'PAID');

    const tablesRes = await app.inject({ method: 'GET', url: '/v1/tables' });
    const updatedTable = tablesRes.json().tables.find((t: { id: string }) => t.id === tableId);
    assert.equal(updatedTable.state, 'CLEANING');
  });

  it('authenticates staff by PIN and rejects invalid PIN', async () => {
    const { app } = await createApp({ escalationIntervalMs: 60_000 });
    cleanups.push(() => app.close());

    const bad = await app.inject({
      method: 'POST',
      url: '/v1/auth/staff/login',
      payload: { pin: '0000' },
    });
    assert.equal(bad.statusCode, 401);

    const ok = await app.inject({
      method: 'POST',
      url: '/v1/auth/staff/login',
      payload: { pin: '9999' },
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().staff.role, 'MANAGER');
  });
});
