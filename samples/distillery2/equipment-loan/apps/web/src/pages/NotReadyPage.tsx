import { Card } from '@repo/ui';

/** まだ機能が無い画面 (ADR 0006: 画面のまだ無いページは「準備中」と表示する) */
export function NotReadyPage() {
  return (
    <Card title="準備中">
      <p className="m-0">この画面は準備中です。</p>
    </Card>
  );
}
