/**
 * Eine Runde fälliger Bot-Meldungen und wann sie abbricht (PRF-3-101).
 *
 * Der Bot schreibt jeden Chat einzeln an. Antwortet Telegram nicht, läuft jeder Chat in
 * seine Fristen, und mit ihm wartet der Takt: Niemand holt mehr Spielstände. Deshalb endet
 * die Runde nach zwei Netzwerkfehlern in Folge. Was noch niemand versucht hat, geht nicht
 * verloren: Meldungen ohne Merker findet der nächste Takt wieder, die angefangene Meldung
 * bekommt der Rest der Chats über `nachsenden` (`handballBotZustellung.ts`).
 */
import { TelegramApiError } from './telegramClient';

const NETZFEHLER_MAX = 2;

/** Ob Telegram gar nicht geantwortet hat (Zeitüberschreitung, keine Verbindung) — anders als eine Ablehnung. */
export function istNetzfehler(err: unknown): boolean {
  return err instanceof TelegramApiError && err.status === null;
}

export class VersandAbgebrochen extends Error {
  constructor() { super('Telegram antwortet nicht — Runde abgebrochen'); this.name = 'VersandAbgebrochen'; }
}

export class Versandrunde {
  private netzfehler = 0;

  gelungen(): void { this.netzfehler = 0; }

  /** Eine Ablehnung (4xx, 5xx) ist eine Antwort und setzt den Zähler zurück. */
  gescheitert(err: unknown): void { this.netzfehler = istNetzfehler(err) ? this.netzfehler + 1 : 0; }

  get abgebrochen(): boolean { return this.netzfehler >= NETZFEHLER_MAX; }

  /** Nach jedem Chat: wirft `VersandAbgebrochen`, wenn die Runde enden soll. */
  pruefen(): void { if (this.abgebrochen) throw new VersandAbgebrochen(); }
}
