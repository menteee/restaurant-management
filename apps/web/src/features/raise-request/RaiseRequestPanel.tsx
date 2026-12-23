import { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Droplets,
  Receipt,
  Sparkles,
  Utensils,
  Wind,
} from 'lucide-react';
import { REQUEST_META, REQUEST_TYPES } from '@rms/shared';
import type { RequestType, ServiceRequest } from '@rms/shared';
import { Card, SlaTimer, StatusBadge } from '@rms/ui';
import { api } from '../../lib/api';

const REQUEST_ICONS: Record<RequestType, typeof Bell> = {
  WATER: Droplets,
  CUTLERY: Utensils,
  NAPKINS: Wind,
  CLEAN_TABLE: Sparkles,
  BILL: Receipt,
  ALLERGY_HELP: AlertTriangle,
  STAFF_ASSIST: Bell,
};

export function RaiseRequestPanel({
  tableId,
  tableCode,
  activeRequests,
  onNotify,
  onRefresh,
}: {
  tableId: string;
  tableCode: string;
  activeRequests: ServiceRequest[];
  onNotify: (msg: string, tone?: 'default' | 'success' | 'danger') => void;
  onRefresh: () => void;
}) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState<RequestType | null>(null);

  async function handleRaise(type: RequestType) {
    setSubmitting(type);
    try {
      const res = await api.raiseRequest({
        tableId,
        type,
        note: note.trim() || undefined,
      });
      setNote('');
      if (res.deduplicated) {
        onNotify(`${REQUEST_META[type].shortLabel} is already queued for ${tableCode}`, 'default');
      } else {
        onNotify(`Request sent: ${REQUEST_META[type].label}`, 'success');
      }
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send request', 'danger');
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <Card>
      <div className="row-between" style={{ marginBottom: 10 }}>
        <div>
          <h3 style={{ fontSize: '1rem' }}>Raise Request</h3>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.8rem' }}>
            One-tap alert routed to runners for Table {tableCode}
          </p>
        </div>
        <Bell size={18} color="var(--accent)" />
      </div>

      <input
        id="request-note-input"
        className="input"
        style={{ marginBottom: 10 }}
        placeholder="Optional note (e.g., warm water, peanut allergy)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      <div className="request-grid">
        {REQUEST_TYPES.map((type) => {
          const Icon = REQUEST_ICONS[type];
          const meta = REQUEST_META[type];
          const isUrgent = meta.priority === 'URGENT';
          return (
            <button
              key={type}
              id={`raise-req-${type.toLowerCase()}`}
              type="button"
              className={`request-btn ${isUrgent ? 'request-btn--urgent' : ''}`}
              disabled={submitting === type}
              onClick={() => handleRaise(type)}
            >
              <Icon size={15} />
              <span>{meta.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {activeRequests.length > 0 ? (
        <div className="stack-sm" style={{ marginTop: 14 }}>
          <hr className="divider" />
          <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 600 }}>
            Active Table Alerts
          </div>
          {activeRequests.map((req) => (
            <div key={req.id} className="row-between" style={{ fontSize: '0.82rem' }}>
              <div>
                <strong>{REQUEST_META[req.type].shortLabel}</strong>
                {req.assignedStaffName ? (
                  <span className="muted"> • {req.assignedStaffName}</span>
                ) : null}
              </div>
              <div className="row">
                <StatusBadge
                  label={req.status}
                  tone={
                    req.status === 'ESCALATED'
                      ? 'danger'
                      : req.status === 'ACKNOWLEDGED'
                        ? 'info'
                        : 'warning'
                  }
                />
                <SlaTimer dueAt={req.slaDueAt} />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}
