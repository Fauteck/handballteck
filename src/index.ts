/**
 * Einstieg: Migrationen, Server, Bot-Registrierung, der Takt des Abrufs.
 *
 * Der Takt ist ein einfacher Zeitgeber: ein Job,
 * keine Laufhistorie in einer Tabelle — was der Lauf tat, steht im Log und
 * auf der Einstellungsseite. Ein Lauf, der noch läuft, wird nicht überholt.
 */
import { runMigrations } from './db/migrate';
import { buildServer } from './server';
import { port, teamIds, publicUrl, adminPort, adminPassword, ADMIN_PASSWORD_MIN } from './config';
import { beiAenderung, setzeSyncAktion } from './lib/settingsStore';
import { syncHandballTeams, naechsterAbstandMs, abrufsperrenAufheben } from './lib/handballTeam';
import { handballOverview, spieldauerAbgleichen } from './lib/handballSicht';
import { clubdeskHolen, clubdeskFaelligMachen } from './lib/clubdesk';
import { registerHandballBotAtBoot, refreshHandballWebhookInfo, refreshHandballAdminMenu, holeBotNamenNach } from './lib/handballBotBasis';
import { pflegeHandballBotBeschreibung } from './lib/handballBotBeschreibung';
import { meldungenVersenden } from './lib/versand';
import { serviceLog } from './lib/serviceLogger';
import { meldeBetreiber } from './lib/alerts';

/** Wie lange nach dem Start der erste Lauf wartet — der Server soll erst antworten. */
const STARTUP_DELAY_MS = 20_000;

/**
 * Wie lange das Herunterfahren auf einen laufenden Takt wartet. Der Bot merkt eine
 * Meldung, bevor er sie verteilt; bräche der Prozess mitten im Versand ab, bekäme
 * der Rest der Abonnenten sie nie. Unter `stop_grace_period` der Compose (30 s).
 */
const HERUNTERFAHREN_WARTET_MS = 25_000;

let laeuft = false;
/** Der gerade laufende Takt — darauf wartet das Herunterfahren. */
let laufenderTakt: Promise<void> | null = null;

/** Eine geänderte Spieldauer hebt die SEQUENCE der Kalendertermine; scheitert das, läuft der Dienst weiter. */
function kalenderdauerPruefen(): void {
  try { spieldauerAbgleichen(); } catch (err) {
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[kalender] Spieldauer nicht abgeglichen');
  }
}

/** `vonHand`: der Knopf der Einstellungsseite — er fragt auch im Backoff nach (PRF-2-006). */
export function einTakt(vonHand = false): Promise<void> {
  if (laeuft) return Promise.resolve();
  laeuft = true;
  const lauf = taktLauf(vonHand).finally(() => { laeuft = false; laufenderTakt = null; });
  laufenderTakt = lauf;
  return lauf;
}

async function taktLauf(vonHand: boolean): Promise<void> {
  try {
    const result = await syncHandballTeams(vonHand);
    if (result.status === 'not_configured') { serviceLog.warn('[sync] Keine Mannschaft eingetragen (TEAM_IDS)'); return; }
    kalenderdauerPruefen();
    // ARC-2-102: Verteilt wird auch nach einem gescheiterten Abruf. Bot und Push lesen die Datenbank —
    // eine Ankündigung in einer Stunde hängt nicht daran, ob handball.net gerade antwortet.
    const { bot, site } = await meldungenVersenden();
    // Antwortet Telegram gerade nicht, wartet auch die Pflege des Bots auf den nächsten Takt.
    if (!bot.abgebrochen) {
      try { await pflegeHandballBotBeschreibung(); } catch (err) {
        serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[bot] Beschreibung nicht gesetzt');
      }
      await refreshHandballWebhookInfo();
      await holeBotNamenNach();
    }
    // Fotos der Vereinsseite — einmal am Tag, nach bestem Bemühen; ohne CLUBDESK_URL nichts.
    try {
      const sicht = handballOverview();
      const fotos = await clubdeskHolen(new Map(sicht.teams.map(t => [t.team_id, t.label])), false, Date.now(), new Map(sicht.teams.map(t => [t.team_id, t.group])));
      if (fotos.status === 'ok') serviceLog.info({ geladen: fotos.geladen }, '[clubdesk] Fotos abgeglichen');
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[clubdesk] Abruf gescheitert');
    }
    serviceLog.info({ abruf: result.status, teams: result.teams, fetched: result.fetched + bot.fetches, bot: bot.recipients, site: site.recipients }, '[sync] Lauf beendet');
  } catch (err) {
    serviceLog.error({ err: err instanceof Error ? err.message : String(err) }, '[sync] Lauf gescheitert');
  }
}

/**
 * Was niemand abgefangen hat. Ohne diese Handler beendete Node den Prozess mit einer
 * Zeile auf stderr — am Log-Format vorbei und ohne Meldung an den Betreiber. Ein
 * verworfenes Versprechen lässt den Dienst weiterlaufen (die Anfrage oder der Takt ist
 * verloren, der Rest nicht); nach einer Ausnahme ist der Zustand unklar, dann endet der
 * Prozess und Docker startet ihn neu.
 */
