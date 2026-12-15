import type { CSSProperties, HTMLAttributes } from 'react';

export type BadgeVariant = 'default' | 'success' | 'warning' | 'destructive' | 'info' | 'outline';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const styles: Record<BadgeVariant, CSSProperties> = {
  default: { background: 'var(--badge-bg)', color: 'var(--badge-fg)', borderColor: 'transparent' },
  success: { background: 'var(--success-light)', color: 'var(--success)', borderColor: 'var(--success)' },
  warning: { background: 'var(--warning-light)', color: 'var(--warning)', borderColor: 'var(--warning)' },
  destructive: {
    background: 'var(--destructive-light)',
    color: 'var(--destructive)',
    borderColor: 'var(--destructive)',
  },
  info: { background: 'var(--info-light)', color: 'var(--info)', borderColor: 'var(--info)' },
  outline: { background: 'transparent', color: 'var(--foreground)', borderColor: 'var(--border)' },
};

/** 状態を短い語で示す札。選択肢 (フィルター) には使わない */
export function Badge({ variant = 'default', className = '', style, ...rest }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-[var(--radius-full)] border px-2.5 py-0.5 text-xs font-bold ${className}`}
      style={{ ...styles[variant], ...style }}
      {...rest}
    />
  );
}
