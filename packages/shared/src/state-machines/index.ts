import type {
  OrderItemStatus,
  OrderStatus,
  RequestStatus,
  TableState,
  WaitlistStatus,
} from '../types/index.js';

export const TABLE_TRANSITIONS: Record<TableState, readonly TableState[]> = {
  AVAILABLE: ['RESERVED', 'OCCUPIED', 'OUT_OF_SERVICE'],
  RESERVED: ['OCCUPIED', 'AVAILABLE', 'OUT_OF_SERVICE'],
  OCCUPIED: ['BILL_REQUESTED', 'CLEANING', 'AVAILABLE'],
  BILL_REQUESTED: ['CLEANING', 'OCCUPIED', 'AVAILABLE'],
  CLEANING: ['AVAILABLE', 'OUT_OF_SERVICE'],
  OUT_OF_SERVICE: ['AVAILABLE'],
};

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ['ACCEPTED', 'PREPARING', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'COMPLETED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const ORDER_ITEM_TRANSITIONS: Record<OrderItemStatus, readonly OrderItemStatus[]> = {
  QUEUED: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
};

export const REQUEST_TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  OPEN: ['ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'ESCALATED', 'CANCELLED'],
  ACKNOWLEDGED: ['IN_PROGRESS', 'RESOLVED', 'ESCALATED', 'CANCELLED'],
  IN_PROGRESS: ['RESOLVED', 'ESCALATED', 'CANCELLED'],
  ESCALATED: ['ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
  RESOLVED: [],
  CANCELLED: [],
};

export const WAITLIST_TRANSITIONS: Record<WaitlistStatus, readonly WaitlistStatus[]> = {
  WAITING: ['CALLED', 'SEATED', 'EXPIRED', 'CANCELLED'],
  CALLED: ['SEATED', 'EXPIRED', 'CANCELLED', 'WAITING'],
  SEATED: [],
  EXPIRED: ['WAITING'],
  CANCELLED: [],
};

export function canTransitionTable(from: TableState, to: TableState): boolean {
  return from === to || TABLE_TRANSITIONS[from].includes(to);
}

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return from === to || ORDER_TRANSITIONS[from].includes(to);
}

export function canTransitionOrderItem(from: OrderItemStatus, to: OrderItemStatus): boolean {
  return from === to || ORDER_ITEM_TRANSITIONS[from].includes(to);
}

export function canTransitionRequest(from: RequestStatus, to: RequestStatus): boolean {
  return from === to || REQUEST_TRANSITIONS[from].includes(to);
}

export function canTransitionWaitlist(from: WaitlistStatus, to: WaitlistStatus): boolean {
  return from === to || WAITLIST_TRANSITIONS[from].includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(entity: string, from: string, to: string) {
    super(`Invalid ${entity} transition: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition(
  entity: string,
  from: string,
  to: string,
  allowed: boolean,
): void {
  if (!allowed) {
    throw new InvalidTransitionError(entity, from, to);
  }
}

export function deriveOrderStatusFromItems(statuses: readonly OrderItemStatus[]): OrderStatus {
  const active = statuses.filter((s) => s !== 'CANCELLED');
  if (active.length === 0) return 'CANCELLED';
  if (active.every((s) => s === 'SERVED')) return 'SERVED';
  if (active.every((s) => s === 'READY' || s === 'SERVED')) return 'READY';
  if (active.some((s) => s === 'PREPARING' || s === 'READY' || s === 'SERVED')) return 'PREPARING';
  return 'ACCEPTED';
}
