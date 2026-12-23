import type {
  AnalyticsSummary,
  Bill,
  EntryEvent,
  MenuCategory,
  MenuItem,
  OccupancySnapshot,
  Order,
  Payment,
  PaymentProvider,
  PrepStation,
  RequestType,
  ServiceRequest,
  StaffUser,
  Table,
  TableSession,
  TableState,
  WaitlistEntry,
  Zone,
} from '@rms/shared';

export interface TableWithMeta extends Table {
  qrToken: string;
  activeSession: TableSession | null;
}

export interface SnapshotResponse {
  branchName: string;
  currency: string;
  taxRateBps: number;
  zones: Zone[];
  tables: TableWithMeta[];
  occupancy: OccupancySnapshot;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  orders: Order[];
  requests: ServiceRequest[];
  waitlist: WaitlistEntry[];
  entryEvents: EntryEvent[];
  analytics: AnalyticsSummary;
  recentAlerts: Array<{ level: string; title: string; body: string; createdAt: string }>;
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: { message?: string } })?.error?.message ?? `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  async loadSnapshot(): Promise<SnapshotResponse> {
    const [tablesRes, menuRes, ordersRes, reqRes, entryRes, analyticsRes] = await Promise.all([
      request<{ branch: { name: string }; zones: Zone[]; tables: TableWithMeta[]; occupancy: OccupancySnapshot }>('/v1/tables'),
      request<{ categories: MenuCategory[]; items: MenuItem[]; currency: string; taxRateBps: number }>('/v1/menu'),
      request<{ orders: Order[] }>('/v1/orders'),
      request<{ requests: ServiceRequest[] }>('/v1/requests'),
      request<{ occupancy: OccupancySnapshot; recentEvents: EntryEvent[]; waitlist: WaitlistEntry[] }>('/v1/entry/occupancy'),
      request<{ summary: AnalyticsSummary; recentAlerts: Array<{ level: string; title: string; body: string; createdAt: string }> }>('/v1/analytics/summary'),
    ]);

    return {
      branchName: tablesRes.branch.name,
      currency: menuRes.currency,
      taxRateBps: menuRes.taxRateBps,
      zones: tablesRes.zones,
      tables: tablesRes.tables,
      occupancy: tablesRes.occupancy,
      categories: menuRes.categories,
      menuItems: menuRes.items,
      orders: ordersRes.orders,
      requests: reqRes.requests,
      waitlist: entryRes.waitlist,
      entryEvents: entryRes.recentEvents,
      analytics: analyticsRes.summary,
      recentAlerts: analyticsRes.recentAlerts,
    };
  },

  recordEntry(payload: {
    direction: 'IN' | 'OUT';
    partySize: number;
    source: 'CAMERA_AI' | 'IOT_SENSOR' | 'KIOSK' | 'MANUAL';
    confidence?: number;
  }) {
    return request<{
      event: EntryEvent;
      occupancy: OccupancySnapshot;
      assignedTable: TableWithMeta | null;
      session: TableSession | null;
      guestToken: string | null;
      waitlistEntry: WaitlistEntry | null;
    }>('/v1/entry/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  joinWaitlist(payload: { partySize: number; guestLabel?: string }) {
    return request<{ entry: WaitlistEntry; occupancy: OccupancySnapshot }>('/v1/waitlist', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  callWaitlist(id: string) {
    return request<{ entry: WaitlistEntry; table: Table }>(`/v1/waitlist/${id}/call`, {
      method: 'POST',
    });
  },

  updateWaitlist(id: string, status: 'SEATED' | 'CANCELLED' | 'EXPIRED') {
    return request<{ entry: WaitlistEntry }>(`/v1/waitlist/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  exchangeQrSession(tableCode: string, partySize = 2) {
    return request<{ token: string; table: Table; session: TableSession }>('/v1/tables/sessions/qr', {
      method: 'POST',
      body: JSON.stringify({ tableCode, partySize }),
    });
  },

  updateTableState(tableId: string, state: TableState) {
    return request<{ table: Table; occupancy: OccupancySnapshot }>(`/v1/tables/${tableId}/state`, {
      method: 'PATCH',
      body: JSON.stringify({ state }),
    });
  },

  rotateTableQr(tableId: string) {
    return request<{ table: Table; qrToken: string }>(`/v1/tables/${tableId}/rotate-qr`, {
      method: 'POST',
    });
  },

  placeOrder(payload: {
    type: 'DINE_IN' | 'TAKEAWAY';
    tableId?: string | null;
    sessionId?: string | null;
    notes?: string | null;
    items: Array<{
      menuItemId: string;
      quantity: number;
      selectedModifiers: Array<{ groupId: string; optionId: string }>;
      specialInstructions?: string | null;
    }>;
  }) {
    return request<{ order: Order }>('/v1/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateOrderItemStatus(orderId: string, itemId: string, status: 'QUEUED' | 'PREPARING' | 'READY' | 'SERVED') {
    return request<{ order: Order }>(`/v1/orders/${orderId}/items/${itemId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  bumpOrder(orderId: string, targetStatus?: 'PREPARING' | 'READY' | 'SERVED') {
    return request<{ order: Order }>(`/v1/orders/${orderId}/bump`, {
      method: 'POST',
      body: JSON.stringify({ targetStatus }),
    });
  },

  raiseRequest(payload: { tableId: string; type: RequestType; note?: string }) {
    return request<{ request: ServiceRequest; deduplicated?: boolean }>('/v1/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  claimRequest(id: string, staffName?: string) {
    return request<{ request: ServiceRequest }>(`/v1/requests/${id}/claim`, {
      method: 'PATCH',
      body: JSON.stringify({ staffName }),
    });
  },

  resolveRequest(id: string) {
    return request<{ request: ServiceRequest }>(`/v1/requests/${id}/resolve`, {
      method: 'PATCH',
    });
  },

  getSessionBill(sessionId: string) {
    return request<{ bill: Bill; payments: Payment[] }>(`/v1/bills/session/${sessionId}`);
  },

  payBill(billId: string, provider: PaymentProvider, tipMinor = 0) {
    return request<{ bill: Bill; payment: Payment }>(`/v1/bills/${billId}/pay`, {
      method: 'POST',
      body: JSON.stringify({ provider, tipMinor }),
    });
  },

  confirmPayment(paymentId: string) {
    return request<{ bill: Bill; payment: Payment }>(`/v1/payments/${paymentId}/confirm`, {
      method: 'POST',
    });
  },

  toggleMenuAvailability(itemId: string, isAvailable: boolean) {
    return request<{ item: MenuItem }>(`/v1/menu/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isAvailable }),
    });
  },

  createMenuItem(payload: {
    categoryId: string;
    name: string;
    description: string;
    priceMinor: number;
    station: PrepStation;
    prepTimeMin: number;
    dietaryTags: string[];
  }) {
    return request<{ item: MenuItem }>('/v1/menu/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  staffLogin(pin: string) {
    return request<{ token: string; staff: StaffUser }>('/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },
};
