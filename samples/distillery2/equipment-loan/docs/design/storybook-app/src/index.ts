// 部品の公開口。画面 (apps/web) は @repo/ui からここを通して部品を読む。story は出さない。
// スタイルは Tailwind の入口 (styles/globals.css。取り込みで packages/ui/entry.css が指す) から読む。

export { Button } from './components/ui/Button';
export type { ButtonProps, ButtonVariant, ButtonSize } from './components/ui/Button';
export { Badge } from './components/ui/Badge';
export type { BadgeProps, BadgeVariant } from './components/ui/Badge';
export { Card } from './components/ui/Card';
export type { CardProps } from './components/ui/Card';
export { Input } from './components/ui/Input';
export type { InputProps } from './components/ui/Input';
export { Select } from './components/ui/Select';
export type { SelectProps, SelectOption, SelectOptionGroup } from './components/ui/Select';
export { Alert } from './components/ui/Alert';
export type { AlertProps, AlertVariant } from './components/ui/Alert';
export { AppHeader } from './components/ui/AppHeader';
export type { AppHeaderProps } from './components/ui/AppHeader';

export { ReservationForm } from './components/domain/ReservationForm';
export type { ReservationFormProps } from './components/domain/ReservationForm';
export { ReservationResult } from './components/domain/ReservationResult';
export type { ReservationResultProps } from './components/domain/ReservationResult';
export { ReservationStatusBadge } from './components/domain/ReservationStatusBadge';
export type { ReservationStatusBadgeProps } from './components/domain/ReservationStatusBadge';
export { reservationErrorMessage } from './components/domain/reservationMessages';
export type { ReservationErrorMessage } from './components/domain/reservationMessages';
export type {
  EmployeeOption,
  EquipmentOption,
  ReservationFormValues,
  ReservationStatus,
  ReservedReservation,
  ReservationErrorCode,
} from './components/domain/types';
