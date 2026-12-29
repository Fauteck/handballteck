/**
 * Wie der Bot nach draußen spricht: die Schnittstelle `HandballBotDeps` (in Tests durch
 * Attrappen ersetzt) und ihre Standard-Umsetzung über `telegramClient.ts` — Text in
 * Stücken, Bilder mit Wiederverwendung der `file_id`, Alben, Standort, Reaktionen.
 *
 * Aus `handballBot.ts` gelöst; dort bleiben die Befehle und der Empfang der Updates.
 */
import { sendMessage, sendPhotoBytes, sendAnimationBytes, sendFileIdAgain, sendDocument, setMessageReaction, answerCallbackQuery, TelegramApiError, sendChatAction, sendVenue, answerInlineQuery, sendMediaGroupPhotos, getMe, type InlineKeyboard, type ChatAction, type InlineQueryResultPhoto, type AnswerInlineQueryOptions, type TelegramMessage } from './telegramClient';
import { getHandballBotToken } from './handballBotBasis';
import { alsFortsetzung, istNetzfehler, type Versandrunde } from './handballBotRunde';

/** Telegrams Obergrenze für eine Bildunterschrift, mit Luft für Entities. */
export const CAPTION_MAX_CHARS = 1000;

/** Was eine Zustellung außer Text und Knöpfen tragen kann. */
export interface SendExtras {
  /** Nachrichten-Effekt (🎉 zum Sieg) — nur in privaten Chats. */
  effectId?: string;
}

/** Ein Ort als Karte — die Halle. */
export interface HandballVenue {
  latitude: number;
  longitude: number;
  title: string;
  address: string;
}

export interface HandballBotDeps {
  /** Eine Nachricht, optional mit Knöpfen darunter; gibt die Nachrichten-ID zurück, wenn der Weg sie kennt. */
  send: (chatId: string, text: string, keyboard?: InlineKeyboard | null, extras?: SendExtras) => Promise<number | void>;
  /** Ein Bild mit Bildunterschrift; fehlt es (Tests), geht die Textfassung. */
  sendPhoto?: (chatId: string, png: Buffer, caption: string, filename?: string, keyboard?: InlineKeyboard | null, extras?: SendExtras) => Promise<number | void>;
  /** Eine Animation (GIF) mit Bildunterschrift; fehlt es, geht das Foto. */
  sendAnimation?: (chatId: string, gif: Buffer, caption: string, filename?: string, keyboard?: InlineKeyboard | null, extras?: SendExtras) => Promise<number | void>;
  /** „schickt ein Foto …" im Chat, solange gerendert wird — Beiwerk, nie abgewartet. */
  chatAction?: (chatId: string, action: ChatAction) => Promise<void>;
  /** Die Halle als Ort (`sendVenue`), still zugestellt. */
  sendVenue?: (chatId: string, venue: HandballVenue) => Promise<void>;
  /** Zwei bis zehn Bilder als ein Album; fehlt es, gehen sie einzeln. */
  sendMediaGroup?: (chatId: string, photos: Array<{ png: Buffer; filename: string; caption?: string }>) => Promise<void>;
  /** Antwort im Inline-Modus. */
  answerInline?: (inlineQueryId: string, results: InlineQueryResultPhoto[], opts: AnswerInlineQueryOptions) => Promise<void>;
  /** Eine Datei (Kalender); fehlt es, kommt der Spielplan als Text. */
  sendDocument?: (chatId: string, data: Buffer, filename: string, caption: string) => Promise<void>;
  /** Eine Emoji-Reaktion auf eine eigene Nachricht — Beiwerk, Fehler sind folgenlos. */
  react?: (chatId: string, messageId: number, emoji: string) => Promise<void>;
  /** Quittung für einen Knopfdruck, sonst dreht der Knopf minutenlang. */
  answerCallback?: (callbackId: string, text?: string) => Promise<void>;
  /** Ob Telegram überhaupt antwortet — gefragt, bevor nach einer abgebrochenen Runde wieder verteilt wird. */
  erreichbar?: () => Promise<boolean>;
  /** Die laufende Runde fälliger Meldungen; fehlt bei Antworten und `/rundruf`. */
  runde?: Versandrunde;
}

