import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

export type AlertVariant = 'success' | 'warning' | 'destructive' | 'info';

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'role'> {
  variant?: AlertVariant;
  title?: ReactNode;
}

const styles: Record<AlertVariant, CSSProperties> = {
  success: { background: 'var(--success-light)', borderColor: 'var(--success)', color: 'var(--foreground)' },
  warning: { background: 'var(--warning-light)', borderColor: 'var(--warning)', color: 'var(--foreground)' },
  destructive: {
    background: 'var(--destructive-light)',
    borderColor: 'var(--destructive)',
    color: 'var(--foreground)',
  },
  info: { background: 'var(--info-light)', borderColor: 'var(--info)', color: 'var(--foreground)' },
};

const titleColor: Record<AlertVariant, string> = {
  success: 'var(--success)',
  warning: 'var(--warning)',
  destructive: 'var(--destructive)',
  info: 'var(--info)',
};

/**
 * 画面の知らせ。warning と destructive は role=alert (すぐ読み上げる)、
 * success と info は role=status で知らせる
 */
export function Alert({ variant = 'info', title, className = '', style, children, ...rest }: AlertProps) {
  const role = variant === 'warning' || variant === 'destructive' ? 'alert' : 'status';
  return (
    <div
      role={role}
      className={`rounded-[var(--radius-md)] border border-l-4 px-4 py-3 text-sm ${className}`}
      style={{ ...styles[variant], ...style }}
      {...rest}
    >
      {title && (
        <p className="m-0 mb-1 font-bold" style={{ color: titleColor[variant] }}>
          {title}
        </p>
      )}
      <div className="m-0">{children}</div>
    </div>
  );
}
