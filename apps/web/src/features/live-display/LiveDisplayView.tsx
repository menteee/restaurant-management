import { useEffect, useState } from 'react';
import { formatMoney } from '@rms/shared';
import { StatusBadge, SurfaceHeader } from '@rms/ui';
import type { SnapshotResponse } from '../../lib/api';

export function LiveDisplayView({ snapshot }: { snapshot: SnapshotResponse }) {
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const preparing = snapshot.orders.filter(
    (o) => o.status === 'PENDING' || o.status === 'ACCEPTED' || o.status === 'PREPARING',
  );
  const ready = snapshot.orders.filter((o) => o.status === 'READY');
  const availableItems = snapshot.menuItems.filter((m) => m.isAvailable);

  return (
    <div className="app-main--dark-inner">
      <SurfaceHeader
        eyebrow="Public Floor Screen"
        title="Live Order Status & Digital Menu"
        subtitle={`${snapshot.branchName} • Auto-updates instantly as orders are prepared and sold-out dishes change.`}
        actions={
          <div className="row" style={{ gap: 12 }}>
            <StatusBadge label={`${snapshot.occupancy.tablesAvailable} Tables Open`} tone="success" />
            <span className="mono" style={{ fontSize: '1.15rem', color: 'var(--dark-ink)' }}>
              {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          </div>
        }
      />

      <div className="display-grid" style={{ marginBottom: 22 }}>
        <div className="rms-card rms-card--dark rms-card--padded">
          <div className="row-between" style={{ marginBottom: 16 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.45rem' }}>Preparing</h2>
            <StatusBadge label={`${preparing.length} ${preparing.length === 1 ? 'order' : 'orders'}`} tone="warning" />
          </div>
          {preparing.length === 0 ? (
            <p className="dark-muted" style={{ margin: 0 }}>All orders are currently plated.</p>
          ) : (
            <div className="order-callout-grid">
              {preparing.map((ord) => (
                <div key={ord.id} className="order-callout">
                  <div className="order-callout__num">{ord.orderNumber}</div>
                  <div className="order-callout__tbl">
                    {ord.tableCode ? `Table ${ord.tableCode}` : 'Takeaway'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rms-card rms-card--dark rms-card--padded" style={{ borderColor: 'rgba(82, 198, 134, 0.45)' }}>
          <div className="row-between" style={{ marginBottom: 16 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.45rem', color: '#82e0ad' }}>
              Ready to Serve / Pickup
            </h2>
            <StatusBadge label={`${ready.length} ready`} tone="success" />
          </div>
          {ready.length === 0 ? (
            <p className="dark-muted" style={{ margin: 0 }}>Fresh dishes coming off the pass shortly.</p>
          ) : (
            <div className="order-callout-grid">
              {ready.map((ord) => (
                <div key={ord.id} className="order-callout order-callout--ready">
                  <div className="order-callout__num" style={{ color: '#82e0ad' }}>{ord.orderNumber}</div>
                  <div className="order-callout__tbl" style={{ color: '#b9ead0' }}>
                    {ord.tableCode ? `Table ${ord.tableCode}` : 'Counter'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {snapshot.waitlist.length > 0 ? (
        <div className="rms-card rms-card--dark rms-card--padded" style={{ marginBottom: 22 }}>
          <div className="row-between" style={{ marginBottom: 12 }}>
            <h3 style={{ fontSize: '1.1rem' }}>Waitlist Tokens</h3>
            <span className="dark-muted" style={{ fontSize: '0.84rem' }}>
              Estimated wait: ~{snapshot.occupancy.estimatedWaitMin || 10} min
            </span>
          </div>
          <div className="row-wrap">
            {snapshot.waitlist.map((w) => (
              <div
                key={w.id}
                style={{
                  padding: '8px 14px',
                  borderRadius: 10,
                  background: w.status === 'CALLED' ? 'rgba(52, 168, 108, 0.22)' : 'var(--dark-surface-2)',
                  border: `1px solid ${w.status === 'CALLED' ? '#52c686' : 'var(--dark-border)'}`,
                }}
              >
                <span className="mono" style={{ fontWeight: 700 }}>{w.tokenNumber}</span>
                <span className="dark-muted" style={{ marginLeft: 8, fontSize: '0.82rem' }}>
                  Party of {w.partySize} • {w.status === 'CALLED' ? 'Now Seating' : 'Waiting'}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="rms-card rms-card--dark rms-card--padded">
        <div className="row-between" style={{ marginBottom: 16 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.4rem' }}>Today&apos;s Live Menu</h2>
          <span className="dark-muted" style={{ fontSize: '0.82rem' }}>
            {availableItems.length} available dishes • Scan any table QR to order
          </span>
        </div>
        <div className="grid-3">
          {snapshot.categories.map((cat) => {
            const catItems = availableItems.filter((m) => m.categoryId === cat.id);
            if (catItems.length === 0) return null;
            return (
              <div key={cat.id} className="stack-sm">
                <div className="mono" style={{ color: '#e48763', fontSize: '0.74rem', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  {cat.name}
                </div>
                {catItems.map((item) => (
                  <div
                    key={item.id}
                    className="row-between"
                    style={{ paddingBottom: 8, borderBottom: '1px solid var(--dark-border)', fontSize: '0.9rem' }}
                  >
                    <span>{item.name}</span>
                    <span className="mono" style={{ color: 'var(--dark-muted)' }}>
                      {formatMoney(item.priceMinor, snapshot.currency)}
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