/** Telegrams Obergrenze je Nachricht; etwas Luft für Entities. */
const TELEGRAM_MAX_CHARS = 4000;

/** Der harte Schnitt, zurückgesetzt vor eine angefangene Entity („&amp;“) oder ein halbes Emoji. */
function hartVor(text: string, max: number): number {
  const und = text.lastIndexOf('&', max - 1);
  const schnitt = und > max - 10 && !text.slice(und, max).includes(';') ? und : max;
  return /[\uD800-\uDBFF]/.test(text.charAt(schnitt - 1)) ? schnitt - 1 : schnitt;
}

/**
 * Eine zu lange Nachricht in Teile schneiden — an Absätzen, sonst an Zeilen,
 * damit kein HTML-Tag zerreißt. Telegram lehnt über 4096 Zeichen ab, und
 * ein abgelehnter Befehl war bis zum 26.09.2026 ein Befehl ohne Antwort.
 */
export function stuecke(text: string, max = TELEGRAM_MAX_CHARS): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let schnitt = rest.lastIndexOf('\n\n', max);
    if (schnitt < max / 2) schnitt = rest.lastIndexOf('\n', max);
    if (schnitt < max / 2) schnitt = rest.lastIndexOf(' ', max);
    if (schnitt < max / 2) schnitt = hartVor(rest, max);
    out.push(rest.slice(0, schnitt));
    rest = rest.slice(schnitt).replace(/^(\n+| )/, '');
  }
  if (rest) out.push(rest);
  return out;
}

async function defaultSend(chatId: string, text: string, keyboard: InlineKeyboard | null = null, extras: SendExtras = {}): Promise<number | void> {
  const token = getHandballBotToken();
  if (!token) return;
  const teile = stuecke(text);
  let letzte: number | void = undefined;
  for (const [i, teil] of teile.entries()) {
    // Die Knöpfe unter den letzten Teil — bei einer gestückelten Nachricht gehören sie ans Ende; der Effekt an den ersten.
    const senden = () => sendMessage(token, { chatId, text: teil, keyboard: i === teile.length - 1 ? keyboard : null, messageEffectId: i === 0 ? extras.effectId : undefined });
    const msg = await (i === 0 ? senden() : alsFortsetzung(senden));
    letzte = msg?.message_id;
  }
  return letzte;
}

/**
 * PRF-2-004: Die `file_id` je hochgeladenem Bild. Ein Rundruf schickte
 * dasselbe PNG oder GIF (100 KB bis 1 MB) an jeden Chat neu hoch — bei 300
 * Chats bis zu 300 MB je Endstand. Jetzt geht es einmal hoch, danach nur die
 * `file_id`. Schlüssel ist das Buffer-Objekt: Der Bild-Zwischenspeicher gibt
 * für dasselbe Bild dasselbe zurück, und mit ihm fällt der Eintrag weg.
 */
const hochgeladen = new WeakMap<Buffer, string>();

async function mitWiederverwendung(art: 'photo' | 'animation', bild: Buffer, chatId: string, caption: string, keyboard: InlineKeyboard | null, extras: SendExtras, hochladen: () => Promise<TelegramMessage>): Promise<number | void> {
  const token = getHandballBotToken();
  if (!token) return;
  const fileId = hochgeladen.get(bild);
  if (fileId) {
    try {
      return (await sendFileIdAgain(token, art, fileId, { chatId, caption, keyboard, messageEffectId: extras.effectId })).message_id;
    } catch (err) {
      // Eine abgelehnte `file_id` heißt: neu hochladen. Alles andere (403, Chat weg) gilt wie beim Hochladen.
      if (!(err instanceof TelegramApiError) || err.status !== 400 || CHAT_WEG.test(err.message)) throw err;
      hochgeladen.delete(bild);
    }
  }
  const msg = await hochladen();
  const neu = art === 'photo' ? msg?.photo?.at(-1)?.file_id : msg?.animation?.file_id ?? msg?.document?.file_id;
  if (neu) hochgeladen.set(bild, neu);
  return msg?.message_id;
}

