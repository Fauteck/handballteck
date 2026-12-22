/**
 * Zustellung an die Abonnenten: wer eine Meldung bekommt, das Verteilen als Text oder
 * Bild, das Protokoll der Zustellungen und die Merker „schon geschickt“. Ein Chat, den
 * es nicht mehr gibt, wird dabei ausgetragen.
 *
 * Aus `handballBot.ts` gelöst; gebraucht von den Befehlen (`/rundruf`) und den Runden
 * in `handballBotPush.ts`.
 */
import { eq, lt, notLike } from 'drizzle-orm';
import { db } from '../db';
import { handball_bot_sent, handball_bot_delivery } from '../db/schema';
import { TelegramApiError, type InlineKeyboard } from './telegramClient';
import { serviceLog } from './serviceLogger';
import { listSubscribers, unsubscribe, type HandballSubscriber, verfolgt, type Zustellung } from './handballBotBasis';
import { CAPTION_MAX_CHARS, SendExtras, HandballBotDeps, CHAT_WEG } from './handballBotSenden';
import { alsFortsetzung, istNetzfehler, nieAngekommen, type Versandrunde } from './handballBotRunde';

export function merke(id: string): void {
  db.insert(handball_bot_sent).values({ id, sent_at: new Date().toISOString() }).onConflictDoNothing().run();
}

/** Der Merker war verfrüht: Die Nachricht kam sicher nicht an. */
export function vergiss(id: string): void {
  db.delete(handball_bot_sent).where(eq(handball_bot_sent.id, id)).run();
}

/**
 * An alle Abonnenten. Wer den Bot blockiert hat (403), fliegt aus der Liste —
 * sonst kostet jede Meldung einen Fehlversuch mehr, für immer.
 */
type Empfaenger = (abo: HandballSubscriber) => boolean;

/** Alle; und nur die, die alles wollen — Ankündigung, Aufstellung und Halbzeit gehen nicht an „nur Ergebnisse". */
export const ALLE: Empfaenger = () => true;

export const NUR_ALLES: Empfaenger = abo => abo.mode === 'all';

/** Dazu die Auswahl aus `/teams`: eine Meldung zu einer Mannschaft geht nur an die, die sie verfolgen. */
export const fuerTeam = (teamId: string, wer: Empfaenger): Empfaenger => abo => wer(abo) && verfolgt(abo, teamId);

/** Was der Bot von sich aus schickt — der Schlüssel im Zustell-Protokoll. */
type Meldungsart = 'ankuendigung' | 'aufstellung' | 'halbzeit' | 'endstand' | 'bericht' | 'aenderung' | 'rundruf' | 'saison';

/** Aufbewahrung des Zustell-Protokolls. */
const DELIVERY_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

/** Wie lange die Merker der Bot-Meldungen bleiben (PRF-4-001). */
const MERKER_KEEP_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Eine Zustellung protokollieren, gelungen oder nicht — `/status` zählt
 * daraus. Bei einem Fehlschlag die Telegram-Meldung, gekürzt.
 */
export function protokolliere(chatId: string, art: Meldungsart, ok: boolean, err?: unknown): void {
  const detail = ok ? null : (err instanceof Error ? err.message : String(err)).slice(0, 160);
  db.insert(handball_bot_delivery).values({ chat_id: chatId, kind: art, ok: ok ? 1 : 0, detail, sent_at: new Date().toISOString() }).run();
}

export function protokollAufraeumen(now: Date): void {
  db.delete(handball_bot_delivery).where(lt(handball_bot_delivery.sent_at, new Date(now.getTime() - DELIVERY_KEEP_MS).toISOString())).run();
  // PRF-4-001: Die Merker wuchsen ohne Ende (Chats × Spiele je Saison). Nach einem Jahr meldet keiner
  // mehr etwas — Endstände gelten 6 h, gewertete 14 Tage, Verlegungen 24 h, die Saison nur die laufende.
  db.delete(handball_bot_sent).where(lt(handball_bot_sent.sent_at, new Date(now.getTime() - MERKER_KEEP_MS).toISOString())).run();
}

/**
 * PRF-4-001: Alle Merker des Bots auf einmal — für einen Lauf von
 * `pushHandballBot`, der sonst je Spiel und Chat einzeln nachfragte. Die
 * Merker der Microsite (`site:`) gehören nicht dazu.
 */
export function merkerLaden(): Set<string> {
  return new Set(db.select({ id: handball_bot_sent.id }).from(handball_bot_sent).where(notLike(handball_bot_sent.id, 'site:%')).all().map(r => r.id));
}

