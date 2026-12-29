/**
 * Handball-Telegram-Bot (Wiki „Handball-Verfolgung (handball.net)“ §5).
 *
 * Ein eigener Bot neben dem Todoteck-Bot, und zwar aus einem Grund: Der
 * Todoteck-Bot bindet jeden Chat an ein Todoteck-Konto, weil er in dessen
 * Namen Aufgaben anlegt und Quittungen bucht. Wer die Spiele einer
 * Jugendmannschaft mitbekommen will, hat kein Konto und soll keins brauchen.
 * Dieser Bot schreibt nichts in Todoteck; er kennt nur Chats, die ihn
 * abonniert haben, und redet über öffentliche Daten von handball.net.
 *
 * **Aufgeteilt:** Dieses Modul nimmt Updates entgegen und verteilt die Befehle.
 * Konfiguration und Abonnenten stehen in `handballBotBasis.ts`, die Antworten in
 * `handballBotAntworten.ts`, Texte und Tastaturen in `handballBotTexts.ts`, die
 * Bilder in `handballBotImages.ts`, der Inline-Modus in `handballBotInline.ts`,
 * das Senden in `handballBotSenden.ts` und `handballBotZustellung.ts`, die
 * Meldungen von sich aus in `handballBotPush.ts`.
 *
 * Was er von sich aus schickt (je Spiel je einmal, Merker in
 * `handball_bot_sent`):
 * - **Ankündigung** eine Stunde vor dem Anwurf — Gegner, Halle, Anschrift.
 * - **Aufstellung** zum Anwurf — mit Namen, Torwart, Kapitän. Die
 *   Aufstellung selbst maskiert bei Jugendspielen die Namen; sie kommen aus
 *   dem Kader, zugeordnet über die Spieler-ID (nie über die Nummer, siehe
 *   `fetchRoster`). Die Liste erscheint rund zwei Minuten vor dem Anwurf,
 *   deshalb wird ab fünf Minuten davor bis eine halbe Stunde danach je Takt
 *   einmal nachgesehen.
 * - **Endstand** nach dem Abpfiff — mit Torschützen und den Knöpfen zur
 *   eigenen Spielseite und zu handball.net.
 * - Seit dem 27.09.2026 dazu: **Halbzeitstand** (aus der Torfolge, ein Blick
 *   ab Anwurf plus 27 Minuten), **Verlegungen und Absagen**
 *   (was der Abruf an einem gespeicherten Spiel geändert vorfindet), ein
 *   **Routen-Knopf** unter der Ankündigung und darin ein **Gegner-Steckbrief**
 *   (Tabellenplatz, letzte drei Ergebnisse, Hinspiel).
 *
 * Was man ihn fragen kann: /spiele, /ergebnisse, /tabelle, /kader, /spieler,
 * /saison, /live, /kalender, /erinnerung, /modus, /feedback, /hilfe,
 * /stop — und der Betreiber /status und /rundruf. In Gruppen dasselbe mit
 * `@botname`; dort abonniert `/start` die Gruppe, und Freitext bleibt
 * unbeantwortet. Unter den Meldungen liegen Inline-Knöpfe, die dieselben
 * Befehle auslösen (`cmd:<befehl>[:<argument>]` als Callback).
 *
 * Seit dem 27.09.2026 (dritte Runde): Vorlauf der Ankündigung je Chat
 * (`/erinnerung`), Modus „nur Ergebnisse" (`/modus`), Saisonbilanz,
 * Tabellenbewegung und Spieler des Spiels im Endstand, Direktvergleich im
 * Steckbrief, Spielplan als Kalenderdatei, `/live` als Zwischenstand auf
 * Nachfrage, das nächste Spiel als Karte, Tendenzpfeile in der Tabelle, eine
 * 🏆-Reaktion auf den Sieg, Rundruf und Feedback.
 *
 * Sechste Runde (27.09.2026, Telegram-Funktionen): Admin-Befehle nur im Menü
 * der Admin-Chats, „schickt ein Foto …" während ein Bild entsteht, die Halle
 * als Ort hinter `/halle` (unter der Ankündigung seit 29.11.2026 stattdessen
 * der Knopf zur Live-Seite), der Inline-Modus
 * (`@bot tab` in jedem Chat, Bilder über signierte Links), Konfetti zum Sieg
 * im Privatchat und Beschreibung/Kurzbeschreibung aus dem Stand.
 *
 * Das Token kommt aus der Umgebung (`TELEGRAM_BOT_TOKEN`): ein Instanz-Geheimnis, kein
 * Nutzer-Geheimnis, und ein Backup-Restore in eine andere Umgebung darf den
 * Webhook nicht verbiegen. Optional `TELEGRAM_INVITE_CODE`: Ist er
 * gesetzt, abonniert nur, wer `/start <code>` schickt (oder den Deep-Link
 * `t.me/<bot>?start=<code>` öffnet) — der Bot ist sonst für jeden offen, der
 * seinen Namen kennt.
 */

