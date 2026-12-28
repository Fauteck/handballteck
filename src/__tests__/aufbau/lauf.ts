/**
 * Ein frischer Ordner je Testlauf für alle Testdatenbanken; am Ende ist er weg.
 *
 * Bis 2026-12-28 legte jede Testdatei ihre Datenbank unter der Prozessnummer ab und löschte
 * sie selbst. Unter Windows scheitert das Löschen einer offenen Datei: Die Reste blieben
 * liegen, und eine wiederverwendete Nummer traf auf alte Daten („UNIQUE constraint failed“).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext { testOrdner: string }
}

export default function setup(project: TestProject): () => void {
  const ordner = mkdtempSync(join(tmpdir(), 'handballteck-tests-'));
  project.provide('testOrdner', ordner);
  // Die Worker sind hier schon beendet, ihre Datenbanken also zu.
  return () => rmSync(ordner, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
