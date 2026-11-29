import type { ButtonHTMLAttributes, CSSProperties } from 'react';

export type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const sizeClass: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-sm',
  md: 'h-10 px-4 text-base',
  lg: 'h-12 px-6 text-lg',
};

function variantStyle(variant: ButtonVariant, disabled: boolean): CSSProperties {
  if (disabled) {
    return { background: 'var(--button-disabled-bg)', color: 'var(--button-disabled-fg)', borderColor: 'transparent' };
  }
  switch (variant) {
    case 'secondary':
      return { background: 'var(--secondary)', color: 'var(--secondary-foreground)', borderColor: 'transparent' };
    case 'outline':
      return { background: 'transparent', color: 'var(--foreground)', borderColor: 'var(--button-outline-border)' };
    case 'ghost':
      return { background: 'transparent', color: 'var(--foreground)', borderColor: 'transparent' };
    case 'destructive':
      return { background: 'var(--destructive)', color: 'var(--color-white)', borderColor: 'transparent' };
    default:
      return { background: 'var(--button-bg)', color: 'var(--button-fg)', borderColor: 'transparent' };
  }
}

/** すべての操作のボタン。disabled の間は押せない (送信中など) */
export function Button({
  variant = 'default',
  size = 'md',
  disabled = false,
  className = '',
  style,
  type = 'button',
  ...rest
}: ButtonProps) {
  const hover =
    !disabled && (variant === 'outline' || variant === 'ghost')
      ? 'hover:bg-[var(--hover-muted,var(--color-gray-200))]'
      : '';
  const hoverSolid = !disabled && variant === 'default' ? 'hover:brightness-95' : '';
  return (
    <button
      type={type}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-md)] border font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed ${sizeClass[size]} ${hover} ${hoverSolid} ${className}`}
      style={{ ...variantStyle(variant, disabled), ...style }}
      {...rest}
    />
  );
}
