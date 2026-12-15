import { useEffect, useRef, useState } from 'react';
import { Alert, ReservationForm, ReservationResult } from '@repo/ui';
import type {
  EmployeeOption,
  EquipmentOption,
  ReservationErrorCode,
  ReservationFormValues,
  ReservedReservation,
} from '@repo/ui';
import { listEmployees, listEquipment } from '../api/masterData';
import type { ListEmployees, ListEquipment } from '../api/masterData';
import { createReservation } from '../api/reservations';
import type { CreateReservation } from '../api/reservations';
import { loadReservationOptions, submitReservation, toReservedReservation } from './reserveEquipment';

/** 画面が呼ぶ API の口。単体テストで差し替える */
export interface EquipmentReservationApi {
  listEmployees: ListEmployees;
  listEquipment: ListEquipment;
  createReservation: CreateReservation;
}

const defaultApi: EquipmentReservationApi = { listEmployees, listEquipment, createReservation };

export interface EquipmentReservationPageProps {
  api?: EquipmentReservationApi;
}

/**
 * 備品貸出予約画面 (route: /)。UC「備品の貸出を予約する」を担う。
 * 構造は packages/ui/stories/EquipmentReservation.stories.tsx に従う (共通の帯は App が描く)
 */
export function EquipmentReservationPage({ api = defaultApi }: EquipmentReservationPageProps) {
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [equipment, setEquipment] = useState<EquipmentOption[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<ReservationErrorCode | null>(null);
  const [reserved, setReserved] = useState<ReservedReservation | null>(null);
  // 成立するたびに増やし、予約の欄を作り直して空にする (story の Reserved は空の欄を出す)
  const [formKey, setFormKey] = useState(0);
  // 送っている間に重ねて押されても、要求を 1 つしか送らない (ADR 0014)
  const sending = useRef(false);

  useEffect(() => {
    let active = true;
    void loadReservationOptions(api.listEmployees, api.listEquipment).then((outcome) => {
      if (!active) return;
      if (outcome.kind === 'loaded') {
        setEmployees(outcome.employees);
        setEquipment(outcome.equipment);
      } else {
        setLoadFailed(true);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [api]);

  const handleSubmit = async (values: ReservationFormValues) => {
    if (sending.current) return;
    sending.current = true;
    // 前の結果を消してから送る (story の Submitting は前の結果を出さない)
    setReserved(null);
    setErrorCode(null);
    setSubmitting(true);
    try {
      const outcome = await submitReservation(values, api.createReservation);
      if (outcome.kind === 'reserved') {
        setReserved(toReservedReservation(outcome.reservation, employees, equipment));
        // 成立したら欄を空にする。成立しなかったときは、直して送り直せるように欄の値を残す
        setFormKey((k) => k + 1);
      } else {
        setErrorCode(outcome.errorCode);
      }
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex flex-col" style={{ maxWidth: 'var(--form-max-width)', gap: 'var(--section-gap)' }}>
      <div>
        <h1 className="m-0 text-xl font-bold">備品貸出予約</h1>
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--muted-foreground)' }}>
          予約する社員・備品・開始日・終了日を選んで、予約します。
        </p>
      </div>
      {loadFailed && (
        <Alert variant="destructive" title="社員と備品の一覧を読み込めませんでした">
          画面を開き直してください。
        </Alert>
      )}
      {reserved && <ReservationResult reservation={reserved} />}
      <ReservationForm
        key={formKey}
        employees={employees}
        equipment={equipment}
        loading={loading || loadFailed}
        submitting={submitting}
        errorCode={errorCode}
        onSubmit={(values) => void handleSubmit(values)}
      />
    </div>
  );
}
