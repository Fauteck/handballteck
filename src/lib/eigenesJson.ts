/**
 * JSON, das dieser Dienst selbst gespeichert hat, wieder lesen (ARC-3-357). Unlesbar ist es nur bei
 * einem Schaden: Dann gilt null, und das Log nennt die Stelle, je Prozess einmal.
 */
import { serviceLog } from './serviceLogger';

const gemeldet = new Set<string>();

export function eigenesJson<T>(text: string | null, stelle: string): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    if (!gemeldet.has(stelle)) {
      gemeldet.add(stelle);
      serviceLog.warn({ stelle }, '[db] Gespeicherte Daten sind unlesbar');
    }
    return null;
  }
}