function fangeUnerwartetes(): void {
  const text = (err: unknown) => (err instanceof Error ? (err.stack ?? err.message) : String(err));
  const kurz = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);
  process.on('unhandledRejection', reason => {
    serviceLog.error({ err: text(reason) }, '[prozess] Unbehandelte Ablehnung');
    void meldeBetreiber('prozess:ablehnung', 'Handballteck', `Unerwarteter Fehler: ${kurz(reason)}`).catch(() => undefined);
  });
  process.on('uncaughtException', err => {
    serviceLog.error({ err: text(err) }, '[prozess] Unbehandelte Ausnahme — der Dienst startet neu');
    const ende = () => process.exit(1);
    // Die Meldung darf den Neustart nicht aufhalten.
    setTimeout(ende, 3000).unref();
    void meldeBetreiber('prozess:ausnahme', 'Handballteck', `Neustart nach unerwartetem Fehler: ${kurz(err)}`).catch(() => undefined).then(ende);
  });
}

async function main(): Promise<void> {
  fangeUnerwartetes();
  const neu = runMigrations();
  kalenderdauerPruefen();
  const fastify = await buildServer();
  if (neu.length > 0) fastify.log.info(`Migrationen angewendet: ${neu.join(', ')}`);

  // Einstellungsseite: ein Lauf auf Knopfdruck, und nach Änderungen an Mannschaften oder Quellen sofort.
  setzeSyncAktion(() => einTakt(true));
  beiAenderung(keys => {
    // Label und Bereich bestimmen, wie lange ein Spiel im Kalender dauert.
    kalenderdauerPruefen();
    // Eine geänderte Foto-Freigabe soll nicht bis zum nächsten Tagesabruf der Vereinsseite warten.
    const fotos = keys.some(k => ['CLUBDESK_URL', 'CLUBDESK_TEAMS', 'SITE_PHOTOS'].includes(k));
    if (fotos) clubdeskFaelligMachen();
    // Eine berichtigte Team-ID soll nicht auf das Ende der Pause warten, die die falsche ausgelöst hat.
    if (keys.includes('TEAM_IDS')) abrufsperrenAufheben();
    // Das Befehlsmenü der Admin-Chats folgt der Einstellung sofort, nicht erst nach einem Neustart.
    if (keys.includes('TELEGRAM_ADMIN_CHAT_IDS')) {
      void refreshHandballAdminMenu().catch((err: unknown) => fastify.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'Admin-Menü nicht aktualisiert'));
    }
    if (fotos || keys.some(k => ['TEAM_IDS', 'CLUB_TEAM_IDS', 'CLUB_NAME'].includes(k))) void einTakt();
  });
  if (!adminPassword()) {
    if (process.env.ADMIN_PASSWORD) fastify.log.warn(`ADMIN_PASSWORD hat weniger als ${ADMIN_PASSWORD_MIN} Zeichen — die Einstellungsseite bleibt aus.`);
  }
  await fastify.listen({ port: port(), host: '0.0.0.0' });
  const adminAnschluss = adminPort();
  let adminServer: Awaited<ReturnType<typeof buildServer>> | null = null;
  if (adminAnschluss !== null && adminPassword()) {
    adminServer = await buildServer({ adminOnly: true });
    await adminServer.listen({ port: adminAnschluss, host: '0.0.0.0' });
    fastify.log.info(`Einstellungsseite auf Anschluss ${adminAnschluss} (nicht öffentlich)`);
  } else if (adminPassword()) {
    fastify.log.info('Einstellungsseite unter /settings');
  }
  fastify.log.info(`Handballteck läuft — ${teamIds().length} Mannschaft(en), erreichbar unter ${publicUrl()}`);

  void registerHandballBotAtBoot()
    .then(r => {
      if (r.status === 'registered') fastify.log.info(`Telegram-Bot registriert (${new URL(r.url).host}${r.username ? `, @${r.username}` : ''})`);
      else fastify.log.info(`Telegram-Bot nicht registriert: ${r.reason}`);
    })
    .catch(err => fastify.log.error({ err: err instanceof Error ? err.message : String(err) }, 'Telegram-Bot konnte nicht registriert werden'));

  let shuttingDown = false;
  let taktTimer: NodeJS.Timeout | null = null;
  const planen = () => {
    taktTimer = setTimeout(() => { void einTakt().finally(() => { if (!shuttingDown) planen(); }); }, naechsterAbstandMs());
  };
  const start = setTimeout(() => { void einTakt().finally(() => { if (!shuttingDown) planen(); }); }, STARTUP_DELAY_MS);

  const stop = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    fastify.log.info(`${signal} — fahre herunter`);
    if (taktTimer) clearTimeout(taktTimer);
    clearTimeout(start);
    if (laufenderTakt) {
      fastify.log.info('Ein Takt läuft noch — warte auf sein Ende');
      let frist: NodeJS.Timeout | undefined;
      const abgelaufen = new Promise<'frist'>(resolve => { frist = setTimeout(() => resolve('frist'), HERUNTERFAHREN_WARTET_MS); });
      const ausgang = await Promise.race([laufenderTakt.then(() => 'fertig' as const), abgelaufen]);
      clearTimeout(frist);
      if (ausgang === 'frist') fastify.log.warn(`Der Takt war nach ${HERUNTERFAHREN_WARTET_MS / 1000} s nicht fertig — fahre trotzdem herunter`);
    }
    await fastify.close();
    if (adminServer) await adminServer.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => { void stop('SIGTERM'); });
  process.on('SIGINT', () => { void stop('SIGINT'); });
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
