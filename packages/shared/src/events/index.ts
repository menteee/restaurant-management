import type {
  Bill,
  EntryEvent,
  MenuItem,
  OccupancySnapshot,
  Order,
  PrepStation,
  ServiceRequest,
  Table,
  WaitlistEntry,
} from '../types/index.js';

export interface RealtimeEventMap {
  'entry.detected': { event: EntryEvent; occupancy: OccupancySnapshot };
  'table.updated': { table: Table; occupancy: OccupancySnapshot };
  'table.needs_cleaning': { table: Table };
  'waitlist.updated': { entries: WaitlistEntry[]; occupancy: OccupancySnapshot };
  'menu.updated': { item: MenuItem };
  'menu.availability_changed': { itemId: string; name: string; isAvailable: boolean };
  'order.created': { order: Order };
  'order.item_updated': { order: Order; itemId: string };
  'order.status_changed': { order: Order };
  'order.ready_for_pickup': { order: Order };
  'order.cancelled': { order: Order; reason?: string };
  'request.created': { request: ServiceRequest };
  'request.updated': { request: ServiceRequest };
  'request.escalated': { request: ServiceRequest };
  'bill.updated': { bill: Bill };
}

export type RealtimeEventName = keyof RealtimeEventMap;

export interface EventEnvelope<K extends RealtimeEventName = RealtimeEventName> {
  event: K;
  version: 1;
  branchId: string;
  emittedAt: string;
  correlationId: string;
  payload: RealtimeEventMap[K];
}

export const rooms = {
  table: (tableId: string) => `table:${tableId}`,
  station: (station: PrepStation) => `station:${station}`,
  displayStatus: () => 'display:status',
  displayMenu: () => 'display:menu',
  opsRunners: () => 'ops:runners',
  opsManagers: () => 'ops:managers',
} as const;

export function createEventEnvelope<K extends RealtimeEventName>(
  event: K,
  branchId: string,
  payload: RealtimeEventMap[K],
  correlationId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
): EventEnvelope<K> {
  return {
    event,
    version: 1,
    branchId,
    emittedAt: new Date().toISOString(),
    correlationId,
    payload,
  };
}
