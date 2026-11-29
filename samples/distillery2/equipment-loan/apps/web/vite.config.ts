import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// 開発 (vite) とプレビュー (vite preview) で、/api を API のティアへ渡す。
// 宛先は配信の道具の設定だけが持ち、画面のコードには書かない (ADR 0001)。
// 既定は API の既定の port (8080)。シナリオは API_PROXY_TARGET で起こした API を指す。
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:8080';
const proxy = { '/api': { target: apiTarget, changeOrigin: false } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy },
  preview: { proxy },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
