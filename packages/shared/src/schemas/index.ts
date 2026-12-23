import { z } from 'zod';

export const PrepStationSchema = z.enum(['HOT', 'COLD', 'GRILL', 'BAR', 'PASS']);
export const DietaryTagSchema = z.enum(['VEG', 'VEGAN', 'GLUTEN_FREE', 'SPICY', 'CONTAINS_NUTS']);
export const TableStateSchema = z.enum([
  'AVAILABLE',
  'RESERVED',
  'OCCUPIED',
  'BILL_REQUESTED',
  'CLEANING',
  'OUT_OF_SERVICE',
]);
export const OrderItemStatusSchema = z.enum(['QUEUED', 'PREPARING', 'READY', 'SERVED', 'CANCELLED']);
export const OrderStatusSchema = z.enum([
  'PENDING',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'SERVED',
  'COMPLETED',
  'CANCELLED',
]);
export const RequestTypeSchema = z.enum([
  'WATER',
  'CUTLERY',
  'NAPKINS',
  'CLEAN_TABLE',
  'BILL',
  'ALLERGY_HELP',
  'STAFF_ASSIST',
]);
export const WaitlistStatusSchema = z.enum(['WAITING', 'CALLED', 'SEATED', 'EXPIRED', 'CANCELLED']);
export const PaymentProviderSchema = z.enum(['MOCK', 'UPI_QR', 'CARD_GATEWAY', 'CASH']);

export const EntryEventInputSchema = z.object({
  deviceId: z.string().min(1).max(80).default('kiosk_main'),
  direction: z.enum(['IN', 'OUT']),
  partySize: z.number().int().min(1).max(20),
  zoneId: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).default(1),
  source: z.enum(['CAMERA_AI', 'IOT_SENSOR', 'KIOSK', 'MANUAL']).default('KIOSK'),
  detectedAt: z.string().datetime().optional(),
});

export const CreateWaitlistSchema = z.object({
  partySize: z.number().int().min(1).max(20),
  guestLabel: z.string().min(1).max(60).optional(),
  contactChannel: z.string().min(5).max(80).optional(),
});

export const UpdateWaitlistSchema = z.object({
  status: WaitlistStatusSchema,
  assignedTableId: z.string().nullable().optional(),
});

export const QrSessionExchangeSchema = z.object({
  qrToken: z.string().min(3).max(512).optional(),
  tableCode: z.string().min(1).max(20).optional(),
  partySize: z.number().int().min(1).max(20).default(2),
});

export const UpdateTableStateSchema = z.object({
  state: TableStateSchema,
});

export const SelectedModifierInputSchema = z.object({
  groupId: z.string().min(1),
  optionId: z.string().min(1),
});

export const CreateOrderSchema = z.object({
  type: z.enum(['DINE_IN', 'TAKEAWAY']).default('DINE_IN'),
  tableId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1),
        quantity: z.number().int().min(1).max(30),
        selectedModifiers: z.array(SelectedModifierInputSchema).default([]),
        specialInstructions: z.string().max(240).nullable().optional(),
      }),
    )
    .min(1),
});

export const UpdateOrderItemStatusSchema = z.object({
  status: OrderItemStatusSchema,
});

export const CancelOrderSchema = z.object({
  reason: z.string().min(1).max(240).optional(),
});

export const CreateMenuItemSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(400).default(''),
  priceMinor: z.number().int().min(100),
  station: PrepStationSchema,
  prepTimeMin: z.number().int().min(1).max(120).default(12),
  dietaryTags: z.array(DietaryTagSchema).default([]),
  isAvailable: z.boolean().default(true),
  imageUrl: z.string().url().nullable().optional(),
});

export const UpdateMenuItemSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(400).optional(),
  priceMinor: z.number().int().min(100).optional(),
  station: PrepStationSchema.optional(),
  prepTimeMin: z.number().int().min(1).max(120).optional(),
  isAvailable: z.boolean().optional(),
  dietaryTags: z.array(DietaryTagSchema).optional(),
});

export const CreateServiceRequestSchema = z.object({
  tableId: z.string().min(1).optional(),
  sessionId: z.string().nullable().optional(),
  type: RequestTypeSchema,
  note: z.string().max(240).nullable().optional(),
});

export const PayBillSchema = z.object({
  provider: PaymentProviderSchema.default('MOCK'),
  tipMinor: z.number().int().min(0).default(0),
  amountMinor: z.number().int().min(1).optional(),
  splitMode: z.enum(['NONE', 'EQUAL', 'BY_ITEM']).default('NONE'),
});

export const StaffLoginSchema = z.object({
  pin: z.string().min(4).max(12),
});

export type EntryEventInput = z.infer<typeof EntryEventInputSchema>;
export type CreateOrderInput = z.infer<typeof CreateOrderSchema>;
export type CreateServiceRequestInput = z.infer<typeof CreateServiceRequestSchema>;
export type CreateMenuItemInput = z.infer<typeof CreateMenuItemSchema>;
export type UpdateMenuItemInput = z.infer<typeof UpdateMenuItemSchema>;
export type PayBillInput = z.infer<typeof PayBillSchema>;
