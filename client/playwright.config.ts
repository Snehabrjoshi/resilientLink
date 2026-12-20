import { defineConfig } from '@playwright/test';

// The tests run against the production build, because the service worker only exists there.
// They start and stop their own preview server, so they can also test with it gone.
//
// They never use 4173 or the real API. A browser tab left open on 4173 would send its real
// unsynced changes to whatever answers there, and lose them with the test database.
export const API_PORT = 8001;
export const APP_PORT = 4174;
process.env.API_URL = `http://127.0.0.1:${API_PORT}`; // Both are read by vite.config.ts.
process.env.OUT_DIR = 'dist-e2e';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    launchOptions: { slowMo: process.env.RECORD_DEMO ? 250 : 0 },
  },
});
