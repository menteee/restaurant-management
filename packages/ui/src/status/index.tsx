import React, { useEffect, useState } from 'react';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export function StatusBadge({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: BadgeTone;
}) {
  return <span className={`rms-badge rms-badge--${tone}`}>{label}</span>;
}

export function LiveIndicator({ connected }: { connected: boolean }) {
  return (
    <span className={`rms-live ${connected ? 'rms-live--on' : 'rms-live--off'}`}>
      <span className="rms-live__dot" aria-hidden="true" />
      <span>{connected ? 'Live Sync' : 'Reconnecting'}</span>
    </span>
  );
}

export function SlaTimer({ dueAt, resolved }: { dueAt: string; resolved?: boolean }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (resolved) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [resolved]);

  if (resolved) {
    return <StatusBadge label="Resolved" tone="success" />;
  }

  const diffSec = Math.round((Date.parse(dueAt) - now) / 1000);
  const abs = Math.abs(diffSec);
  const mm = String(Math.floor(abs / 60)).padStart(2, '0');
  const ss = String(abs % 60).padStart(2, '0');
  if (diffSec < 0) {
    return <StatusBadge label={`SLA +${mm}:${ss}`} tone="danger" />;
  }
  if (diffSec <= 60) {
    return <StatusBadge label={`${mm}:${ss} left`} tone="warning" />;
  }
  return <StatusBadge label={`${mm}:${ss} left`} tone="neutral" />;
}
