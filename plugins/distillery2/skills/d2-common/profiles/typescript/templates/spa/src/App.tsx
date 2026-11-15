// distillery2 genSkeleton.js が置いた画面の切り替え。手で変えてよい (再実行で上書きしない)
import { useEffect, useState } from 'react';
import { routes } from './routes';

/** 画面を切り替える (ブラウザの履歴に積む)。リンクやボタンから呼ぶ */
export function navigate(path: string): void {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** routes.tsx の表から、今の URL の画面を選ぶ。/ は表の先頭の画面 */
export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const route =
    routes.find((r) => r.path === pathname) ?? (pathname === '/' ? routes[0] : undefined);
  if (route) return <>{route.element}</>;
  return (
    <main>
      <h1>画面が見つかりません</h1>
      <p>{pathname}</p>
    </main>
  );
}
