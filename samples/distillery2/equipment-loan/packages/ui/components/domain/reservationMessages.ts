import type { AlertVariant } from '../ui/Alert';
import type { ReservationErrorCode } from './types';

export interface ReservationErrorMessage {
  variant: AlertVariant;
  title: string;
  body: string;
}

/**
 * エラーのコードから、画面に出す文を決める。
 * API の detail の文は画面に出さない (決定の記録 0011)
 */
export function reservationErrorMessage(code: ReservationErrorCode): ReservationErrorMessage {
  switch (code) {
    case 'RESERVATION_OVERLAP':
      return {
        variant: 'warning',
        title: '重なる予約があります',
        body: 'この備品は、指定した期間にほかの予約が入っています。別の期間か、別の備品を選んでください。',
      };
    case 'INVALID_PERIOD':
      return {
        variant: 'destructive',
        title: '期間の指定が誤っています',
        body: '終了日は、開始日と同じ日か、開始日より後の日にしてください。',
      };
    case 'UNKNOWN_EQUIPMENT':
      return {
        variant: 'destructive',
        title: '選んだ備品が見つかりません',
        body: '「備品」の欄で選んだ備品は、いまは登録されていません。画面を開き直して一覧を読み込み直し、備品を選び直してください。',
      };
    case 'UNKNOWN_EMPLOYEE':
      return {
        variant: 'destructive',
        title: '選んだ社員が見つかりません',
        body: '「予約する社員」の欄で選んだ社員は、いまは登録されていません。画面を開き直して一覧を読み込み直し、社員を選び直してください。',
      };
    default:
      return {
        variant: 'destructive',
        title: '予約できませんでした',
        body: '時間をおいて、もう一度「予約する」を押してください。',
      };
  }
}
