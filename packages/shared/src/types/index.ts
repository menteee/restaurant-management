export type PrepStation = 'HOT' | 'COLD' | 'GRILL' | 'BAR' | 'PASS';
export type DietaryTag = 'VEG' | 'VEGAN' | 'GLUTEN_FREE' | 'SPICY' | 'CONTAINS_NUTS';
export type TableState =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'OCCUPIED'
  | 'BILL_REQUESTED'
  | 'CLEANING'
  | 'OUT_OF_SERVICE';

export type SessionSource = 'VISION_AUTO' | 'KIOSK' | 'QR_DIRECT' | 'STAFF';
export type SessionStatus = 'ACTIVE' | 'BILLING' | 'CLOSED';

export type EntryDirection = 'IN' | 'OUT';
export type EntrySource = 'CAMERA_AI' | 'IOT_SENSOR' | 'KIOSK' | 'MANUAL';

export type WaitlistStatus = 'WAITING' | 'CALLED' | 'SEATED' | 'EXPIRED' | 'CANCELLED';

export type OrderType = 'DINE_IN' | 'TAKEAWAY';
export type OrderStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'CANCELLED';

export type OrderItemStatus = 'QUEUED' | 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';

export type RequestType =
  | 'WATER'
  | 'CUTLERY'
  | 'NAPKINS'
  | 'CLEAN_TABLE'
  | 'BILL'
  | 'ALLERGY_HELP'
  | 'STAFF_ASSIST';

export type RequestPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type RequestStatus =
  | 'OPEN'
  | 'ACKNOWLEDGED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'ESCALATED'
  | 'CANCELLED';

export type BillStatus = 'DRAFT' | 'PENDING_PAYMENT' | 'PAID' | 'PARTIALLY_PAID' | 'REFUNDED';
export type SplitMode = 'NONE' | 'EQUAL' | 'BY_ITEM';
export type PaymentProvider = 'MOCK' | 'UPI_QR' | 'CARD_GATEWAY' | 'CASH';
export type PaymentStatus = 'INITIATED' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';

export type StaffRole = 'KITCHEN' | 'RUNNER' | 'MANAGER';

export interface BaseEntity {
  id: string;
  branchId: string;
  createdAt: string;
  updatedAt: string;
}

export interface BranchSettings {
  autoSeatTimeoutSec: number;
  defaultPrepTimeMin: number;
  takeawayEnabled: boolean;
  slaMinutesByRequest: Record<RequestType, number>;
  maxPartySize: number;
  avgTurnTimeMin: number;
}

export interface Branch extends BaseEntity {
  name: string;
  currency: string;
  taxRateBps: number;
  timezone: string;
  settings: BranchSettings;
}

export interface Zone extends BaseEntity {
  name: string;
  sortOrder: number;
}

export interface FloorPosition {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: 'rect' | 'round';
}

export interface Table extends BaseEntity {
  zoneId: string;
  code: string;
  capacity: number;
  state: TableState;
  qrSecretVersion: number;
  currentSessionId: string | null;
  floorPosition: FloorPosition;
  occupancyConfidence: number;
  lastStateChangedAt: string;
}

export interface TableSession extends BaseEntity {
  tableId: string;
  partySize: number;
  source: SessionSource;
  status: SessionStatus;
  startedAt: string;
  endedAt: string | null;
  tokenHash: string;
}

export interface EntryEvent extends BaseEntity {
  deviceId: string;
  direction: EntryDirection;
  partySize: number;
  zoneId: string | null;
  confidence: number;
  source: EntrySource;
  detectedAt: string;
  assignedTableId: string | null;
  waitlistId: string | null;
}

export interface WaitlistEntry extends BaseEntity {
  tokenNumber: string;
  partySize: number;
  guestLabel: string | null;
  contactChannel: string | null;
  status: WaitlistStatus;
  assignedTableId: string | null;
  estimatedWaitMin: number;
  calledAt: string | null;
}

export interface ModifierOption {
  id: string;
  label: string;
  priceDeltaMinor: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  required: boolean;
  maxSelect: number;
  options: ModifierOption[];
}

export interface MenuCategory extends BaseEntity {
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
}

export interface MenuItem extends BaseEntity {
  categoryId: string;
  name: string;
  description: string;
  priceMinor: number;
  station: PrepStation;
  prepTimeMin: number;
  dietaryTags: DietaryTag[];
  modifierGroups: ModifierGroup[];
  isAvailable: boolean;
  imageUrl: string | null;
  sortOrder: number;
}

export interface SelectedModifier {
  groupId: string;
  groupName: string;
  optionId: string;
  label: string;
  priceDeltaMinor: number;
}

export interface OrderItem {
  id: string;
  orderId: string;
  menuItemId: string;
  nameSnapshot: string;
  unitPriceMinor: number;
  quantity: number;
  selectedModifiers: SelectedModifier[];
  station: PrepStation;
  status: OrderItemStatus;
  specialInstructions: string | null;
  startedAt: string | null;
  readyAt: string | null;
}

export interface Order extends BaseEntity {
  orderNumber: string;
  sessionId: string | null;
  tableId: string | null;
  tableCode: string | null;
  type: OrderType;
  status: OrderStatus;
  notes: string | null;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  items: OrderItem[];
  placedAt: string;
  estimatedReadyAt: string;
  readyAt: string | null;
  servedAt: string | null;
}

export interface ServiceRequest extends BaseEntity {
  tableId: string;
  tableCode: string;
  sessionId: string | null;
  type: RequestType;
  priority: RequestPriority;
  note: string | null;
  status: RequestStatus;
  assignedStaffId: string | null;
  assignedStaffName: string | null;
  slaDueAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  escalatedAt: string | null;
}

export interface BillLineItem {
  orderId: string;
  orderNumber: string;
  itemName: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface Bill extends BaseEntity {
  sessionId: string;
  tableId: string;
  tableCode: string;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  tipMinor: number;
  totalMinor: number;
  paidMinor: number;
  status: BillStatus;
  splitMode: SplitMode;
  lineItems: BillLineItem[];
  closedAt: string | null;
}

export interface Payment extends BaseEntity {
  billId: string;
  provider: PaymentProvider;
  providerRef: string;
  amountMinor: number;
  status: PaymentStatus;
  upiIntentUrl: string | null;
  paidAt: string | null;
}

export interface StaffUser extends BaseEntity {
  name: string;
  role: StaffRole;
  assignedStations: PrepStation[];
  active: boolean;
}

export interface AuditLog {
  id: string;
  branchId: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

export interface OccupancySnapshot {
  branchId: string;
  currentHeadcount: number;
  totalCapacity: number;
  utilizationPct: number;
  tablesAvailable: number;
  tablesOccupied: number;
  tablesReserved: number;
  tablesCleaning: number;
  tablesTotal: number;
  waitlistCount: number;
  estimatedWaitMin: number;
  recentEntriesLastHour: number;
  recentExitsLastHour: number;
  updatedAt: string;
}

export interface AnalyticsSummary {
  branchId: string;
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  revenueMinor: number;
  avgOrderValueMinor: number;
  avgPrepTimeMin: number;
  openRequests: number;
  escalatedRequests: number;
  avgRequestResolutionSec: number;
  slaCompliancePct: number;
  totalEntriesToday: number;
  totalExitsToday: number;
  hourlyFootfall: Array<{ hour: string; entries: number; exits: number; orders: number }>;
  topItems: Array<{ menuItemId: string; name: string; quantity: number; revenueMinor: number }>;
  generatedAt: string;
}
