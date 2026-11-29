import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import type { SelectOptionGroup } from '../ui/Select';
import { reservationErrorMessage } from './reservationMessages';
import type { EmployeeOption, EquipmentOption, ReservationErrorCode, ReservationFormValues } from './types';

export interface ReservationFormProps {
  employees: EmployeeOption[];
  equipment: EquipmentOption[];
  /** 欄の初めの値 */
  defaultValues?: Partial<ReservationFormValues>;
  /** 予約の要求を送っている間。ボタンを押せなくする (決定の記録 0014) */
  submitting?: boolean;
  /** 社員と備品の一覧を読み込んでいる間。欄を押せなくする */
  loading?: boolean;
  /** 予約が成立しなかった理由のコード */
  errorCode?: ReservationErrorCode | null;
  /** 「予約する」を押したとき。送るのは呼び出し側 (この部品は API を呼ばない) */
  onSubmit?: (values: ReservationFormValues) => void;
}

const empty: ReservationFormValues = { employeeId: '', equipmentId: '', startDate: '', endDate: '' };

/** 備品の種類ごとに見出しを付けて並べる (種類の順も備品の順も、受け取った順を保つ) */
function groupByKind(equipment: EquipmentOption[]): SelectOptionGroup[] {
  const groups: SelectOptionGroup[] = [];
  for (const e of equipment) {
    let g = groups.find((x) => x.label === e.kind);
    if (!g) {
      g = { label: e.kind, options: [] };
      groups.push(g);
    }
    g.options.push({ value: e.id, label: e.name });
  }
  return groups;
}

/**
 * 社員・備品・開始日・終了日を指定して予約する欄。
 * 開始日が今日より前の日でも制限しない (要求のとおり)。期間の正しさは API が確かめる
 */
export function ReservationForm({
  employees,
  equipment,
  defaultValues,
  submitting = false,
  loading = false,
  errorCode = null,
  onSubmit,
}: ReservationFormProps) {
  const [values, setValues] = useState<ReservationFormValues>({ ...empty, ...defaultValues });
  const groups = useMemo(() => groupByKind(equipment), [equipment]);
  const set = (key: keyof ReservationFormValues) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));
  const locked = submitting || loading;
  const message = errorCode ? reservationErrorMessage(errorCode) : null;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (locked) return;
    onSubmit?.(values);
  };

  return (
    <Card title="備品の貸出を予約する">
      <form
        onSubmit={handleSubmit}
        aria-busy={locked || undefined}
        className="flex flex-col"
        style={{ gap: 'var(--component-gap)' }}
      >
        <Select
          label="予約する社員"
          name="employee_id"
          required
          disabled={locked}
          placeholder="社員を選んでください"
          options={employees.map((e) => ({ value: e.id, label: e.name }))}
          value={values.employeeId}
          onChange={set('employeeId')}
        />
        <Select
          label="備品"
          name="equipment_id"
          required
          disabled={locked}
          placeholder="備品を選んでください"
          hint="備品の種類ごとに分けて並べています"
          groups={groups}
          value={values.equipmentId}
          onChange={set('equipmentId')}
        />
        <div className="grid grid-cols-2" style={{ gap: 'var(--component-gap)' }}>
          <Input
            label="開始日"
            name="start_date"
            type="date"
            required
            disabled={locked}
            value={values.startDate}
            onChange={set('startDate')}
          />
          <Input
            label="終了日"
            name="end_date"
            type="date"
            required
            disabled={locked}
            value={values.endDate}
            onChange={set('endDate')}
          />
        </div>
        <p className="m-0 text-xs" style={{ color: 'var(--muted-foreground)' }}>
          期間は開始日と終了日の両方を含みます。
        </p>
        {message && (
          <Alert variant={message.variant} title={message.title}>
            {message.body}
          </Alert>
        )}
        <div className="flex justify-end">
          <Button type="submit" size="lg" disabled={locked}>
            {submitting ? '予約しています…' : '予約する'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
