import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** カードの見出し (h2 で描く) */
  title?: ReactNode;
  /** 見出しの右に置く要素 (状態の札など) */
  aside?: ReactNode;
  hoverable?: boolean;
}

/** 内容をまとめる入れ物 */
export function Card({ title, aside, hoverable = false, className = '', style, children, ...rest }: CardProps) {
  return (
    <section
      className={`rounded-[var(--radius-lg)] border ${hoverable ? 'transition-shadow hover:shadow-[var(--shadow-md)]' : ''} ${className}`}
      style={{
        background: 'var(--card-bg)',
        borderColor: 'var(--card-border)',
        boxShadow: 'var(--card-shadow)',
        padding: 'var(--card-padding)',
        ...style,
      }}
      {...rest}
    >
      {(title || aside) && (
        <div className="mb-4 flex items-center justify-between gap-4">
          {title && <h2 className="m-0 text-lg font-bold">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}
