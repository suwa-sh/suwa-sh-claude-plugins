import { useId } from 'react';
import type { InputHTMLAttributes } from 'react';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  /** 見える label (必須。受入のシナリオが label の文字で欄を探す) */
  label: string;
  /** 欄の下に出す補足 */
  hint?: string;
  /** 欄の誤り。あれば枠を誤りの色にし、role=alert で知らせる */
  error?: string;
  id?: string;
}

/** 1 行の入力の欄 (日付の欄にも使う) */
export function Input({ label, hint, error, id, className = '', style, disabled, ...rest }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={inputId} className="text-sm font-bold">
        {label}
      </label>
      <input
        id={inputId}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        className={`h-10 w-full min-w-0 flex-1 rounded-[var(--radius-md)] border px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed ${className}`}
        style={{
          background: disabled ? 'var(--input-disabled-bg)' : 'var(--input-bg)',
          color: 'var(--input-fg)',
          borderColor: error ? 'var(--input-error-border)' : 'var(--input-border)',
          colorScheme: 'light dark',
          ...style,
        }}
        {...rest}
      />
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
