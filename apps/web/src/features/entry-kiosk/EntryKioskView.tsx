import { useState } from 'react';
import { ArrowRight, Camera, CheckCircle2, LogOut, UserPlus, Users } from 'lucide-react';
import { Button, Card, StatusBadge, SurfaceHeader } from '@rms/ui';
import { api } from '../../lib/api';
import type { SnapshotResponse, TableWithMeta } from '../../lib/api';

export function EntryKioskView({
  snapshot,
  onOpenGuestTable,
  onNotify,
  onRefresh,
}: {
  snapshot: SnapshotResponse;
  onOpenGuestTable: (tableId: string) => void;
  onNotify: (msg: string, tone?: 'default' | 'success' | 'danger') => void;
  onRefresh: () => void;
}) {
  const [partySize, setPartySize] = useState(2);
  const [guestLabel, setGuestLabel] = useState('');
  const [lastResult, setLastResult] = useState<{
    kind: 'SEATED' | 'WAITLIST' | 'EXIT';
    table?: TableWithMeta | null;
    tokenNumber?: string;
    estimatedWaitMin?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const occ = snapshot.occupancy;

  async function triggerDetection(direction: 'IN' | 'OUT', source: 'CAMERA_AI' | 'KIOSK') {
    setBusy(true);
    try {
      const res = await api.recordEntry({
        direction,
        partySize,
        source,
        confidence: source === 'CAMERA_AI' ? 0.96 : 1,
      });
      if (direction === 'OUT') {
        setLastResult({ kind: 'EXIT' });
        onNotify(`Exit detected: ${partySize} guest(s) left`, 'default');
      } else if (res.assignedTable) {
        setLastResult({ kind: 'SEATED', table: res.assignedTable });
        onNotify(`Auto-assigned Table ${res.assignedTable.code} for party of ${partySize}`, 'success');
      } else if (res.waitlistEntry) {
        setLastResult({
          kind: 'WAITLIST',
          tokenNumber: res.waitlistEntry.tokenNumber,
          estimatedWaitMin: res.waitlistEntry.estimatedWaitMin,
        });
        onNotify(`Restaurant full — issued token ${res.waitlistEntry.tokenNumber}`, 'default');
      }
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Entry event failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinWaitlist() {
    setBusy(true);
    try {
      const res = await api.joinWaitlist({ partySize, guestLabel: guestLabel.trim() || undefined });
      setGuestLabel('');
      setLastResult({
        kind: 'WAITLIST',
        tokenNumber: res.entry.tokenNumber,
        estimatedWaitMin: res.entry.estimatedWaitMin,
      });
      onNotify(`Waitlist token ${res.entry.tokenNumber} created`, 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Waitlist error', 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SurfaceHeader
        eyebrow="Autonomous Reception"
        title="Entry Detection & Seating Kiosk"
        subtitle="Walk-in check-in paired with anonymous doorway tripwire detection. Assigns the smallest fitting table automatically or queues guests onto the live waitlist."
      />

      <div className="grid-4" style={{ marginBottom: 20 }}>
        <Card padded={false} className="kpi-card">
          <div className="kpi-label">Current Occupancy</div>
          <div className="kpi-value">{occ.currentHeadcount} / {occ.totalCapacity}</div>
          <div className="progress-bar" style={{ marginTop: 8 }}>
            <div className="progress-bar__fill" style={{ width: `${Math.min(100, occ.utilizationPct)}%` }} />
          </div>
        </Card>
        <Card padded={false} className="kpi-card">
          <div className="kpi-label">Available Tables</div>
          <div className="kpi-value">{occ.tablesAvailable}</div>
          <div className="kpi-meta">{occ.tablesOccupied} occupied • {occ.tablesCleaning} cleaning</div>
        </Card>
        <Card padded={false} className="kpi-card">
          <div className="kpi-label">Waitlist Queue</div>
          <div className="kpi-value">{occ.waitlistCount}</div>
          <div className="kpi-meta">
            {occ.estimatedWaitMin === 0 ? 'Immediate seating' : `~${occ.estimatedWaitMin} min wait`}
          </div>
        </Card>
        <Card padded={false} className="kpi-card">
          <div className="kpi-label">Footfall (Last Hour)</div>
          <div className="kpi-value">{occ.recentEntriesLastHour} in</div>
          <div className="kpi-meta">{occ.recentExitsLastHour} exited</div>
        </Card>
      </div>

      <div className="kiosk-layout">
        <div className="stack-md">
          <Card>
            <h2 style={{ fontSize: '1.25rem', marginBottom: 6 }}>How many guests are joining?</h2>
            <p className="muted" style={{ margin: '0 0 14px', fontSize: '0.88rem' }}>
              Select party size and simulate either a kiosk check-in or an anonymous camera tripwire crossing.
            </p>

            <div className="party-picker" style={{ marginBottom: 16 }}>
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <button
                  key={n}
                  id={`party-size-${n}`}
                  type="button"
                  className={`party-btn ${partySize === n ? 'is-active' : ''}`}
                  onClick={() => setPartySize(n)}
                >
                  {n}
                </button>
              ))}
            </div>

            <div className="row-wrap">
              <Button id="kiosk-checkin-btn" size="lg" disabled={busy} onClick={() => triggerDetection('IN', 'KIOSK')}>
                <Users size={18} />
                Seat Party of {partySize}
              </Button>
              <Button id="simulate-cam-in-btn" variant="secondary" size="lg" disabled={busy} onClick={() => triggerDetection('IN', 'CAMERA_AI')}>
                <Camera size={18} />
                Simulate Entry Sensor
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => triggerDetection('OUT', 'CAMERA_AI')}>
                <LogOut size={16} />
                Simulate Exit
              </Button>
            </div>

            {lastResult ? (
              <div
                style={{
                  marginTop: 18,
                  padding: 16,
                  borderRadius: 'var(--radius-md)',
                  background: lastResult.kind === 'SEATED' ? 'var(--success-soft)' : 'var(--bg-subtle)',
                  border: `1px solid ${lastResult.kind === 'SEATED' ? 'rgba(36, 106, 73, 0.28)' : 'var(--border)'}`,
                }}
              >
                {lastResult.kind === 'SEATED' && lastResult.table ? (
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div className="row">
                      <CheckCircle2 size={24} color="var(--success)" />
                      <div>
                        <strong style={{ fontSize: '1.05rem' }}>
                          Welcome! Please head to Table {lastResult.table.code}
                        </strong>
                        <div className="muted" style={{ fontSize: '0.82rem' }}>
                          {lastResult.table.capacity}-seat table • QR session ready
                        </div>
                      </div>
                    </div>
                    <Button variant="success" onClick={() => onOpenGuestTable(lastResult.table!.id)}>
                      Open Guest Menu
                      <ArrowRight size={15} />
                    </Button>
                  </div>
                ) : lastResult.kind === 'WAITLIST' ? (
                  <div>
                    <strong>All fitting tables occupied — Token {lastResult.tokenNumber}</strong>
                    <div className="muted" style={{ fontSize: '0.84rem' }}>
                      Estimated wait: ~{lastResult.estimatedWaitMin} min. Watch the live display board.
                    </div>
                  </div>
                ) : (
                  <div>Exit event recorded and headcount updated.</div>
                )}
              </div>
            ) : null}
          </Card>

          {/* Optional Waitlist Registration */}
          <Card>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <h3 style={{ fontSize: '1rem' }}>Join Waitlist Manually</h3>
              <UserPlus size={16} color="var(--accent)" />
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: '1 1 200px' }}
                placeholder="First name or label (optional)"
                value={guestLabel}
                onChange={(e) => setGuestLabel(e.target.value)}
              />
              <Button variant="secondary" disabled={busy} onClick={handleJoinWaitlist}>
                Issue Token for {partySize}
              </Button>
            </div>
          </Card>
        </div>

        {/* Edge Sensor Preview & Log */}
        <div className="stack-md">
          <div className="sensor-feed">
            <div className="row-between">
              <div>
                <div className="mono" style={{ fontSize: '0.7rem', color: '#e48763' }}>
                  EDGE WORKER • PRIVACY SAFE
                </div>
                <strong style={{ fontSize: '0.96rem' }}>Doorway Tripwire (cam_entrance_01)</strong>
              </div>
              <StatusBadge label="No Video Stored" tone="success" />
            </div>
            <div className="tripwire-visual">
              <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--dark-muted)' }}>
                ZONE: OUTSIDE → MAIN ENTRANCE
              </div>
              <div className="tripwire-line">
                <span>TRIPWIRE y = 0.52</span>
              </div>
              <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--dark-muted)' }}>
                ZONE: DINING ROOM (MIN CONF 0.65)
              </div>
            </div>
            <div className="stack-sm">
              {snapshot.entryEvents.slice(0, 6).map((ev) => (
                <div key={ev.id} className="row-between" style={{ fontSize: '0.8rem', borderBottom: '1px solid var(--dark-border)', paddingBottom: 6 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <StatusBadge label={ev.direction} tone={ev.direction === 'IN' ? 'success' : 'neutral'} />
                    <span>{ev.partySize} guest(s)</span>
                    <span className="mono" style={{ color: 'var(--dark-muted)', fontSize: '0.72rem' }}>
                      {ev.source}
                    </span>
                  </div>
                  <span className="mono" style={{ color: 'var(--dark-muted)', fontSize: '0.72rem' }}>
                    {Math.round(ev.confidence * 100)}% • {new Date(ev.detectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <Card>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <h3 style={{ fontSize: '1rem' }}>Active Waitlist</h3>
              <StatusBadge label={`${snapshot.waitlist.length} waiting`} tone="neutral" />
            </div>
            {snapshot.waitlist.length === 0 ? (
              <p className="muted" style={{ fontSize: '0.86rem', margin: 0 }}>No parties currently waiting.</p>
            ) : (
              <div className="stack-sm">
                {snapshot.waitlist.map((w) => (
                  <div key={w.id} className="row-between" style={{ padding: '8px 10px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
                    <div>
                      <span className="mono" style={{ fontWeight: 700 }}>{w.tokenNumber}</span>
                      <span style={{ marginLeft: 8, fontSize: '0.88rem' }}>
                        {w.guestLabel ? `${w.guestLabel} • ` : ''}Party of {w.partySize}
                      </span>
                    </div>
                    <StatusBadge label={w.status} tone={w.status === 'CALLED' ? 'info' : 'warning'} />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
