import type {
  AuditLog,
  Bill,
  Branch,
  EntryEvent,
  MenuCategory,
  MenuItem,
  Order,
  Payment,
  ServiceRequest,
  StaffUser,
  Table,
  TableSession,
  WaitlistEntry,
  Zone,
} from '@rms/shared';

export interface StaffCredentialRecord extends StaffUser {
  pinHash: string;
}

export interface DataStore {
  branch: Branch;
  zones: Map<string, Zone>;
  tables: Map<string, Table>;
  sessions: Map<string, TableSession>;
  entryEvents: EntryEvent[];
  processedEventIds: Set<string>;
  waitlist: Map<string, WaitlistEntry>;
  categories: Map<string, MenuCategory>;
  menuItems: Map<string, MenuItem>;
  orders: Map<string, Order>;
  requests: Map<string, ServiceRequest>;
  bills: Map<string, Bill>;
  payments: Map<string, Payment>;
  staff: Map<string, StaffCredentialRecord>;
  auditLogs: AuditLog[];
  nextOrderSeq: number;
  nextWaitlistSeq: number;
}
