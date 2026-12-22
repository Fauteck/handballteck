/**
 * Was nach jedem Abruf hinausgeht: die Meldungen des Bots und der Push der Seite.
 *
 * PRF-3-101: Beide laufen gleichzeitig und sind einzeln abgesichert. Vorher wartete der Push
 * auf den Bot: Antwortete Telegram nicht, kam er Minuten zu spät, und ein Fehler im Bot-Lauf
 * ließ ihn ganz ausfallen.
 */
import { pushHandballBot, type HandballBotPushResult } from './handballBotPush';
import { pushHandballSite, type SitePushResult } from './handballSitePush';
import { serviceLog } from './serviceLogger';

const NICHTS = { messages: 0, recipients: 0 };

async function abgesichert<T>(wer: string, lauf: () => Promise<T>, sonst: T): Promise<T> {
  try {
    return await lauf();
  } catch (err) {
    serviceLog.error({ err: err instanceof Error ? err.message : String(err) }, `[sync] ${wer} gescheitert`);
    return sonst;
  }
}

export async function meldungenVersenden(
  botLauf: () => Promise<HandballBotPushResult> = () => pushHandballBot(),
  seitenLauf: () => Promise<SitePushResult> = () => pushHandballSite(),
): Promise<{ bot: HandballBotPushResult; site: SitePushResult }> {
  const seite = () => abgesichert('Push der Seite', seitenLauf, NICHTS);
  const [bot, site] = await Promise.all([abgesichert('Versand des Bots', botLauf, { ...NICHTS, fetches: 0 }), seite()]);
  if (!bot.halbzeitNeu) return { bot, site };
  // Ohne Live-Takt holt der Bot den Halbzeitstand; der gleichzeitige Push kannte ihn noch nicht.
  const nachtrag = await seite();
  return { bot, site: { messages: site.messages + nachtrag.messages, recipients: site.recipients + nachtrag.recipients } };
}
