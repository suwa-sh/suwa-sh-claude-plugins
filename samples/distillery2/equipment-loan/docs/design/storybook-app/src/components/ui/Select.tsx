import { useId } from 'react';
import type { SelectHTMLAttributes } from 'react';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectOptionGroup {
  /** 見出し (備品の種類など) */
  label: string;
  options: SelectOption[];
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'children'> {
  /** 見える label (必須。受入のシナリオが label の文字で欄を探す) */
  label: string;
  /** 平らな選択肢 */
  options?: SelectOption[];
  /** 見出しで分けた選択肢 (optgroup で描く) */
  groups?: SelectOptionGroup[];
  /** 何も選んでいないときの文字 */
  placeholder?: string;
  hint?: string;
  error?: string;
  id?: string;
}

/** あらかじめある選択肢から 1 つを選ぶ欄 */
export function Select({
  label,
  options = [],
  groups = [],
  placeholder,
  hint,
  error,
  id,
  className = '',
  style,
  disabled,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={selectId} className="text-sm font-bold">
        {label}
      </label>
      <select
        id={selectId}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        className={`h-10 w-full min-w-0 flex-1 rounded-[var(--radius-md)] border px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed ${className}`}
        style={{
          background: disabled ? 'var(--input-disabled-bg)' : 'var(--input-bg)',
          color: 'var(--input-fg)',
          borderColor: error ? 'var(--input-error-border)' : 'var(--input-border)',
          ...style,
        }}
        {...rest}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {hint && (
        <p id={hintId} className="m-0 text-xs" style={{ color: 'var(--muted-foreground)' }}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="m-0 text-sm" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
