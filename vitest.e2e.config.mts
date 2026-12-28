import { defineConfig } from 'vitest/config';

/** Der Browser-Test der Einstellungsseite (`npm run test:e2e`) — getrennt, weil er Chromium braucht. */
export default defineConfig({
  test: {
    globalSetup: ['src/__tests__/aufbau/lauf.ts'],
    setupFiles: ['src/__tests__/aufbau/datenbank.ts'],
    include: ['src/__tests__/**/*.e2e.ts'],
    testTimeout: 30_000,
  },
});
