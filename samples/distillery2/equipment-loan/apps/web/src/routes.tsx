import type { ComponentType } from 'react';
import { EquipmentReservationPage } from './pages/EquipmentReservationPage';

/**
 * 画面の一覧。キーは docs/design/screens.yaml の route、値は pages の画面 1 枚。
 * 画面の機能は、自分の画面をここに 1 行足す (土台を作り直さない)。
 * 一覧に無い route は「準備中」を表示する (App)。
 */
export const routes: Record<string, ComponentType> = {
  '/': EquipmentReservationPage,
};
