import type {
  PrepStation,
  RequestPriority,
  RequestType,
  TableState,
  DietaryTag,
} from '../types/index.js';

export const PREP_STATIONS: readonly PrepStation[] = ['HOT', 'COLD', 'GRILL', 'BAR', 'PASS'];

export const TABLE_STATES: readonly TableState[] = [
  'AVAILABLE',
  'RESERVED',
  'OCCUPIED',
  'BILL_REQUESTED',
  'CLEANING',
  'OUT_OF_SERVICE',
];

export const REQUEST_TYPES: readonly RequestType[] = [
  'WATER',
  'CUTLERY',
  'NAPKINS',
  'CLEAN_TABLE',
  'BILL',
  'ALLERGY_HELP',
  'STAFF_ASSIST',
];

export const DIETARY_TAGS: readonly DietaryTag[] = [
  'VEG',
  'VEGAN',
  'GLUTEN_FREE',
  'SPICY',
  'CONTAINS_NUTS',
];

export const DEFAULT_CURRENCY = 'INR';
export const DEFAULT_TAX_RATE_BPS = 500; // 5.00% GST

export const DEFAULT_SLA_MINUTES: Record<RequestType, number> = {
  WATER: 4,
  CUTLERY: 4,
  NAPKINS: 5,
  CLEAN_TABLE: 5,
  BILL: 3,
  ALLERGY_HELP: 1.5,
  STAFF_ASSIST: 3,
};

export const REQUEST_PRIORITY_MAP: Record<RequestType, RequestPriority> = {
  WATER: 'NORMAL',
  CUTLERY: 'NORMAL',
  NAPKINS: 'LOW',
  CLEAN_TABLE: 'NORMAL',
  BILL: 'HIGH',
  ALLERGY_HELP: 'URGENT',
  STAFF_ASSIST: 'HIGH',
};

export const REQUEST_META: Record<
  RequestType,
  { label: string; shortLabel: string; description: string; priority: RequestPriority }
> = {
  WATER: {
    label: 'Refill Water',
    shortLabel: 'Water',
    description: 'Chilled or regular drinking water carafe',
    priority: 'NORMAL',
  },
  CUTLERY: {
    label: 'Extra Cutlery',
    shortLabel: 'Cutlery',
    description: 'Forks, spoons, knives, or chopsticks',
    priority: 'NORMAL',
  },
  NAPKINS: {
    label: 'Napkins & Tissue',
    shortLabel: 'Napkins',
    description: 'Fresh napkins and wet wipes',
    priority: 'LOW',
  },
  CLEAN_TABLE: {
    label: 'Clear & Wipe Table',
    shortLabel: 'Clean',
    description: 'Clear finished plates or wipe spills',
    priority: 'NORMAL',
  },
  BILL: {
    label: 'Request Bill / Assist Pay',
    shortLabel: 'Bill',
    description: 'Bring printed receipt or help settle payment',
    priority: 'HIGH',
  },
  ALLERGY_HELP: {
    label: 'Allergy / Urgent Help',
    shortLabel: 'Allergy Alert',
    description: 'Immediate allergen or safety check with staff',
    priority: 'URGENT',
  },
  STAFF_ASSIST: {
    label: 'Call Team Member',
    shortLabel: 'Help',
    description: 'General assistance at your table',
    priority: 'HIGH',
  },
};

export const STATION_LABELS: Record<PrepStation, string> = {
  HOT: 'Hot Kitchen',
  COLD: 'Cold / Garde',
  GRILL: 'Grill & Tandoor',
  BAR: 'Beverage Bar',
  PASS: 'Pass & Finish',
};

export function computeTaxMinor(subtotalMinor: number, taxRateBps = DEFAULT_TAX_RATE_BPS): number {
  return Math.round((subtotalMinor * taxRateBps) / 10000);
}

export function formatMoney(
  amountMinor: number,
  currency = DEFAULT_CURRENCY,
  locale = currency === 'INR' ? 'en-IN' : 'en-US',
): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: amountMinor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100);
}
