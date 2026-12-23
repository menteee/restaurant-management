import { useEffect, useState } from 'react';
import { Check, ChefHat, Clock, Flame } from 'lucide-react';
import { PREP_STATIONS, STATION_LABELS } from '@rms/shared';
import type { OrderItem, PrepStation } from '@rms/shared';
import { Button, EmptyState, StatusBadge, SurfaceHeader } from '@rms/ui';
import { api } from '../../lib/api';
import type { SnapshotResponse } from '../../lib/api';

function elapsedLabel(iso: string, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function KdsView({
  snapshot,
  onNotify,
  onRefresh,
}: {
  snapshot: SnapshotResponse;
  onNotify: (msg: string, tone?: 'default' | 'success' | 'danger') => void;
  onRefresh: () => void;
}) {
  const [station, setStation] = useState<'ALL' | PrepStation>('ALL');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const activeOrders = snapshot.orders.filter((o) => {
    if (!['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status)) return false;
    if (station === 'ALL') return true;
    return o.items.some((i) => i.station === station && i.status !== 'CANCELLED');
  });

  async function advanceItem(orderId: string, item: OrderItem) {
    const next =
      item.status === 'QUEUED'
        ? 'PREPARING'
        : item.status === 'PREPARING'
          ? 'READY'
          : item.status === 'READY'
            ? 'SERVED'
            : null;
    if (!next) return;
    try {
      await api.updateOrderItemStatus(orderId, item.id, next);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  }

  async function bumpOrder(orderId: string, orderNumber: string, target: 'PREPARING' | 'READY' | 'SERVED') {
    try {
      await api.bumpOrder(orderId, target);
      onNotify(`${orderNumber} marked ${target}`, target === 'READY' ? 'success' : 'default');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bump failed', 'danger');
    }
  }

  return (
    <div className="app-main--dark-inner">
      <SurfaceHeader
        eyebrow="Kitchen Display System"
        title={station === 'ALL' ? 'All Prep Stations' : STATION_LABELS[station]}
        subtitle="Tap individual dishes to step status (Queued → Preparing → Ready → Served), or bump the entire ticket."
        actions={
          <div className="row-wrap">
            <button
              type="button"
              className={`nav-tab ${station === 'ALL' ? 'is-active' : ''}`}
              style={{ border: '1px solid var(--dark-border)' }}
              onClick={() => setStation('ALL')}
            >
              <ChefHat size={14} />
              All ({snapshot.orders.filter((o) => ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status)).length})
            </button>
            {PREP_STATIONS.filter((s) => s !== 'PASS').map((st) => (
              <button
                key={st}
                type="button"
                className={`nav-tab ${station === st ? 'is-active' : ''}`}
                style={{ border: '1px solid var(--dark-border)' }}
                onClick={() => setStation(st)}
              >
                {st}
              </button>
            ))}
          </div>
        }
      />

      {activeOrders.length === 0 ? (
        <div className="rms-card rms-card--dark rms-card--padded">
          <EmptyState
            title="Kitchen queue is clear"
            description="New self-service orders will appear here in real time the instant guests submit them."
          />
        </div>
      ) : (
        <div className="kds-grid">
          {activeOrders.map((order) => {
            const visibleItems =
              station === 'ALL'
                ? order.items
                : order.items.filter((i) => i.station === station);
            const isLate = nowMs - Date.parse(order.placedAt) > 12 * 60_000;
            const isReady = order.status === 'READY';

            return (
              <div
                key={order.id}
                className={`kds-ticket ${isReady ? 'kds-ticket--ready' : ''}`}
              >
                <div className="row-between">
                  <div>
                    <div className="row" style={{ gap: 8 }}>
                      <span className="mono" style={{ fontSize: '1.35rem', fontWeight: 700 }}>
                        {order.orderNumber}
                      </span>
                      <StatusBadge
                        label={order.tableCode ? `Table ${order.tableCode}` : 'Takeaway'}
                        tone={isReady ? 'success' : 'neutral'}
                      />
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <Clock size={14} color={isLate && !isReady ? '#f8a2a2' : '#b8aa99'} />
                    <span
                      className="mono"
                      style={{
                        fontSize: '0.84rem',
                        color: isLate && !isReady ? '#f8a2a2' : '#b8aa99',
                        fontWeight: 600,
                      }}
                    >
                      {elapsedLabel(order.placedAt, nowMs)}
                    </span>
                  </div>
                </div>

                {order.notes ? (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'rgba(217, 146, 30, 0.14)',
                      color: '#f3c66f',
                      fontSize: '0.8rem',
                    }}
                  >
                    Note: {order.notes}
                  </div>
                ) : null}

                <div className="stack-sm">
                  {visibleItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`kds-item-row ${
                        item.status === 'READY' || item.status === 'SERVED'
                          ? 'is-ready'
                          : item.status === 'PREPARING'
                            ? 'is-preparing'
                            : ''
                      }`}
                      onClick={() => advanceItem(order.id, item)}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                          {item.quantity}× {item.nameSnapshot}
                        </div>
                        <div className="mono" style={{ fontSize: '0.7rem', color: 'var(--dark-muted)' }}>
                          {item.station}
                          {item.selectedModifiers.length > 0
                            ? ` • ${item.selectedModifiers.map((m) => m.label).join(', ')}`
                            : ''}
                          {item.specialInstructions ? ` • ${item.specialInstructions}` : ''}
                        </div>
                      </div>
                      <StatusBadge
                        label={item.status}
                        tone={
                          item.status === 'READY' || item.status === 'SERVED'
                            ? 'success'
                            : item.status === 'PREPARING'
                              ? 'warning'
                              : 'neutral'
                        }
                      />
                    </button>
                  ))}
                </div>

                <div className="row" style={{ marginTop: 'auto', paddingTop: 4 }}>
                  {order.status === 'ACCEPTED' || order.status === 'PENDING' ? (
                    <Button
                      fullWidth
                      variant="secondary"
                      onClick={() => bumpOrder(order.id, order.orderNumber, 'PREPARING')}
                    >
                      <Flame size={15} />
                      Start Ticket
                    </Button>
                  ) : null}
                  {order.status !== 'READY' && order.status !== 'SERVED' ? (
                    <Button
                      id={`kds-ready-${order.id}`}
                      fullWidth
                      variant="success"
                      onClick={() => bumpOrder(order.id, order.orderNumber, 'READY')}
                    >
                      <Check size={15} />
                      Mark All Ready
                    </Button>
                  ) : (
                    <Button
                      id={`kds-serve-${order.id}`}
                      fullWidth
                      variant="primary"
                      onClick={() => bumpOrder(order.id, order.orderNumber, 'SERVED')}
                    >
                      Bump Served
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