import { and, eq, gte } from 'drizzle-orm';
import { db } from '../db';
import { handball_bot_feedback, handball_site_subscription } from '../db/schema';
import { clubName } from '../config';
import { escapeHtml, type TelegramUpdate } from './telegramClient';
import { fetchMatchEvents, sourceTimeToUtc } from './handballNetClient';
import { backlogFor, getHandballHealth, laeuftGerade } from './handballTeam';
import { playerGames } from './handballStatistik';
import { merkeAnwurfSchaetzung, zeitzonenStand } from './handballZeitzone';
import { type HandballTeamView, handballOverview } from './handballSicht';
import { serviceLog } from './serviceLogger';
import { DATUM, ZEIT, botIdentity, datum, erinnerungTastatur, hilfeTastatur, icsKalender, modusTastatur, statusTastatur, teamsTastatur, textErgebnisse, textLive, textRekorde, textSpiele, textTeams } from './handballBotTexts';
import { listSubscribers, offeneRueckmeldungen, zustellBilanz, inlineAn, botRegistrationState, webhookZustand, handballWebhookBefund, inviteCode, subscribe, setTeams, istAbonnent, touch, unsubscribe, abonnent, DEFAULT_LEAD, LEADS, type Lead, setLead, setMode, adminChatIds, istAdmin, refreshHandballWebhookInfo, meineTeams, type Mode, __resetHandballBotBasisForTests } from './handballBotBasis';
import { HandballBotDeps, DEFAULT_DEPS, zeigeAktivitaet } from './handballBotSenden';
import { ALLE, rundsenden } from './handballBotZustellung';
import { antwortInline, inlineStandErfragen } from './handballBotInline';
import { spielerSenden, halleSenden, halbzeitTastatur, tabellenSenden, kaderAlleSenden, torjaegerAlleSenden, saisonAlleSenden, saisonkartenSenden, spieleSenden } from './handballBotAntworten';

/**
 * Die Antwort auf `/start`: wovon der Bot meldet und der nächste Schritt, mehr nicht (UXA-4-218).
 * Die Befehle stehen in `/hilfe`.
 */
function textBegruessung(teams: HandballTeamView[], neu: boolean): string {
  const wessen = teams.length > 1 ? `der Mannschaften von <b>${escapeHtml(clubName())}</b>` : `von <b>${escapeHtml(teams[0]?.name ?? clubName())}</b>`;
  const schritt = teams.length > 1
    ? neu ? 'Wähl jetzt aus, welche du verfolgst.' : 'Mit /teams änderst du deine Auswahl, alle Befehle zeigt /hilfe.'
    : 'Tipp unten auf einen Knopf, alle Befehle zeigt /hilfe.';
  return `${neu ? 'Willkommen!' : 'Du bist schon dabei.'} Ich melde dir Anwurf, Endstand und Verlegungen ${wessen}.\n\n${schritt}`;
}

function textHilfe(teams: HandballTeamView[]): string {
  const namen = teams.map(t => t.name).join(', ') || 'die eingetragene Mannschaft';
  return [
    `Ich melde die Spiele von <b>${escapeHtml(namen)}</b>: vor dem Anwurf (mit Route und Gegner-Steckbrief), die Aufstellung zum Anwurf, den Halbzeitstand, den Endstand mit Torschützen — und wenn ein Spiel verlegt oder abgesetzt wird.${teams.length > 1 ? ' Mit /teams wählst du, welche Mannschaften du verfolgst.' : ''}`,
    '',
    '/spiele — die nächsten Spiele',
    '/ergebnisse — die letzten Ergebnisse',
    '/tabelle — die aktuelle Tabelle',
    '/kader — der Kader mit Rückennummern',
    '/torjaeger — die Torjäger als Grafik, mit einem Knopf je Spieler',
    '/spieler — die Bilanz eines Spielers als Grafik (Knopf oder /spieler Name)',
    '/saison — die Saisonbilanz mit Tabellenplatz-Verlauf',
    '/saisonkarte — die Saisonbilanz als Karte zum Weiterleiten',
    '/rekorde — die Rekorde der Saison',
    '/live — Zwischenstand, wenn ein Spiel läuft',
    '/kalender — alle Spiele als Kalenderdatei',
    '/halle — die Halle des nächsten Spiels als Ort',
    ...(teams.length > 1 ? ['/teams — welche Mannschaften du verfolgst'] : []),
    '/erinnerung — wann vor dem Anwurf erinnern (1h, 3h, abend, aus)',
    '/modus — alles oder nur Ergebnisse',
    '/feedback — ein Wort an den Betreiber',
    '/stop — keine Meldungen mehr',
  ].join('\n');
}