async function defaultSendPhoto(chatId: string, png: Buffer, caption: string, filename = 'bild.png', keyboard: InlineKeyboard | null = null, extras: SendExtras = {}): Promise<number | void> {
  return mitWiederverwendung('photo', png, chatId, caption, keyboard, extras,
    () => sendPhotoBytes(getHandballBotToken()!, { chatId, data: png, filename, contentType: 'image/png', caption, keyboard, messageEffectId: extras.effectId }));
}

async function defaultSendAnimation(chatId: string, gif: Buffer, caption: string, filename = 'bild.gif', keyboard: InlineKeyboard | null = null, extras: SendExtras = {}): Promise<number | void> {
  return mitWiederverwendung('animation', gif, chatId, caption, keyboard, extras,
    () => sendAnimationBytes(getHandballBotToken()!, { chatId, data: gif, filename, contentType: 'image/gif', caption, keyboard, messageEffectId: extras.effectId }));
}

/** Nur für Tests: die Standard-Sender für Foto und Animation. */
export const __defaultSendersForTests = { sendPhoto: defaultSendPhoto, sendAnimation: defaultSendAnimation };

async function defaultSendMediaGroup(chatId: string, photos: Array<{ png: Buffer; filename: string; caption?: string }>): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await sendMediaGroupPhotos(token, chatId, photos.map(p => ({ data: p.png, filename: p.filename, contentType: 'image/png', caption: p.caption })));
}

async function defaultChatAction(chatId: string, action: ChatAction): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await sendChatAction(token, chatId, action);
}

async function defaultSendVenue(chatId: string, venue: HandballVenue): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await sendVenue(token, { chatId, ...venue, silent: true });
}

async function defaultAnswerInline(inlineQueryId: string, results: InlineQueryResultPhoto[], opts: AnswerInlineQueryOptions): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await answerInlineQuery(token, inlineQueryId, results, opts);
}

async function defaultSendDocument(chatId: string, data: Buffer, filename: string, caption: string): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await sendDocument(token, { chatId, data, filename, contentType: 'text/calendar', caption });
}

async function defaultReact(chatId: string, messageId: number, emoji: string): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await setMessageReaction(token, chatId, messageId, emoji);
}

async function defaultAnswerCallback(callbackId: string, text?: string): Promise<void> {
  const token = getHandballBotToken();
  if (!token) return;
  await answerCallbackQuery(token, callbackId, text);
}

async function defaultErreichbar(): Promise<boolean> {
  const token = getHandballBotToken();
  if (!token) return false;
  try { await getMe(token); return true; } catch (err) { return !istNetzfehler(err); }
}

export const DEFAULT_DEPS: HandballBotDeps = {
  send: defaultSend, sendPhoto: defaultSendPhoto, sendAnimation: defaultSendAnimation, sendDocument: defaultSendDocument, react: defaultReact, answerCallback: defaultAnswerCallback,
  chatAction: defaultChatAction, sendVenue: defaultSendVenue, answerInline: defaultAnswerInline, sendMediaGroup: defaultSendMediaGroup,
  erreichbar: defaultErreichbar,
};

/**
 * Die Anzeige „schickt ein Foto …" / „schreibt …" — abgeschickt, nicht
 * abgewartet, und kein Fehler kommt durch: Sie ist eine Höflichkeit, und
 * das Bild darf nicht auf sie warten. Nur bei Antworten an **einen** Chat;
 * Rundrufe und Meldungen an viele bekommen keine (ein Aufruf je Chat für
 * eine Anzeige, die niemand sieht, bevor die Nachricht da ist).
 */
export function zeigeAktivitaet(chatId: string, action: ChatAction, deps: HandballBotDeps): void {
  try {
    const p = deps.chatAction?.(chatId, action);
    if (p) p.catch(() => { /* Beiwerk */ });
  } catch { /* Beiwerk */ }
}

/** Telegram-Meldungen, die heißen: Dieser Chat ist weg — nie wiederholen. */
export const CHAT_WEG = /chat not found|kicked|deactivated/i;
