import { defineConfig } from '@playwright/test';

// The tests run against the production build, because the service worker only exists there.
// They start and stop their own preview server, so they can also test with it gone.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4173' },
});