/** `/status` für den Betreiber — der Betriebsstand ohne Blick auf die Einstellungsseite. */
export function textStatus(sicht: ReturnType<typeof handballOverview>, now = new Date()): string {
  const abos = listSubscribers();
  const gruppen = abos.filter(a => a.chatId.startsWith('-')).length;
  const nurErgebnisse = abos.filter(a => a.mode === 'results').length;
  const nachzuholen = sicht.teams.map(t => backlogFor(t.team_id)).reduce((a, b) => ({ lineupsMissing: a.lineupsMissing + b.lineupsMissing, logosMissing: a.logosMissing + b.logosMissing }), { lineupsMissing: 0, logosMissing: 0 });
  const feedback = db.select().from(handball_bot_feedback).all();
  const offene = offeneRueckmeldungen();
  const stand = sicht.updated_at ? `${DATUM.format(new Date(sicht.updated_at))} ${ZEIT.format(new Date(sicht.updated_at))}` : 'noch nie';
  const fehler = getHandballHealth().lastError;
  const tz = zeitzonenStand();
  const bilanz = zustellBilanz(now);
  const namen = new Map(abos.map(a => [a.chatId, a.name]));
  const zeilen = [
    `🛠 <b>Betriebsstand</b>${botIdentity.username ? ` @${escapeHtml(botIdentity.username)}` : ''}`,
    `Abonnenten: ${abos.length}${gruppen ? ` (davon ${gruppen} Gruppe${gruppen === 1 ? '' : 'n'})` : ''}${nurErgebnisse ? `, ${nurErgebnisse} nur Ergebnisse` : ''}${abos.some(a => a.teamIds?.length) ? `, ${abos.filter(a => a.teamIds?.length).length} mit Mannschaftsauswahl` : ''}${abos.some(a => a.teamIds?.length === 0) ? `, ${abos.filter(a => a.teamIds?.length === 0).length} noch ohne Auswahl` : ''}`,
    `Letzter Abruf: ${stand}`,
    `Letzter Fehler: ${fehler ? escapeHtml(fehler) : 'keiner'}`,
    `Zeitzone: ${tz.stand}${tz.detail ? ` (${escapeHtml(tz.detail)})` : ''}`,
    `Webhook: ${webhookZeile()}`,
    `Inline-Modus: ${inlineAn === true ? 'an' : inlineAn === false ? 'aus — im BotFather mit /setinline einschalten' : 'unbekannt'}`,
    `Nachzuholen: ${nachzuholen.lineupsMissing} Aufstellungen, ${nachzuholen.logosMissing} Logos`,
    `Zustellungen: ${bilanz.woche.ok} in 7 Tagen, ${bilanz.monat.ok} in 28 Tagen${bilanz.monat.fehl ? ` — ${bilanz.monat.fehl} gescheitert` : ''}`,
    `Microsite: ${micrositeZeile(now)}`,
  ];
  for (const f of bilanz.gescheitert.slice(0, 5)) {
    const wer = namen.get(f.chatId) ?? (abos.some(a => a.chatId === f.chatId) ? f.chatId : `${f.chatId} (ausgetragen)`);
    zeilen.push(`  ✕ ${escapeHtml(wer)}: ${escapeHtml(f.detail ?? 'unbekannt')} (${datum(new Date(f.sentAt), now)})`);
  }
  zeilen.push(`Feedback: ${feedback.length} Einträge, ${offene.length} offen`);
  for (const f of offene.slice(0, 5)) {
    zeilen.push(`  #${f.id} · ${datum(new Date(f.created_at), now)} · ${escapeHtml(f.name ?? f.chat_id)}: „${escapeHtml(f.text.slice(0, 120))}${f.text.length > 120 ? '…' : ''}"`);
  }
  return zeilen.join('\n');
}

/**
 * Eine Zeile zu den Browser-Abonnenten der Microsite (§7.3) — die einzige
 * Stelle außer der Cockpit-Karte, an der man sie sieht: Zahl, davon „nur
 * Ergebnisse", davon in den letzten 7 Tagen dazugekommen, davon mit
 * Zustellfehlern. Direkt aus der Tabelle, nicht über `handballSitePush`,
 * damit der Bot das Push-Modul nicht importieren muss.
 */
function micrositeZeile(now = new Date()): string {
  const abos = db.select().from(handball_site_subscription).all();
  if (abos.length === 0) return 'keine Browser-Abonnenten';
  const woche = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const neu = abos.filter(a => Date.parse(a.created_at) >= woche).length;
  // Die Seite speichert Themen und lässt `mode` auf 'all'; `mode` zählt nur bei alten Zeilen ohne Themen.
  const nurErgebnisse = abos.filter(a => {
    if (a.topics === null) return a.mode === 'results';
    const t = a.topics.split(',');
    return t.includes('result') && !t.some(x => x === 'upcoming' || x === 'halftime' || x === 'preview');
  }).length;
  const wackelig = abos.filter(a => a.failures > 0).length;
  const teile = [`${abos.length} Browser-Abonnent${abos.length === 1 ? '' : 'en'}`];
  if (neu) teile.push(`${neu} neu in 7 Tagen`);
  if (nurErgebnisse) teile.push(`${nurErgebnisse} nur Ergebnisse`);
  if (wackelig) teile.push(`${wackelig} mit Zustellfehlern`);
  return teile.join(', ');
}