export async function rundsenden(text: string, deps: HandballBotDeps, keyboard: InlineKeyboard | null, wer: Empfaenger, art: Meldungsart): Promise<number> {
  return (await anAlle(chatId => deps.send(chatId, text, keyboard), wer, art, deps.runde)).count;
}

/**
 * Ein Bild an alle, mit dem Text als Unterschrift — passt er nicht in eine,
 * folgt er als Nachricht. Scheitert das Bild, kommt der Text allein: Ein
 * Endstand ohne Bild ist besser als keiner.
 *
 * Antwortet Telegram auf eine Fassung gar nicht, kostet das bis zu einer Minute. Der Chat
 * bekommt dann gleich den Text, und die übrigen Chats bekommen diese Fassung nicht mehr.
 */
export async function rundsendenBild(png: Buffer, text: string, filename: string, deps: HandballBotDeps, keyboard: InlineKeyboard | null, wer: Empfaenger, art: Meldungsart, gif: Buffer | null = null, effekt: string | null = null): Promise<Zustellung> {
  let bewegt = deps.sendPhoto && deps.sendAnimation ? gif : null;
  let foto = deps.sendPhoto ? png : null;
  const passt = text.length <= CAPTION_MAX_CHARS;
  const caption = passt ? text : text.split('\n')[0];
  const alsText = (chatId: string) => mitEffekt(chatId, effekt, x => deps.send(chatId, text, keyboard, x));
  const alsAnimation = async (chatId: string, bild: Buffer) => {
    try {
      return await mitEffekt(chatId, effekt, x => deps.sendAnimation!(chatId, bild, caption, filename.replace(/\.png$/, '.gif'), keyboard, x));
    } catch (err) {
      if (istNetzfehler(err)) bewegt = null;
      throw err;
    }
  };
  const alsFoto = async (chatId: string, bild: Buffer) => {
    try {
      return await mitEffekt(chatId, effekt, x => deps.sendPhoto!(chatId, bild, caption, filename, keyboard, x));
    } catch (err) {
      if (istNetzfehler(err)) bewegt = foto = null;
      throw err;
    }
  };
  return anAlle(async (chatId, runde) => {
    if (!foto) return alsText(chatId);
    let id: number | void;
    try {
      // Erst die Animation; lehnt Telegram sie ab (zu groß, Format), kommt das Foto — ein 403 bleibt ein 403.
      if (bewegt) {
        try {
          id = await alsAnimation(chatId, bewegt);
        } catch (err) {
          if (istNetzfehler(err) || err instanceof TelegramApiError && (err.status === 403 || err.status === 400 && CHAT_WEG.test(err.message))) throw err;
          serviceLog.warn({ err: err instanceof Error ? err.message : String(err), chat: chatId }, '[handball-bot] Animation nicht zustellbar — Foto');
          id = await alsFoto(chatId, foto);
        }
      } else {
        id = await alsFoto(chatId, foto);
      }
    } catch (err) {
      if (err instanceof TelegramApiError && !istNetzfehler(err)) throw err;
      if (istNetzfehler(err)) runde?.gescheitert(err);
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Bild nicht zustellbar — Textfassung');
      return alsText(chatId);
    }
    if (!passt) await alsFortsetzung(async () => deps.send(chatId, text));
    return id;
  }, wer, art, deps.runde);
}

/**
 * 🎉 als Nachrichten-Effekt. Die ID ist keine dokumentierte Konstante,
 * sondern eine der Standard-Effekte, die Telegram-Clients seit Bot API 7.4
 * anbieten (🔥 5104841245755180586, 👍 5107584321108051014, 🎉 diese); sie
 * gilt als stabil, aber niemand garantiert es. Lehnt Telegram sie ab (400),
 * geht dieselbe Nachricht ohne Effekt noch einmal — der Endstand darf nie
 * an einer Verzierung scheitern.
 */
export const KONFETTI_EFFECT_ID = '5046509860389126442';

/**
 * Eine Zustellung mit Effekt — nur in privaten Chats (positive ID; Gruppen
 * lehnen Effekte ab). Ein 400 mit Effekt führt zu genau einem zweiten
 * Versuch ohne; alles andere geht unverändert an den Aufrufer.
 */
