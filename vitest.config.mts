import { defineConfig } from 'vitest/config';

/**
 * Die Testdateien laufen nebeneinander: Jede bekommt ihren eigenen Worker mit
 * eigenem Modul-Zustand (Token-Cache, Bot-Zustand) und eine eigene, leere
 * SQLite-Datei (`aufbau/`). Innerhalb einer Datei laufen die Tests nacheinander.
 * (Bis 2026-11-30 stand `--no-file-parallelism` im npm-Skript.)
 */
export default defineConfig({
  test: {
    globalSetup: ['src/__tests__/aufbau/lauf.ts'],
    setupFiles: ['src/__tests__/aufbau/datenbank.ts'],
    // Die Tests brauchen einzeln höchstens gut 2 s; unter Last (paralleler Build, Bilder in mehreren
    // Workern) reichten die üblichen 5 s nicht immer.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/__tests__/**', 'src/**/*.test.ts', 'src/index.ts'],
      reporter: ['text-summary', 'json-summary'],
      // Untergrenzen knapp unter dem Stand vom 2026-11-12 (vitest 5, Node 26:
      // Zeilen 90 %, Anweisungen 86 %, Funktionen 89 %, Zweige 74 %). Sie
      // fangen einen Einbruch ab, kein Ziel: Wer Code ohne Tests ergänzt,
      // merkt es im `quality`-Job.
      thresholds: { lines: 88, statements: 85, functions: 87, branches: 73 },
    },
  },
});