/** Eine Zeile zum Webhook für `/status` — dieselbe Quelle wie die Einstellungsseite. */
function webhookZeile(): string {
  const state = botRegistrationState();
  if (state.source === null) return 'kein Token';
  if (!state.registeredHere) return `nicht für diese Instanz registriert${state.storedFor ? ` (gespeichert für ${state.storedFor})` : ''}`;
  if (webhookZustand && !webhookZustand.ok) return `Registrierung gescheitert: ${webhookZustand.error ?? 'unbekannt'}`;
  const beiTelegram = handballWebhookBefund().zeile;
  return `${webhookZustand ? 'registriert' : 'registriert (in diesem Prozess nicht erneuert)'} · bei Telegram: ${escapeHtml(beiTelegram)}`;
}

// ---------------------------------------------------------------------------
// Eingehende Nachrichten
// ---------------------------------------------------------------------------

/** Doppelte Zustellung abfangen — Telegram wiederholt Updates bei Timeout. */
const gesehen = new Set<number>();
const GESEHEN_MAX = 500;

function schonGesehen(updateId: number): boolean {
  if (gesehen.has(updateId)) return true;
  gesehen.add(updateId);
  if (gesehen.size > GESEHEN_MAX) {
    const erstes = gesehen.values().next().value;
    if (erstes !== undefined) gesehen.delete(erstes);
  }
  return false;
}

/** SEC-4-012: Rückmeldungen je Chat und Stunde, und wie lang eine sein darf. */
const FEEDBACK_JE_STUNDE = 3;
const FEEDBACK_FENSTER_MS = 60 * 60 * 1000;
const FEEDBACK_MAX_ZEICHEN = 1000;

/** Nur für Tests. */
export function __resetHandballBotForTests(): void {
  gesehen.clear();
  botIdentity.username = null;
  __resetHandballBotBasisForTests();
  liveAuskunft.clear();
  befehlsZaehler.clear();
}

/**
 * SEC-4-013: Darf dieser Absender in diesem Chat die Betreiber-Befehle? Im
 * Privatchat ist die Chat-ID die des Nutzers. Ist eine Gruppe als Admin-Chat
 * eingetragen, bekommt sie die Meldungen — die Befehle darf darin aber nur,
 * wer selbst eingetragen ist; sonst schickte jedes Gruppenmitglied
 * `/rundruf` an alle Abonnenten.
 */
function darfBetreiben(chatId: string, vonId: string | null): boolean {
  if (!istAdmin(chatId)) return false;
  return !chatId.startsWith('-') || (vonId !== null && istAdmin(vonId));
}

/** Wie lange eine auf Nachfrage geholte Torfolge für alle gilt. */
const LIVE_AUSKUNFT_MS = 30_000;
const liveAuskunft = new Map<string, { at: number; abruf: ReturnType<typeof fetchMatchEvents> }>();

/**
 * SEC-3-102: Die Torfolge für `/live`, je Spiel höchstens einmal in 30 Sekunden abgerufen, auch
 * eine gescheiterte. Vorher löste jeder Befehl jedes Chats einen eigenen Abruf aus.
 */
function torfolgeAufNachfrage(matchId: string): ReturnType<typeof fetchMatchEvents> {
  const jetzt = Date.now();
  for (const [id, e] of liveAuskunft) if (jetzt - e.at >= LIVE_AUSKUNFT_MS || jetzt < e.at) liveAuskunft.delete(id);
  const da = liveAuskunft.get(matchId);
  if (da) return da.abruf;
  const abruf = fetchMatchEvents(matchId);
  liveAuskunft.set(matchId, { at: jetzt, abruf });
  return abruf;
}

/** Befehle und Knopfdrücke je Chat und Minute; danach ein Hinweis, dann Schweigen bis zur nächsten Minute. */
const BEFEHLE_JE_MINUTE = 20;
const befehlsZaehler = new Map<string, { seit: number; anzahl: number }>();

function befehlErlaubt(chatId: string): 'ja' | 'hinweis' | 'nein' {
  const jetzt = Date.now();
  if (befehlsZaehler.size > 500) for (const [id, z] of befehlsZaehler) if (jetzt - z.seit >= 60_000) befehlsZaehler.delete(id);
  const z = befehlsZaehler.get(chatId);
  if (!z || jetzt - z.seit >= 60_000 || jetzt < z.seit) { befehlsZaehler.set(chatId, { seit: jetzt, anzahl: 1 }); return 'ja'; }
  z.anzahl++;
  return z.anzahl <= BEFEHLE_JE_MINUTE ? 'ja' : z.anzahl === BEFEHLE_JE_MINUTE + 1 ? 'hinweis' : 'nein';
}

