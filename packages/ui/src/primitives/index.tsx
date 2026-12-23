import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className = '',
  ...props
}: ButtonProps) {
  const classes = [
    'rms-btn',
    `rms-btn--${variant}`,
    `rms-btn--${size}`,
    fullWidth ? 'rms-btn--full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return <button className={classes} {...props} />;
}

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
  tone?: 'default' | 'subtle' | 'dark';
}

export function Card({
  padded = true,
  tone = 'default',
  className = '',
  ...props
}: CardProps) {
  const classes = [
    'rms-card',
    tone !== 'default' ? `rms-card--${tone}` : '',
    padded ? 'rms-card--padded' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return <div className={classes} {...props} />;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rms-empty">
      <div className="rms-empty__title">{title}</div>
      <p className="rms-empty__desc">{description}</p>
      {action ? <div className="rms-empty__action">{action}</div> : null}
    </div>
  );
}
