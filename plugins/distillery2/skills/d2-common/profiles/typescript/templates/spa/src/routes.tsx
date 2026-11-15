// distillery2 genSkeleton.js が置いた画面の表。手で変えてよい (再実行で上書きしない)
import type { ReactNode } from 'react';

export interface Route {
  /** docs/design/screens.yaml の route と同じ値 */
  path: string;
  element: ReactNode;
}

/** 画面の機能は、自分の画面をここに 1 行足す */
export const routes: Route[] = [];