async function antwortAufBefehl(text: string, chatId: string, name: string | null, deps: HandballBotDeps, vonId: string | null = null): Promise<void> {
  // Das Argument ist der Text nach dem ersten Wort, **mit** Zeilenumbrüchen —
  // ein mehrzeiliger `/rundruf` kam bis zum 27.09.2026 als ein Absatz an.
  const zerlegt = /^(\S+)\s*([\s\S]*)$/.exec(text.trim());
  const befehl = (zerlegt?.[1] ?? '').toLowerCase().replace(/@.*$/, '');
  const argument = (zerlegt?.[2] ?? '').trim();

  // Abmelden geht immer.
  const erlaubt = befehl === '/stop' ? 'ja' : befehlErlaubt(chatId);
  if (erlaubt !== 'ja') {
    if (erlaubt === 'hinweis') await deps.send(chatId, 'Das waren viele Befehle auf einmal. In einer Minute antworte ich wieder.');
    return;
  }

  if (befehl === '/start') {
    const code = inviteCode();
    if (code && argument !== code) {
      await deps.send(chatId, 'Dieser Bot ist nicht öffentlich. Wer dich eingeladen hat, schickt dir einen Link, mit dem es klappt.');
      return;
    }
    const neu = subscribe(chatId, name);
    const sicht = handballOverview();
    // Ein neuer Chat verfolgt erst einmal nichts und wählt selbst — bei
    // mehreren Mannschaften wäre „alle" für fast jeden zu viel.
    const waehlen = neu && sicht.teams.length > 1;
    if (waehlen) setTeams(chatId, []);
    // Steht die Auswahl an, trägt die Begrüßung keine eigenen Knöpfe: Sie brächten nur wieder die Auswahl.
    await deps.send(chatId, textBegruessung(sicht.teams, neu), waehlen ? undefined : hilfeTastatur());
    if (waehlen) await deps.send(chatId, textTeams(sicht.teams, []), teamsTastatur(sicht.teams, []));
    return;
  }

  if (!istAbonnent(chatId)) {
    await deps.send(chatId, 'Schick /start, dann melde ich dir die Spiele.');
    return;
  }
  touch(chatId);

  if (befehl === '/stop') {
    unsubscribe(chatId);
    await deps.send(chatId, 'Alles klar, keine Meldungen mehr. /start holt dich zurück.');
    return;
  }

  // --- Befehle, die keine Mannschaft brauchen ---
  if (befehl === '/erinnerung') {
    const wahl = argument.toLowerCase().replace(/\s+/g, '');
    if (!wahl) {
      const abo = abonnent(chatId);
      await deps.send(chatId, `Wann soll ich vor dem Anwurf erinnern? Zurzeit: <b>${leadLabel(abo?.lead ?? DEFAULT_LEAD)}</b>.`, erinnerungTastatur());
      return;
    }
    const lead = (LEADS as readonly string[]).includes(wahl) ? (wahl as Lead) : wahl === 'vorabend' ? 'abend' : wahl === 'nie' || wahl === 'off' ? 'aus' : null;
    if (!lead) { await deps.send(chatId, 'Das kenne ich nicht — 1h, 3h, abend oder aus.', erinnerungTastatur()); return; }
    setLead(chatId, lead);
    await deps.send(chatId, lead === 'aus' ? 'Alles klar, keine Ankündigung mehr — Endstand und Verlegungen kommen weiter.' : `Alles klar, ich erinnere ${leadLabel(lead)}.`);
    return;
  }
  if (befehl === '/modus') {
    const wahl = argument.toLowerCase();
    if (!wahl) {
      const abo = abonnent(chatId);
      await deps.send(chatId, `Was soll ich dir schicken? Zurzeit: <b>${abo?.mode === 'results' ? 'nur Ergebnisse' : 'alles'}</b>.`, modusTastatur());
      return;
    }
    const mode: Mode | null = /^(alles|all|voll)$/.test(wahl) ? 'all' : /^(ergebnisse|results|nur|endstand)$/.test(wahl) ? 'results' : null;
    if (!mode) { await deps.send(chatId, 'Das kenne ich nicht — alles oder ergebnisse.', modusTastatur()); return; }
    setMode(chatId, mode);
    await deps.send(chatId, mode === 'results'
      ? 'Alles klar: nur noch Endstand und Verlegungen. /modus alles holt den Rest zurück.'
      : 'Alles klar: Ankündigung, Aufstellung, Halbzeit, Endstand und Verlegungen.');
    return;
  }
  if (befehl === '/teams' || befehl === '/mannschaften') {
    const alle = handballOverview().teams;
    if (alle.length === 0) { await deps.send(chatId, 'Es ist noch keine Mannschaft eingetragen.'); return; }
    const wahl = argument.toLowerCase().trim();
    const abo = abonnent(chatId);
    if (wahl === 'alle') {
      setTeams(chatId, null);
    } else if (/^\d{1,12}$/.test(wahl) && alle.some(t => t.team_id === wahl)) {
      // Nicht mehr eingetragene IDs zählen nicht. Bestand die Auswahl nur aus solchen, gilt wie in
      // meineTeams „alle“; eine leere Auswahl (nach /start) bleibt leer.
      const gespeichert = abo?.teamIds ?? null;
      const bisher = gespeichert?.filter(id => alle.some(t => t.team_id === id));
      const veraltet = !!gespeichert?.length && !bisher?.length;
      const aktuell = new Set(bisher && !veraltet ? bisher : alle.map(t => t.team_id));
      if (aktuell.has(wahl)) aktuell.delete(wahl); else aktuell.add(wahl);
      if (aktuell.size === 0) {
        // Gar keine Mannschaft ist kein Abonnement — das ist /stop, nicht /teams.
        await deps.send(chatId, 'Eine Mannschaft muss bleiben — wer gar nichts mehr will, schickt /stop.', teamsTastatur(alle, abo?.teamIds ?? null));
        return;
      }
      setTeams(chatId, aktuell.size === alle.length ? null : alle.map(t => t.team_id).filter(id => aktuell.has(id)));
    }
    const gewaehlt = abonnent(chatId)?.teamIds ?? null;
    await deps.send(chatId, textTeams(alle, gewaehlt), teamsTastatur(alle, gewaehlt));
    return;
  }
  if (befehl === '/feedback') {
    if (!argument) { await deps.send(chatId, 'Schreib dein Feedback hinter den Befehl: /feedback Die Halbzeit kommt zu spät.'); return; }
    // SEC-4-012: Jeder Abonnent kann schreiben (ohne Einladungscode jeder), und jede Zeile ging an alle
    // Admin-Chats — ohne Drossel ein Kanal, um Tabelle und Betreiber zu fluten.
    const seit = new Date(Date.now() - FEEDBACK_FENSTER_MS).toISOString();
    const juengst = db.select({ id: handball_bot_feedback.id }).from(handball_bot_feedback)
      .where(and(eq(handball_bot_feedback.chat_id, chatId), gte(handball_bot_feedback.created_at, seit))).all().length;
    if (juengst >= FEEDBACK_JE_STUNDE) {
      await deps.send(chatId, `Danke! Mehr als ${FEEDBACK_JE_STUNDE} Rückmeldungen in der Stunde nehme ich nicht an — versuch es später noch einmal.`);
      return;
    }
    const text = argument.length > FEEDBACK_MAX_ZEICHEN ? `${argument.slice(0, FEEDBACK_MAX_ZEICHEN)}…` : argument;
    db.insert(handball_bot_feedback).values({ chat_id: chatId, name, text, created_at: new Date().toISOString() }).run();
    for (const admin of adminChatIds()) {
      try { await deps.send(admin, `💬 <b>Feedback</b> von ${escapeHtml(name ?? chatId)} (Chat <code>${escapeHtml(chatId)}</code>):\n${escapeHtml(text)}`); } catch { /* der Betreiber ist nicht erreichbar — der Eintrag steht in der Datenbank */ }
    }
    await deps.send(chatId, 'Danke, ist angekommen.');
    return;
  }
  if (befehl === '/status') {
    if (!darfBetreiben(chatId, vonId)) {
      await deps.send(chatId, `Deine Chat-ID ist <code>${escapeHtml(chatId)}</code>. In TELEGRAM_ADMIN_CHAT_IDS eingetragen, zeigt /status hier den Betriebsstand.`);
      return;
    }
    zeigeAktivitaet(chatId, 'typing', deps);
    await inlineStandErfragen();
    await refreshHandballWebhookInfo();
    await deps.send(chatId, textStatus(handballOverview()), statusTastatur(offeneRueckmeldungen()));
    return;
  }
  if (befehl === '/erledigt') {
    if (!darfBetreiben(chatId, vonId)) { await deps.send(chatId, 'Das darf nur der Betreiber.'); return; }
    const id = Number.parseInt(argument, 10);
    const zeile = Number.isFinite(id) ? db.select().from(handball_bot_feedback).where(eq(handball_bot_feedback.id, id)).get() : undefined;
    if (!zeile) { await deps.send(chatId, 'Welche Rückmeldung? /erledigt 12 — die Nummern stehen unter /status.'); return; }
    if (!zeile.done_at) db.update(handball_bot_feedback).set({ done_at: new Date().toISOString() }).where(eq(handball_bot_feedback.id, id)).run();
    const offen = offeneRueckmeldungen().length;
    await deps.send(chatId, `Rückmeldung #${id} erledigt${offen ? ` — ${offen} noch offen` : ' — keine mehr offen'}.`, statusTastatur(offeneRueckmeldungen()));
    return;
  }
  if (befehl === '/rundruf') {
    if (!darfBetreiben(chatId, vonId)) { await deps.send(chatId, 'Das darf nur der Betreiber.'); return; }
    if (!argument) { await deps.send(chatId, 'Text hinter den Befehl: /rundruf Ab jetzt gibt es den Halbzeitstand.'); return; }
    const n = await rundsenden(`📣 <b>Info vom Betreiber</b>\n${escapeHtml(argument)}`, deps, null, ALLE, 'rundruf');
    await deps.send(chatId, `Rundruf an ${n} Chat${n === 1 ? '' : 's'} geschickt.`);
    return;
  }

  const sicht = handballOverview();
  if (!sicht.configured || sicht.teams.length === 0) {
    await deps.send(chatId, 'Es ist noch keine Mannschaft eingetragen.');
    return;
  }
  // Befehle antworten für die Mannschaften, die der Chat verfolgt (`/teams`).
  // Hat er noch keine gewählt, kommt zuerst die Auswahl.
  if (befehl !== '/hilfe' && befehl !== '/help' && abonnent(chatId)?.teamIds?.length === 0 && sicht.teams.length > 1) {
    await deps.send(chatId, textTeams(sicht.teams, []), teamsTastatur(sicht.teams, []));
    return;
  }
  const teams = meineTeams(chatId, sicht.teams);

  switch (befehl) {
    case '/spiele':
      await spieleSenden(chatId, teams, deps);
      return;
    case '/saison':
      await saisonAlleSenden(chatId, teams, deps);
      return;
    case '/saisonkarte':
      await saisonkartenSenden(chatId, teams, deps);
      return;
    case '/torjaeger':
    case '/torjäger':
      await torjaegerAlleSenden(chatId, teams, deps);
      return;
    case '/rekorde':
      zeigeAktivitaet(chatId, 'typing', deps);
      await deps.send(chatId, teams.map(team => textRekorde(team, playerGames(team.team_id))).join('\n\n'));
      return;
    case '/kalender': {
      if (deps.sendDocument) zeigeAktivitaet(chatId, 'upload_document', deps);
      for (const team of teams) {
        const ics = icsKalender(team);
        if (deps.sendDocument) {
          try {
            await deps.sendDocument(chatId, Buffer.from(ics, 'utf8'), `${team.name.replace(/[^\w.-]+/g, '_')}.ics`, `🗓 Alle Spiele von ${escapeHtml(team.name)} — antippen und in den Kalender übernehmen. Nach einer Verlegung einfach neu holen.`);
            continue;
          } catch (err) {
            serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Kalender nicht zustellbar — Textfassung');
          }
        }
        await deps.send(chatId, textSpiele([team]));
      }
      return;
    }
    case '/live': {
      zeigeAktivitaet(chatId, 'typing', deps);
      const jetzt = Date.now();
      let gefunden = false;
      for (const team of teams) {
        const laufend = team.matches.find(m => laeuftGerade(m.status, m.starts_at, jetzt));
        if (!laufend) continue;
        gefunden = true;
        try {
          const events = await torfolgeAufNachfrage(laufend.match_id);
          merkeAnwurfSchaetzung(team.team_id, laufend.match_id, events);
          await deps.send(chatId, textLive(team, laufend, events), halbzeitTastatur());
        } catch (err) {
          serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Torfolge auf Anfrage nicht abrufbar');
          await deps.send(chatId, 'handball.net antwortet gerade nicht — gleich noch einmal versuchen.');
        }
      }
      if (!gefunden) await deps.send(chatId, `Gerade läuft kein Spiel.\n\n${textSpiele(teams)}`);
      return;
    }
    case '/ergebnisse':
      zeigeAktivitaet(chatId, 'typing', deps);
      await deps.send(chatId, textErgebnisse(teams));
      return;
    case '/tabelle':
      await tabellenSenden(chatId, teams, deps);
      return;
    case '/kader':
      await kaderAlleSenden(chatId, teams, deps);
      return;
    case '/spieler':
      // Ohne Namen die Torjäger mit einem Knopf je Spieler — tippen statt tippen.
      if (!argument) { await torjaegerAlleSenden(chatId, teams, deps); return; }
      for (const team of teams) await spielerSenden(chatId, team, argument, deps);
      return;
    case '/halle':
      await halleSenden(chatId, teams, deps, argument);
      return;
    case '/bericht': {
      // Seit 29.11.2026 kein Spielbericht mehr im Bot (die Seite zeigt ihn auch
      // nicht). Ältere Nachrichten tragen noch den Knopf „📰 Bericht“ — er
      // führt jetzt auf den Spielberichtsbogen des letzten Spiels.
      const teile = teams.map(team => {
        const letztes = [...team.matches].reverse().find(m => m.status === 'finished');
        const bogen = letztes?.report_url ? `\n<a href="${escapeHtml(letztes.report_url)}">Spielberichtsbogen (PDF)</a>` : '';
        return `<b>${escapeHtml(team.name)}</b>\nDen Spielbericht gibt es hier nicht mehr.${bogen}`;
      });
      if (teile.length > 0) await deps.send(chatId, teile.join('\n\n'));
      return;
    }
    case '/hilfe':
    case '/help':
      await deps.send(chatId, textHilfe(sicht.teams), hilfeTastatur());
      return;
    default:
      await deps.send(chatId, 'Das kenne ich nicht, alle Befehle zeigt /hilfe.', hilfeTastatur());
  }
}

