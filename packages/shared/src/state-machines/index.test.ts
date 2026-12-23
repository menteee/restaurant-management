import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionOrder,
  canTransitionRequest,
  canTransitionTable,
  computeTaxMinor,
  deriveOrderStatusFromItems,
  formatMoney,
} from '../index.js';

describe('@rms/shared state machines & helpers', () => {
  it('enforces valid table state transitions', () => {
    assert.equal(canTransitionTable('AVAILABLE', 'RESERVED'), true);
    assert.equal(canTransitionTable('RESERVED', 'OCCUPIED'), true);
    assert.equal(canTransitionTable('OCCUPIED', 'CLEANING'), true);
    assert.equal(canTransitionTable('CLEANING', 'AVAILABLE'), true);
    assert.equal(canTransitionTable('CLEANING', 'OCCUPIED'), false);
    assert.equal(canTransitionTable('OUT_OF_SERVICE', 'OCCUPIED'), false);
  });

  it('derives order status from kitchen item statuses', () => {
    assert.equal(deriveOrderStatusFromItems(['QUEUED', 'QUEUED']), 'ACCEPTED');
    assert.equal(deriveOrderStatusFromItems(['QUEUED', 'PREPARING']), 'PREPARING');
    assert.equal(deriveOrderStatusFromItems(['READY', 'READY']), 'READY');
    assert.equal(deriveOrderStatusFromItems(['READY', 'SERVED']), 'READY');
    assert.equal(deriveOrderStatusFromItems(['SERVED', 'CANCELLED']), 'SERVED');
    assert.equal(deriveOrderStatusFromItems(['CANCELLED']), 'CANCELLED');
  });

  it('guards order & request transitions', () => {
    assert.equal(canTransitionOrder('PENDING', 'PREPARING'), true);
    assert.equal(canTransitionOrder('COMPLETED', 'PREPARING'), false);
    assert.equal(canTransitionRequest('OPEN', 'ESCALATED'), true);
    assert.equal(canTransitionRequest('RESOLVED', 'OPEN'), false);
  });

  it('computes GST and formats INR minor units', () => {
    assert.equal(computeTaxMinor(100000, 500), 5000);
    assert.match(formatMoney(45000, 'INR'), /450/);
  });
});
