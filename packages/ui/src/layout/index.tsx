import React from 'react';

export function SurfaceHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="rms-surface-header">
      <div>
        {eyebrow ? <div className="rms-eyebrow">{eyebrow}</div> : null}
        <h1 className="rms-surface-title">{title}</h1>
        {subtitle ? <p className="rms-surface-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="rms-surface-actions">{actions}</div> : null}
    </header>
  );
}
