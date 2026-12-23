import { useState } from 'react';
import { Bell, CheckCircle2, Plus, RefreshCw, ShieldCheck, Sparkles, Utensils } from 'lucide-react';
import { REQUEST_META, formatMoney } from '@rms/shared';
import type { PrepStation, StaffUser, TableState } from '@rms/shared';
import { Button, Card, EmptyState, SlaTimer, StatusBadge, SurfaceHeader } from '@rms/ui';
import { api } from '../../lib/api';
import type { SnapshotResponse } from '../../lib/api';

type OpsTab = 'alerts' | 'floor' | 'menu' | 'analytics';

export function OpsDashboardView({
  snapshot,
  onNotify,
  onRefresh,
}: {
  snapshot: SnapshotResponse;
  onNotify: (msg: string, tone?: 'default' | 'success' | 'danger') => void;
  onRefresh: () => void;
}) {
  const [tab, setTab] = useState<OpsTab>('alerts');
  const [staff, setStaff] = useState<StaffUser | null>(null);
  const [pin, setPin] = useState('');

  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('290');
  const [newStation, setNewStation] = useState<PrepStation>('HOT');
  const [newCategoryId, setNewCategoryId] = useState(snapshot.categories[0]?.id ?? 'cat_small');

  const openRequests = snapshot.requests.filter(
    (r) => r.status !== 'RESOLVED' && r.status !== 'CANCELLED',
  );
  const readyOrders = snapshot.orders.filter((o) => o.status === 'READY');

  async function handlePinLogin() {
    try {
      const res = await api.staffLogin(pin);
      setStaff(res.staff);
      setPin('');
      onNotify(`Signed in as ${res.staff.name} (${res.staff.role})`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid PIN', 'danger');
    }
  }

  async function handleClaim(id: string) {
    try {
      await api.claimRequest(id, staff?.name ?? 'Runner');
      onNotify('Request claimed', 'default');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to claim', 'danger');
    }
  }

  async function handleResolve(id: string) {
    try {
      await api.resolveRequest(id);
      onNotify('Request resolved', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to resolve', 'danger');
    }
  }

  async function handleTableState(tableId: string, state: TableState) {
    try {
      await api.updateTableState(tableId, state);
      onNotify(`Table updated → ${state.replace(/_/g, ' ')}`, 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Transition blocked', 'danger');
    }
  }

  async function handleRotateQr(tableId: string, code: string) {
    try {
      const res = await api.rotateTableQr(tableId);
      onNotify(`Rotated QR token for ${code} (v${res.table.qrSecretVersion})`, 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not rotate QR', 'danger');
    }
  }

  async function handleAddDish(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      await api.createMenuItem({
        categoryId: newCategoryId,
        name: newName.trim(),
        description: 'House special added from manager ops console.',
        priceMinor: Math.max(100, Math.round(Number(newPrice) * 100)),
        station: newStation,
        prepTimeMin: 12,
        dietaryTags: ['VEG'],
      });
      setNewName('');
      onNotify('Dish added to live menu', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add dish', 'danger');
    }
  }

  const maxBar = Math.max(1, ...snapshot.analytics.hourlyFootfall.map((b) => Math.max(b.entries, b.orders)));

  return (
    <div>
      <SurfaceHeader
        eyebrow="Minimal-Staff Command Center"
        title="Operations & Manager Console"
        subtitle="One runner + one manager handle exceptions, cleaning turn-overs, and ready tray drops while automation handles the rest."
        actions={
          staff ? (
            <div className="row" style={{ background: 'var(--bg-elevated)', padding: '6px 12px', borderRadius: 10, border: '1px solid var(--border)' }}>
              <ShieldCheck size={16} color="var(--success)" />
              <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>{staff.name}</span>
              <StatusBadge label={staff.role} tone="info" />
              <Button size="sm" variant="ghost" onClick={() => setStaff(null)}>Sign out</Button>
            </div>
          ) : (
            <div className="row">
              <input
                className="input"
                style={{ width: 150 }}
                type="password"
                placeholder="PIN (1111 / 9999)"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
              <Button size="sm" variant="secondary" onClick={handlePinLogin}>
                Switch Staff
              </Button>
            </div>
          )
        }
      />

      <div className="ops-subtabs">
        <button type="button" className={`ops-subtab ${tab === 'alerts' ? 'is-active' : ''}`} onClick={() => setTab('alerts')}>
          Alerts &amp; Pickup ({openRequests.length + readyOrders.length})
        </button>
        <button type="button" className={`ops-subtab ${tab === 'floor' ? 'is-active' : ''}`} onClick={() => setTab('floor')}>
          Floor Map ({snapshot.tables.length})
        </button>
        <button type="button" className={`ops-subtab ${tab === 'menu' ? 'is-active' : ''}`} onClick={() => setTab('menu')}>
          Menu &amp; 86 Control
        </button>
        <button type="button" className={`ops-subtab ${tab === 'analytics' ? 'is-active' : ''}`} onClick={() => setTab('analytics')}>
          Analytics &amp; SLA
        </button>
      </div>

      {tab === 'alerts' ? (
        <div className="grid-2">
          <Card>
            <div className="row-between" style={{ marginBottom: 14 }}>
              <div className="row">
                <Bell size={18} color="var(--accent)" />
                <h2 style={{ fontSize: '1.1rem' }}>Guest Service Requests</h2>
              </div>
              <StatusBadge label={`${openRequests.length} open`} tone={openRequests.length ? 'warning' : 'success'} />
            </div>

            {openRequests.length === 0 ? (
              <EmptyState title="Zero pending requests" description="Guests can tap Raise Request anytime from their table QR menu." />
            ) : (
              <div className="stack-sm">
                {openRequests.map((req) => (
                  <div
                    key={req.id}
                    style={{
                      padding: 14,
                      borderRadius: 'var(--radius-sm)',
                      border: `1px solid ${req.status === 'ESCALATED' || req.priority === 'URGENT' ? 'rgba(166,43,43,0.4)' : 'var(--border)'}`,
                      background: req.status === 'ESCALATED' ? 'var(--danger-soft)' : 'var(--bg)',
                    }}
                  >
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <strong className="mono">Table {req.tableCode}</strong>
                        <span>{REQUEST_META[req.type].label}</span>
                      </div>
                      <SlaTimer dueAt={req.slaDueAt} />
                    </div>
                    {req.note ? (
                      <div className="muted" style={{ fontSize: '0.82rem', marginBottom: 8 }}>
                        “{req.note}”
                      </div>
                    ) : null}
                    <div className="row-between" style={{ flexWrap: 'wrap' }}>
                      <div className="row" style={{ gap: 6 }}>
                        <StatusBadge
                          label={req.priority}
                          tone={req.priority === 'URGENT' ? 'danger' : req.priority === 'HIGH' ? 'warning' : 'neutral'}
                        />
                        <StatusBadge label={req.status} tone={req.status === 'ESCALATED' ? 'danger' : req.status === 'ACKNOWLEDGED' ? 'info' : 'warning'} />
                        {req.assignedStaffName ? (
                          <span className="muted" style={{ fontSize: '0.78rem' }}>{req.assignedStaffName}</span>
                        ) : null}
                      </div>
                      <div className="row">
                        {req.status === 'OPEN' || req.status === 'ESCALATED' ? (
                          <Button size="sm" variant="secondary" onClick={() => handleClaim(req.id)}>
                            Claim
                          </Button>
                        ) : null}
                        <Button id={`resolve-req-${req.id}`} size="sm" variant="success" onClick={() => handleResolve(req.id)}>
                          <CheckCircle2 size={14} />
                          Resolve
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="stack-md">
            <Card>
              <div className="row-between" style={{ marginBottom: 14 }}>
                <div className="row">
                  <Utensils size={18} color="var(--success)" />
                  <h2 style={{ fontSize: '1.1rem' }}>Ready for Runner Drop</h2>
                </div>
                <StatusBadge label={`${readyOrders.length} waiting`} tone={readyOrders.length ? 'success' : 'neutral'} />
              </div>

              {readyOrders.length === 0 ? (
                <p className="muted" style={{ fontSize: '0.88rem', margin: 0 }}>
                  No finished tickets waiting at the pass right now.
                </p>
              ) : (
                <div className="stack-sm">
                  {readyOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="row-between"
                      style={{
                        padding: 12,
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--success-soft)',
                        border: '1px solid rgba(36, 106, 73, 0.25)',
                      }}
                    >
                      <div>
                        <strong className="mono">{ord.orderNumber}</strong>
                        <span style={{ marginLeft: 8, fontWeight: 600 }}>
                          → {ord.tableCode ? `Table ${ord.tableCode}` : 'Takeaway'}
                        </span>
                        <div className="muted" style={{ fontSize: '0.78rem' }}>
                          {ord.items.map((i) => `${i.quantity}× ${i.nameSnapshot}`).join(', ')}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="success"
                        onClick={async () => {
                          await api.bumpOrder(ord.id, 'SERVED');
                          onNotify(`${ord.orderNumber} delivered`, 'success');
                          onRefresh();
                        }}
                      >
                        Mark Served
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <h3 style={{ fontSize: '1rem', marginBottom: 10 }}>Waitlist Actions</h3>
              {snapshot.waitlist.length === 0 ? (
                <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>Waitlist is empty.</p>
              ) : (
                <div className="stack-sm">
                  {snapshot.waitlist.map((w) => (
                    <div key={w.id} className="row-between" style={{ padding: 10, background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
                      <div>
                        <strong className="mono">{w.tokenNumber}</strong>
                        <span style={{ marginLeft: 8, fontSize: '0.86rem' }}>
                          {w.guestLabel ? `${w.guestLabel} • ` : ''}Party of {w.partySize}
                        </span>
                      </div>
                      <div className="row">
                        {w.status === 'WAITING' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              try {
                                const res = await api.callWaitlist(w.id);
                                onNotify(`Called ${w.tokenNumber} → Table ${res.table.code}`, 'success');
                                onRefresh();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'No table open', 'danger');
                              }
                            }}
                          >
                            Call Next
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="success"
                            onClick={async () => {
                              await api.updateWaitlist(w.id, 'SEATED');
                              onNotify(`${w.tokenNumber} seated`, 'success');
                              onRefresh();
                            }}
                          >
                            Seat
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      ) : null}

      {tab === 'floor' ? (
        <div className="stack-md">
          {snapshot.zones.map((zone) => {
            const zoneTables = snapshot.tables.filter((t) => t.zoneId === zone.id);
            return (
              <Card key={zone.id}>
                <h2 style={{ fontSize: '1.1rem', marginBottom: 14 }}>{zone.name}</h2>
                <div className="floor-grid">
                  {zoneTables.map((t) => (
                    <div key={t.id} className={`table-tile table-tile--${t.state.toLowerCase()}`}>
                      <div className="row-between">
                        <strong className="mono" style={{ fontSize: '1.1rem' }}>{t.code}</strong>
                        <StatusBadge
                          label={t.state.replace(/_/g, ' ')}
                          tone={
                            t.state === 'AVAILABLE'
                              ? 'success'
                              : t.state === 'CLEANING'
                                ? 'danger'
                                : t.state === 'BILL_REQUESTED'
                                  ? 'warning'
                                  : 'info'
                          }
                        />
                      </div>
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {t.capacity} seats • Sensor {Math.round(t.occupancyConfidence * 100)}% • QR v{t.qrSecretVersion}
                      </div>
                      <div className="row-wrap">
                        {t.state === 'CLEANING' ? (
                          <Button size="sm" variant="success" onClick={() => handleTableState(t.id, 'AVAILABLE')}>
                            <Sparkles size={13} />
                            Mark Clean
                          </Button>
                        ) : null}
                        {t.state === 'AVAILABLE' ? (
                          <Button size="sm" variant="secondary" onClick={() => handleTableState(t.id, 'OCCUPIED')}>
                            Seat Now
                          </Button>
                        ) : null}
                        {t.state === 'OCCUPIED' || t.state === 'BILL_REQUESTED' ? (
                          <Button size="sm" variant="danger" onClick={() => handleTableState(t.id, 'CLEANING')}>
                            Clear Table
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" title="Rotate QR Token" onClick={() => handleRotateQr(t.id, t.code)}>
                          <RefreshCw size={13} />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}

      {tab === 'menu' ? (
        <div className="grid-2">
          <Card>
            <h2 style={{ fontSize: '1.1rem', marginBottom: 14 }}>Live Item Availability (86 Control)</h2>
            <div className="stack-sm">
              {snapshot.menuItems.map((item) => (
                <div key={item.id} className="row-between" style={{ padding: '10px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{item.name}</div>
                    <div className="mono muted" style={{ fontSize: '0.75rem' }}>
                      {item.station} • {formatMoney(item.priceMinor, snapshot.currency)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant={item.isAvailable ? 'danger' : 'success'}
                    onClick={async () => {
                      await api.toggleMenuAvailability(item.id, !item.isAvailable);
                      onNotify(`${item.name} marked ${!item.isAvailable ? 'Available' : 'Sold Out (86)'}`, 'default');
                      onRefresh();
                    }}
                  >
                    {item.isAvailable ? 'Mark Sold Out' : 'Restore'}
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 style={{ fontSize: '1.1rem', marginBottom: 14 }}>Add New Dish</h2>
            <form className="stack-md" onSubmit={handleAddDish}>
              <div className="field">
                <label htmlFor="dish-name">Dish Name</label>
                <input id="dish-name" className="input" placeholder="e.g., Smoked Masala Kulcha" value={newName} onChange={(e) => setNewName(e.target.value)} required />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="dish-price">Price ({snapshot.currency})</label>
                  <input id="dish-price" className="input" type="number" min="10" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} required />
                </div>
                <div className="field">
                  <label htmlFor="dish-station">Prep Station</label>
                  <select id="dish-station" className="select" value={newStation} onChange={(e) => setNewStation(e.target.value as PrepStation)}>
                    <option value="HOT">Hot Kitchen</option>
                    <option value="GRILL">Grill &amp; Tandoor</option>
                    <option value="COLD">Cold / Garde</option>
                    <option value="BAR">Beverage Bar</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="dish-cat">Category</label>
                <select id="dish-cat" className="select" value={newCategoryId} onChange={(e) => setNewCategoryId(e.target.value)}>
                  {snapshot.categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <Button type="submit">
                <Plus size={16} />
                Publish to Live Menu
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      {tab === 'analytics' ? (
        <div className="stack-md">
          <div className="grid-4">
            <Card padded={false} className="kpi-card">
              <div className="kpi-label">Gross Revenue</div>
              <div className="kpi-value">{formatMoney(snapshot.analytics.revenueMinor, snapshot.currency)}</div>
              <div className="kpi-meta">{snapshot.analytics.totalOrders} total orders</div>
            </Card>
            <Card padded={false} className="kpi-card">
              <div className="kpi-label">Avg Order Value</div>
              <div className="kpi-value">{formatMoney(snapshot.analytics.avgOrderValueMinor, snapshot.currency)}</div>
              <div className="kpi-meta">{snapshot.analytics.activeOrders} active now</div>
            </Card>
            <Card padded={false} className="kpi-card">
              <div className="kpi-label">Avg Prep Time</div>
              <div className="kpi-value">{snapshot.analytics.avgPrepTimeMin || '—'} min</div>
              <div className="kpi-meta">Order placed → ready</div>
            </Card>
            <Card padded={false} className="kpi-card">
              <div className="kpi-label">Request SLA</div>
              <div className="kpi-value">{snapshot.analytics.slaCompliancePct}%</div>
              <div className="kpi-meta">{snapshot.analytics.escalatedRequests} escalated</div>
            </Card>
          </div>

          <div className="grid-2">
            <Card>
              <h3 style={{ fontSize: '1.05rem', marginBottom: 6 }}>Hourly Entry Footfall</h3>
              <p className="muted" style={{ fontSize: '0.82rem', margin: 0 }}>
                Total entries: {snapshot.analytics.totalEntriesToday} • Exits: {snapshot.analytics.totalExitsToday}
              </p>
              <div className="bar-chart">
                {snapshot.analytics.hourlyFootfall.map((b) => (
                  <div key={b.hour} className="bar-col">
                    <span className="mono muted" style={{ fontSize: '0.7rem' }}>{b.entries}</span>
                    <div className="bar-fill" style={{ height: `${Math.max(4, Math.round((b.entries / maxBar) * 100))}%` }} />
                    <span className="mono muted" style={{ fontSize: '0.68rem' }}>{b.hour.slice(0, 2)}h</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <h3 style={{ fontSize: '1.05rem', marginBottom: 12 }}>Top Ordered Dishes</h3>
              <div className="stack-sm">
                {snapshot.analytics.topItems.map((item) => (
                  <div key={item.menuItemId} className="row-between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                    <div>
                      <strong>{item.name}</strong>
                      <div className="muted" style={{ fontSize: '0.78rem' }}>{item.quantity} ordered</div>
                    </div>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {formatMoney(item.revenueMinor, snapshot.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}
