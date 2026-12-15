import type { Meta, StoryObj } from '@storybook/react-vite';
import { Alert } from '../components/ui/Alert';
import { AppHeader } from '../components/ui/AppHeader';
import { ReservationForm } from '../components/domain/ReservationForm';
import { ReservationResult } from '../components/domain/ReservationResult';
import type { ReservationErrorCode, ReservationFormValues, ReservedReservation } from '../components/domain/types';
import { sampleEmployees, sampleEquipment, sampleFilled, sampleReserved } from './sampleData';

/**
 * 備品貸出予約画面 (route: /)。UC「備品の貸出を予約する」を担う。
 * 画面の構造の正。状態ごとに named export を 1 つ持つ。
 */
interface EquipmentReservationScreenProps {
  /** 社員と備品の一覧を読み込んでいる */
  loading?: boolean;
  /** 社員と備品の一覧を読み込めなかった */
  loadFailed?: boolean;
  submitting?: boolean;
  errorCode?: ReservationErrorCode | null;
  reserved?: ReservedReservation | null;
  defaultValues?: Partial<ReservationFormValues>;
}

function EquipmentReservationScreen({
  loading = false,
  loadFailed = false,
  submitting = false,
  errorCode = null,
  reserved = null,
  defaultValues,
}: EquipmentReservationScreenProps) {
  return (
    <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--foreground)' }}>
      <AppHeader />
      <main className="mx-auto" style={{ maxWidth: 'var(--content-max-width)', padding: 'var(--page-padding)' }}>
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
            employees={loadFailed || loading ? [] : sampleEmployees}
            equipment={loadFailed || loading ? [] : sampleEquipment}
            loading={loading || loadFailed}
            submitting={submitting}
            errorCode={errorCode}
            defaultValues={defaultValues}
          />
        </div>
      </main>
    </div>
  );
}

const meta = {
  title: 'Screens/EquipmentReservation',
  component: EquipmentReservationScreen,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof EquipmentReservationScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 開いた直後。何も選んでいない */
export const Default: Story = {};

/** 社員と備品の一覧を読み込んでいる。欄とボタンは押せない */
export const Loading: Story = { args: { loading: true } };

/** 社員と備品の一覧を読み込めなかった */
export const LoadError: Story = { args: { loadFailed: true } };

/** 予約の要求を送っている。ボタンは押せない */
export const Submitting: Story = { args: { submitting: true, defaultValues: sampleFilled } };

/** 予約が成立した。成立した予約の備品・社員・開始日・終了日を出す */
export const Reserved: Story = { args: { reserved: sampleReserved } };

/** 同じ備品で期間が重なる予約があり、受け付けなかった */
export const Overlap: Story = {
  args: {
    errorCode: 'RESERVATION_OVERLAP',
    defaultValues: { ...sampleFilled, startDate: '2026-12-03', endDate: '2026-12-05' },
  },
};

/** 終了日が開始日より前で、受け付けなかった */
export const InvalidPeriod: Story = {
  args: {
    errorCode: 'INVALID_PERIOD',
    defaultValues: { ...sampleFilled, startDate: '2026-12-05', endDate: '2026-12-03' },
  },
};

/** 選んだ備品が、一覧を開いた後に無くなっていて、受け付けなかった */
export const UnknownEquipment: Story = { args: { errorCode: 'UNKNOWN_EQUIPMENT', defaultValues: sampleFilled } };

/** 選んだ社員が、一覧を開いた後に無くなっていて、受け付けなかった */
export const UnknownEmployee: Story = { args: { errorCode: 'UNKNOWN_EMPLOYEE', defaultValues: sampleFilled } };

/** 予期しない理由で予約できなかった */
export const SubmitError: Story = { args: { errorCode: 'INTERNAL', defaultValues: sampleFilled } };
