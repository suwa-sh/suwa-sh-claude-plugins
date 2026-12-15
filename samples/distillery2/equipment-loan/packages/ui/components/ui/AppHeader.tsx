export interface AppHeaderProps {
  /** システムの名前 */
  title?: string;
}

/** 画面の上端の帯。ロゴとシステムの名前を出す (ナビは持たない。画面は 1 枚) */
export function AppHeader({ title = '備品貸出予約システム' }: AppHeaderProps) {
  return (
    <header
      className="flex items-center border-b"
      style={{
        height: 'var(--header-height)',
        background: 'var(--header-bg)',
        borderColor: 'var(--header-border)',
        paddingInline: 'var(--page-padding)',
      }}
    >
      <div className="flex items-center gap-3">
        <svg aria-hidden="true" width="28" height="28" viewBox="0 0 48 48" fill="none">
          <rect x="4" y="10" width="40" height="34" rx="6" fill="var(--primary)" />
          <rect x="4" y="10" width="40" height="10" rx="4" fill="var(--color-primary-800)" />
          <path d="M15 4v10M33 4v10" stroke="var(--primary)" strokeWidth="4" strokeLinecap="round" />
          <path
            d="M15 31l6 6 12-12"
            stroke="var(--color-white)"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="text-base font-bold">{title}</span>
      </div>
    </header>
  );
}
