import { defineConfig } from 'vitest/config';

/** Browser-Tests in Chromium (Microsite, Live-Ansicht, Einbettung, Einstellungsseite; `npm run test:e2e`), getrennt, weil sie Chromium brauchen. */
export default defineConfig({
  test: {
    globalSetup: ['src/__tests__/aufbau/lauf.ts'],
    setupFiles: ['src/__tests__/aufbau/datenbank.ts'],
    include: ['src/__tests__/**/*.e2e.ts'],
    testTimeout: 30_000,
  },
});