function leadLabel(lead: Lead): string {
  return lead === '1h' ? 'eine Stunde vorher' : lead === '3h' ? 'drei Stunden vorher' : lead === 'abend' ? 'am Vorabend um 19 Uhr' : 'gar nicht';
}

/** Wann die Ankündigung für einen Chat fällig ist — null bei „aus". */
export function ankuendigungFaelligAb(startsAt: string, lead: Lead): number | null {
  const start = Date.parse(startsAt);
  if (lead === 'aus') return null;
  if (lead === '1h') return start - 60 * 60 * 1000;
  if (lead === '3h') return start - 3 * 60 * 60 * 1000;
  // Vorabend 19 Uhr Ortszeit: den Berliner Kalendertag des Anwurfs um einen Tag zurück, dann 19:00 als Ortszeit nach UTC.
  const tag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(start - 24 * 60 * 60 * 1000));
  return Date.parse(sourceTimeToUtc(`${tag}T19:00:00`));
}

function istGruppe(chat: { type: string }): boolean {
  return chat.type === 'group' || chat.type === 'supergroup';
}

/**
 * Ein Update aus dem Webhook. Textnachrichten in privaten Chats und in
 * Gruppen; alles andere wird still verworfen — der Bot hat keine Knöpfe
 * (bis auf Links) und keine Dialoge.
 *
 * In einer Gruppe ist der Bot der Kanal, den nicht jeder einzeln abonnieren
 * muss: `/start` trägt die Gruppe ein (unter ihrem Titel), Befehle kommen
 * dort als `/tabelle@botname` und werden genauso verstanden. Freitext in einer
 * Gruppe bleibt unbeantwortet — „Ich verstehe nur Befehle" in einer
 * Elterngruppe wäre nach dem dritten Mal Spam. Wird der Bot aus der Gruppe
 * entfernt, fliegt sie aus der Liste (`my_chat_member`).
 */
