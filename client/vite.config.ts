import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// The API is reached through Vite in development and preview, so no CORS setup is needed.
const api = process.env.API_URL ?? 'http://127.0.0.1:8000';
const proxy = { '/sync': api, '/conflicts': api, '/audit': api };

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // "prompt" without a prompt: a new version waits until every tab is closed.
      // "autoUpdate" would reload the page and lose a half-filled form.
      registerType: 'prompt',
      injectRegister: 'script-defer',
      workbox: { globPatterns: ['**/*.{js,css,html,svg}'] },
      manifest: {
        name: 'ResilientLink',
        short_name: 'ResilientLink',
        description: 'Offline-first logbook for disaster responders (prototype)',
        theme_color: '#17324d',
        background_color: '#f4f6f8',
        display: 'standalone',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
      },
    }),
  ],
  // The browser tests build into a folder of their own. `make demo` serves dist, and
  // rebuilding it would change the app under someone who has it open.
  build: { outDir: process.env.OUT_DIR ?? 'dist' },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
  test: { include: ['tests/**/*.test.ts'] },
});
