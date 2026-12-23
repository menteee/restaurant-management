import { useCallback, useEffect, useState } from 'react';
import {
  ChefHat,
  ClipboardList,
  DoorOpen,
  Monitor,
  UtensilsCrossed,
} from 'lucide-react';
import { LiveIndicator } from '@rms/ui';
import { api } from '../lib/api';
import type { SnapshotResponse } from '../lib/api';
import { useRealtime } from '../lib/useRealtime';
import { EntryKioskView } from '../features/entry-kiosk/EntryKioskView';
import { GuestOrderView } from '../features/guest-order/GuestOrderView';
import { KdsView } from '../features/kds/KdsView';
import { LiveDisplayView } from '../features/live-display/LiveDisplayView';
import { OpsDashboardView } from '../features/ops-dashboard/OpsDashboardView';

type Surface = 'guest' | 'kiosk' | 'kds' | 'display' | 'ops';

const SURFACES: Array<{ id: Surface; label: string; icon: typeof DoorOpen }> = [
  { id: 'kiosk', label: 'Entry Kiosk', icon: DoorOpen },
  { id: 'guest', label: 'Guest Order', icon: UtensilsCrossed },
  { id: 'kds', label: 'Kitchen KDS', icon: ChefHat },
  { id: 'display', label: 'Live Display', icon: Monitor },
  { id: 'ops', label: 'Ops Console', icon: ClipboardList },
];

export function App() {
  const [surface, setSurface] = useState<Surface>(() => {
    const hash = window.location.hash.replace('#', '') as Surface;
    return SURFACES.some((s) => s.id === hash) ? hash : 'ops';
  });
  const [snapshot, setSnapshot] = useState<SnapshotResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string>('tbl_t1');
  const [toast, setToast] = useState<{ msg: string; tone: 'default' | 'success' | 'danger' } | null>(null);

  const notify = useCallback((msg: string, tone: 'default' | 'success' | 'danger' = 'default') => {
    setToast({ msg, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr?.msg === msg ? null : curr));
    }, 3200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.loadSnapshot();
      setSnapshot(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach restaurant API');
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const connected = useRealtime(() => {
    refresh();
  });

  function switchSurface(next: Surface) {
    setSurface(next);
    window.location.hash = next;
  }

  const isDark = surface === 'kds' || surface === 'display';
  const openAlertCount = snapshot
    ? snapshot.requests.filter((r) => r.status !== 'RESOLVED' && r.status !== 'CANCELLED').length +
      snapshot.orders.filter((o) => o.status === 'READY').length
    : 0;

  return (
    <div className="app-shell">
      <nav className={`app-nav ${isDark ? 'app-nav--dark' : ''}`} aria-label="Primary surfaces">
        <a
          className="brand"
          href="#ops"
          onClick={(e) => {
            e.preventDefault();
            switchSurface('ops');
          }}
        >
          <span className="brand-mark">R</span>
          <div>
            <span className="brand-name">Rasoi Flow</span>
            <span className="brand-sub">Autonomous Dining OS</span>
          </div>
        </a>

        <div className="nav-tabs" role="tablist">
          {SURFACES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`nav-${id}`}
              type="button"
              role="tab"
              aria-selected={surface === id}
              className={`nav-tab ${surface === id ? 'is-active' : ''}`}
              onClick={() => switchSurface(id)}
            >
              <Icon size={15} />
              <span>{label}</span>
              {id === 'ops' && openAlertCount > 0 ? (
                <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--accent)', fontWeight: 700 }}>
                  {openAlertCount}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="nav-right">
          <LiveIndicator connected={connected} />
        </div>
      </nav>

      <main className={isDark ? 'app-main--dark' : 'app-main'} style={isDark ? { flex: 1 } : undefined}>
        {error && !snapshot ? (
          <div className="rms-card rms-card--padded" style={{ maxWidth: 520, margin: '60px auto', textAlign: 'center' }}>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', marginBottom: 8 }}>
              Connecting to Rasoi Flow API
            </h1>
            <p className="muted" style={{ marginBottom: 16 }}>{error}</p>
            <button type="button" className="rms-btn rms-btn--primary rms-btn--md" onClick={refresh}>
              Retry Connection
            </button>
          </div>
        ) : !snapshot ? (
          <div style={{ padding: 60, textAlign: 'center' }} className={isDark ? 'dark-muted' : 'muted'}>
            Loading live restaurant state...
          </div>
        ) : surface === 'kiosk' ? (
          <EntryKioskView
            snapshot={snapshot}
            onOpenGuestTable={(tableId) => {
              setSelectedTableId(tableId);
              switchSurface('guest');
            }}
            onNotify={notify}
            onRefresh={refresh}
          />
        ) : surface === 'guest' ? (
          <GuestOrderView
            snapshot={snapshot}
            selectedTableId={selectedTableId}
            onSelectTableId={setSelectedTableId}
            onNotify={notify}
            onRefresh={refresh}
          />
        ) : surface === 'kds' ? (
          <KdsView snapshot={snapshot} onNotify={notify} onRefresh={refresh} />
        ) : surface === 'display' ? (
          <LiveDisplayView snapshot={snapshot} />
        ) : (
          <OpsDashboardView snapshot={snapshot} onNotify={notify} onRefresh={refresh} />
        )}
      </main>

      {toast ? (
        <div
          className={`toast ${toast.tone === 'success' ? 'toast--success' : toast.tone === 'danger' ? 'toast--danger' : ''}`}
          role="status"
          aria-live="polite"
        >
          {toast.msg}
        </div>
      ) : null}
    </div>
  );
}
