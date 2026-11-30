import { defineConfig } from 'vitest/config';

/**
 * Die Testdateien laufen nebeneinander: Jede bekommt ihren eigenen Worker mit
 * eigenem Modul-Zustand (Token-Cache, Bot-Zustand) und legt ihre eigene
 * SQLite-Datei an. Innerhalb einer Datei laufen die Tests nacheinander.
 * (Bis 2026-11-30 stand `--no-file-parallelism` im npm-Skript.)
 */
export default defineConfig({
  test: {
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