export async function handleHandballUpdate(update: TelegramUpdate, deps: HandballBotDeps = DEFAULT_DEPS): Promise<void> {
  if (typeof update.update_id !== 'number' || schonGesehen(update.update_id)) return;
  if (update.inline_query) {
    try {
      await antwortInline(update.inline_query, deps);
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Inline-Antwort fehlgeschlagen');
    }
    return;
  }
  const mitglied = update.my_chat_member;
  if (mitglied && istGruppe(mitglied.chat)) {
    const status = mitglied.new_chat_member?.status;
    if (status === 'left' || status === 'kicked') {
      if (unsubscribe(String(mitglied.chat.id))) serviceLog.info({ chat: mitglied.chat.id }, '[handball-bot] Aus einer Gruppe entfernt — ausgetragen');
    }
    return;
  }
  const cb = update.callback_query;
  if (cb) {
    // Ein Knopfdruck: quittieren, dann wie den Befehl behandeln, für den der Knopf steht.
    try { await deps.answerCallback?.(cb.id); } catch { /* Quittung ist Beiwerk */ }
    const m = /^cmd:([a-z]+)(?::(.*))?$/.exec(cb.data ?? '');
    const chat = cb.message?.chat;
    if (!m || !chat) return;
    const chatId = String(chat.id);
    const name = istGruppe(chat) ? (chat.title ? `Gruppe: ${chat.title}` : 'Gruppe') : (cb.from.first_name ?? cb.from.username ?? null);
    try {
      await antwortAufBefehl(`/${m[1]}${m[2] ? ` ${m[2]}` : ''}`, chatId, name, deps, String(cb.from.id));
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Antwort auf Knopf fehlgeschlagen');
    }
    return;
  }
  const message = update.message;
  if (!message?.from || message.from.is_bot) return;
  const text = (message.text ?? '').trim();
  if (!text) return;
  const chatId = String(message.chat.id);
  const gruppe = istGruppe(message.chat);
  const name = gruppe
    ? (message.chat.title ? `Gruppe: ${message.chat.title}` : 'Gruppe')
    : (message.from.first_name ?? message.from.username ?? null);
  try {
    if (text.startsWith('/')) {
      await antwortAufBefehl(text, chatId, name, deps, String(message.from.id));
    } else if (gruppe) {
      return;
    } else if (istAbonnent(chatId)) {
      touch(chatId);
      await deps.send(chatId, 'Ich verstehe nur Befehle, alle zeigt /hilfe.', hilfeTastatur());
    } else {
      await deps.send(chatId, 'Schick /start, dann melde ich dir die Spiele.');
    }
  } catch (err) {
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Antwort fehlgeschlagen');
  }
}

// ---------------------------------------------------------------------------
// Inline-Modus — `@bot tab` in jedem Chat (sechste Runde, 27.09.2026)
// ---------------------------------------------------------------------------
