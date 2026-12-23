export interface StaffAlert {
  level: 'info' | 'warning' | 'urgent';
  title: string;
  body: string;
  targetRooms: string[];
  createdAt: string;
}

export interface NotificationAdapter {
  send(alert: Omit<StaffAlert, 'createdAt'>): void;
  recent(limit?: number): StaffAlert[];
}

export function createNotificationAdapter(): NotificationAdapter {
  const history: StaffAlert[] = [];

  return {
    send(alert) {
      const entry: StaffAlert = { ...alert, createdAt: new Date().toISOString() };
      history.unshift(entry);
      if (history.length > 50) history.pop();
    },
    recent(limit = 20) {
      return history.slice(0, limit);
    },
  };
}