export async function mitEffekt<T>(chatId: string, effekt: string | null, sende: (extras?: SendExtras) => Promise<T>): Promise<T> {
  if (!effekt || chatId.startsWith('-')) return sende();
  try {
    return await sende({ effectId: effekt });
  } catch (err) {
    if (err instanceof TelegramApiError && err.status === 400 && !CHAT_WEG.test(err.message)) {
      serviceLog.info({ chat: chatId, err: err.message }, '[handball-bot] Effekt abgelehnt — noch einmal ohne');
      return sende();
    }
    throw err;
  }
}

/**
 * Eine gescheiterte Zustellung einordnen. 403: blockiert (Privatchat) oder
 * rausgeworfen (Gruppe). 400 „chat not found": die Gruppe ist gelöscht oder
 * zur Supergruppe geworden — dann kommt sie mit neuer ID wieder, wenn dort
 * jemand /start schickt. Beides trägt aus, sonst kostet jede Meldung für
 * immer einen Fehlversuch mehr.
 */
export function zustellungGescheitert(chatId: string, err: unknown): void {
  const weg = err instanceof TelegramApiError
    && (err.status === 403 || (err.status === 400 && CHAT_WEG.test(err.message)));
  if (weg) {
    unsubscribe(chatId);
    serviceLog.info({ chat: chatId }, '[handball-bot] Chat nicht mehr erreichbar (blockiert oder entfernt) — ausgetragen');
    return;
  }
  serviceLog.warn({ chat: chatId, err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Zustellung fehlgeschlagen');
}

type Sender = (chatId: string, runde?: Versandrunde) => Promise<number | void>;

/** Was eine abgebrochene Runde nicht mehr verteilt hat. Nur im Speicher: Nach einem Neustart ist der Rest verloren. */
interface Nachsendung { sende: Sender; wer: Empfaenger; art: Meldungsart; bis: number }
const offen: Nachsendung[] = [];

/** Danach ist die Meldung keine Nachricht mehr: Aufstellung und Halbzeit gelten nur während des Spiels. */
const nachsendefrist = (art: Meldungsart): number => (art === 'aufstellung' || art === 'halbzeit' ? 30 : 6 * 60) * 60 * 1000;

/**
 * Mit `runde` kann das Verteilen mit `VersandAbgebrochen` enden (`handballBotRunde.ts`); wer noch
 * nicht an der Reihe war, steht dann für `nachsenden` bereit, ebenso, wen die Nachricht sicher nicht
 * erreicht hat (keine Verbindung, 429). Wer nur keine Antwort bekam, nicht: Nach einer Zeitüberschreitung kann die Nachricht trotzdem angekommen sein.
 */
export async function anAlle(sende: Sender, wer: Empfaenger, art: Meldungsart, runde?: Versandrunde, bis = Date.now() + nachsendefrist(art)): Promise<Zustellung> {
  const out: Zustellung = { count: 0, sent: [] };
  const abos = listSubscribers().filter(wer);
  const nieErreicht: string[] = [];
  const aufheben = (weitere: string[] = []) => {
    const rest = new Set([...nieErreicht, ...weitere]);
    if (rest.size > 0) offen.push({ sende, wer: a => rest.has(a.chatId) && wer(a), art, bis });
  };
  for (const [i, abo] of abos.entries()) {
    runde?.start();
    try {
      const id = await sende(abo.chatId, runde);
      out.count++;
      if (typeof id === 'number') out.sent.push({ chatId: abo.chatId, messageId: id });
      protokolliere(abo.chatId, art, true);
      runde?.gelungen();
    } catch (err) {
      protokolliere(abo.chatId, art, false, err);
      zustellungGescheitert(abo.chatId, err);
      runde?.gescheitert(err);
      if (nieAngekommen(err)) nieErreicht.push(abo.chatId);
    }
    if (!runde?.abgebrochen) continue;
    aufheben(abos.slice(i + 1).map(a => a.chatId));
    runde.pruefen();
  }
  if (runde) aufheben();
  return out;
}

/** Zuerst in jeder Runde: der Rest der Chats aus der abgebrochenen davor. */
export async function nachsenden(runde: Versandrunde, jetzt = Date.now()): Promise<number> {
  let n = 0;
  // Nur, was jetzt da liegt: Was wieder scheitert, legt `anAlle` für den nächsten Takt neu ab.
  for (let uebrig = offen.length; uebrig > 0; uebrig--) {
    const o = offen.shift()!;
    if (o.bis > jetzt) n += (await anAlle(o.sende, o.wer, o.art, runde, o.bis)).count;
  }
  return n;
}

/** Nur für Tests. */
export function __resetNachsendungenForTests(): void { offen.length = 0; }
