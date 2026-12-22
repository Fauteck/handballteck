/**
 * Eine Runde fälliger Bot-Meldungen und wann sie abbricht (PRF-3-101).
 *
 * Der Bot schreibt jeden Chat einzeln an. Antwortet Telegram nicht, läuft jeder Chat in
 * seine Fristen, und mit ihm wartet der Takt: Niemand holt mehr Spielstände. Deshalb endet
 * die Runde nach zwei Netzwerkfehlern in Folge oder wenn langsame Antworten zusammen eine
 * halbe Minute gekostet haben. Zügige Antworten zählen nicht: Viele Chats sind kein Fehler. Was noch niemand versucht hat, geht nicht
 * verloren: Meldungen ohne Merker findet der nächste Takt wieder, die angefangene Meldung
 * bekommt der Rest der Chats über `nachsenden` (`handballBotZustellung.ts`).
 */
import { TelegramApiError } from './telegramClient';

const NETZFEHLER_MAX = 2;
const LANGSAM_AB_MS = 5000;
const VERLUST_MAX_MS = 30_000;

/** Ob Telegram gar nicht geantwortet hat (Zeitüberschreitung, keine Verbindung) — anders als eine Ablehnung. */
export function istNetzfehler(err: unknown): boolean {
  return err instanceof TelegramApiError && err.status === null;
}

/** Ob die Nachricht sicher nicht angekommen ist; nach einer Zeitüberschreitung weiß das niemand. */
export function nieAngekommen(err: unknown): boolean {
  return err instanceof TelegramApiError && err.nichtZugestellt;
}

/** Führt den nächsten Teil einer mehrteiligen Meldung aus: Der Anfang ist da, also darf sie nicht als Ganzes noch einmal kommen. */
export async function alsFortsetzung<T>(teil: () => Promise<T>): Promise<T> {
  try {
    return await teil();
  } catch (err) {
    if (err instanceof TelegramApiError) err.nichtZugestellt = false;
    throw err;
  }
}

export class VersandAbgebrochen extends Error {
  constructor() { super('Telegram antwortet nicht — Runde abgebrochen'); this.name = 'VersandAbgebrochen'; }
}

export class Versandrunde {
  private netzfehler = 0;
  private verloren = 0;
  private seit = Date.now();

  /** Vor jedem Aufruf an Telegram. */
  start(): void { this.seit = Date.now(); }

  private messen(): void {
    const dauer = Date.now() - this.seit;
    if (dauer >= LANGSAM_AB_MS) this.verloren += dauer;
    this.seit = Date.now();
  }

  gelungen(): void { this.messen(); this.netzfehler = 0; }

  /** Eine Ablehnung (4xx, 5xx) ist eine Antwort und setzt den Zähler zurück. */
  gescheitert(err: unknown): void { this.messen(); this.netzfehler = istNetzfehler(err) ? this.netzfehler + 1 : 0; }

  get abgebrochen(): boolean { return this.netzfehler >= NETZFEHLER_MAX || this.verloren >= VERLUST_MAX_MS; }

  /** Nach jedem Chat: wirft `VersandAbgebrochen`, wenn die Runde enden soll. */
  pruefen(): void { if (this.abgebrochen) throw new VersandAbgebrochen(); }
}
