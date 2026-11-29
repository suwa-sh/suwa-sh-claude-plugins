// step から画面を操作する部品 (ADR 0006)。@browser のシナリオで使う。
// 使い方: const page = await openPage('/'); await page.getByRole('button', { name: '予約する' }).click();
import { webBase } from './env.js';

// ブラウザの置き場は、npm run setup:browsers と同じ決まりで選ぶ (既定はリポの node_modules の下)。
// Playwright は読み込んだときに置き場を決めるので、読み込む前に決める
process.env.PLAYWRIGHT_BROWSERS_PATH ||= '0';
const { chromium } = await import('playwright');

let browser = null;
let context = null;

/**
 * 画面のプレビューの path を開いた Playwright の Page を返す。画面の要素は役割と見える文字で探す。
 * @param {string} path 画面の route (docs/design/screens.yaml)
 * @returns {Promise<import('playwright').Page>}
 */
export async function openPage(path) {
  browser ??= await chromium.launch({ headless: true });
  context ??= await browser.newContext({ locale: 'ja-JP' });
  const page = await context.newPage();
  await page.goto(new URL(path, webBase).toString());
  return page;
}

/** シナリオの終わりに、開いた画面を閉じる (hooks.js の After が呼ぶ) */
export async function closePages() {
  if (context) await context.close();
  context = null;
}

/** 全部のシナリオの終わりに、ブラウザを閉じる (hooks.js の AfterAll が呼ぶ) */
export async function closeBrowser() {
  await closePages();
  if (browser) await browser.close();
  browser = null;
}
