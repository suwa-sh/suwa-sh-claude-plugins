import { AppHeader } from '@repo/ui';
import { NotReadyPage } from './pages/NotReadyPage';
import { routes } from './routes';

export interface AppProps {
  /** 表示する画面の route (ブラウザでは location.pathname) */
  path: string;
}

/** 画面の切り替え。route で画面を選び、共通の帯の下に描く */
export function App({ path }: AppProps) {
  const Page = routes[path] ?? NotReadyPage;
  return (
    <>
      <AppHeader />
      <main style={{ padding: 'var(--page-padding)' }}>
        <Page />
      </main>
    </>
  );
}
