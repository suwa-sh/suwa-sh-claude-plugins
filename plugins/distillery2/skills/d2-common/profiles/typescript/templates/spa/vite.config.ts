// distillery2 genSkeleton.js が置いた画面のビルドの設定 (React と Tailwind)。手で変えてよい (再実行で上書きしない)
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
