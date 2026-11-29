import { Badge } from '../ui/Badge';
import type { ReservationStatus } from './types';

const labels: Record<ReservationStatus, string> = {
  reserved: '予約済み',
};

export interface ReservationStatusBadgeProps {
  status: ReservationStatus;
}

/** 貸出予約の状態の札 */
export function ReservationStatusBadge({ status }: ReservationStatusBadgeProps) {
  return <Badge variant="success">{labels[status]}</Badge>;
}
