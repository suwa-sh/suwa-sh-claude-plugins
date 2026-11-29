import { Card } from '../ui/Card';
import { ReservationStatusBadge } from './ReservationStatusBadge';
import type { ReservedReservation } from './types';

export interface ReservationResultProps {
  reservation: ReservedReservation;
}

/** 成立した予約の備品・社員・開始日・終了日を出す */
export function ReservationResult({ reservation }: ReservationResultProps) {
  const rows: { label: string; value: string }[] = [
    {
      label: '備品',
      value: reservation.equipmentKind
        ? `${reservation.equipmentName} (${reservation.equipmentKind})`
        : reservation.equipmentName,
    },
    { label: '社員', value: reservation.employeeName },
    { label: '開始日', value: reservation.startDate },
    { label: '終了日', value: reservation.endDate },
  ];
  return (
    <div role="status" aria-label="予約が成立しました">
      <Card title="予約が成立しました" aside={<ReservationStatusBadge status={reservation.status} />}>
        <dl className="m-0 grid grid-cols-[6rem_1fr] gap-x-4 gap-y-2">
          {rows.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-sm" style={{ color: 'var(--result-label-fg)' }}>
                {r.label}
              </dt>
              <dd className="m-0 min-w-0 break-words text-base font-bold">{r.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
