/**
 * Backoff für den Abruf von handball.net: Zustand im Speicher, je Schlüssel
 * (`consecutiveFailures`, `nextAllowedAt`, `lastSuccessAt`).
 *
 * Zweck: Ist die Quelle nicht erreichbar, überspringt der Takt Läufe (kein
 * Hämmern) und drosselt das Log (WARN bis zur Schwelle, danach ERROR), statt
 * jeden Takt eine aussichtslose Anfrage und dieselbe Fehlerzeile zu erzeugen.
 * Fehler-Klassifikation, Log-Text und Meldung an den Betreiber bleiben beim
 * Aufrufer (`handballTeam.ts`).
 */

export const AUTH_BACKOFF_MS = 30 * 60 * 1000;
export const TRANSIENT_BACKOFF_MS = 10 * 60 * 1000;
/**
 * Die Pause nach einem vorübergehenden Fehler wächst mit der Serie: 1, 2, 5, dann
 * 10 Minuten. Ein einzelnes Zucken der Leitung kostet so eine Minute statt zehn —
 * im Live-Takt der Unterschied zwischen einem verpassten Abruf und einer verpassten
 * Viertelstunde Spiel. Wer länger ausfällt, wird wie bisher alle zehn Minuten gefragt.
 */
export const TRANSIENT_BACKOFF_STUFEN_MS = [1, 2, 5, 10].map(min => min * 60 * 1000);

/** `bisher`: wie viele Fehler in Folge es vor diesem schon gab. */
export function transientBackoffMs(bisher: number): number {
  return TRANSIENT_BACKOFF_STUFEN_MS[Math.min(Math.max(0, bisher), TRANSIENT_BACKOFF_STUFEN_MS.length - 1)]!;
}
export const DEFAULT_LOG_THRESHOLD = 3;

interface BackoffState {
  consecutiveFailures: number;
  nextAllowedAt: number | null;
  lastSuccessAt: number | null;
}

export interface BackoffSnapshot {
  consecutiveFailures: number;
  nextAllowedAt: number | null;
  lastSuccessAt: number | null;
}

/**
 * Benannte Backoff-Instanzen: `/healthz` und die Einstellungsseite lesen
 * Fehler-Serie und Backoff-Fenster hier ab (`getBackoffSnapshot`), ohne dass
 * `handballTeam.ts` dafür eine eigene Funktion exportiert.
 */
const registry = new Map<string, KeyedBackoff>();

export function getBackoffSnapshot(name: string, key: string): BackoffSnapshot | null {
  return registry.get(name)?.snapshot(key) ?? null;
}

export class KeyedBackoff {
  private readonly states = new Map<string, BackoffState>();

  constructor(
    private readonly logThreshold: number = DEFAULT_LOG_THRESHOLD,
    registryName?: string,
  ) {
    if (registryName) registry.set(registryName, this);
  }

  /** Momentaufnahme für Status-Anzeigen — `null`, wenn der Key nie lief. */
  snapshot(key: string): BackoffSnapshot | null {
    const s = this.states.get(key);
    return s ? { ...s } : null;
  }

  private stateFor(key: string): BackoffState {
    let s = this.states.get(key);
    if (!s) {
      s = { consecutiveFailures: 0, nextAllowedAt: null, lastSuccessAt: null };
      this.states.set(key, s);
    }
    return s;
  }

  /** > 0 ⇒ noch im Backoff-Fenster: der Caller soll diesen Zyklus überspringen. */
  remainingBackoffMs(key: string, now: number = Date.now()): number {
    const s = this.stateFor(key);
    if (s.nextAllowedAt === null || now >= s.nextAllowedAt) return 0;
    return s.nextAllowedAt - now;
  }

  /** Nur das Backoff-Fenster aufheben — kein Erfolg: Fehlerzähler und letzter Erfolg bleiben. */
  clearBackoff(key: string): void {
    this.stateFor(key).nextAllowedAt = null;
  }

  /** Erfolg: Fehlerzähler und Backoff-Fenster zurücksetzen. */
  recordSuccess(key: string, now: number = Date.now()): void {
    const s = this.stateFor(key);
    s.consecutiveFailures = 0;
    s.nextAllowedAt = null;
    s.lastSuccessAt = now;
  }

  /**
   * Fehler registrieren: Fehlerzähler erhöhen und das Backoff-Fenster auf
   * `now + backoffMs` setzen (`backoffMs = 0` ⇒ zählen, aber nicht aussperren). Liefert
   * den neuen Zählerstand und ob die Log-Schwelle erreicht ist (WARN → ERROR).
   */
  recordFailure(
    key: string,
    backoffMs: number,
    now: number = Date.now(),
  ): { consecutiveFailures: number; logAsError: boolean } {
    const s = this.stateFor(key);
    s.consecutiveFailures++;
    s.nextAllowedAt = now + backoffMs;
    return {
      consecutiveFailures: s.consecutiveFailures,
      logAsError: s.consecutiveFailures >= this.logThreshold,
    };
  }

  /** Test-Hook: gesamten Zustand löschen. */
  reset(): void {
    this.states.clear();
  }
}
