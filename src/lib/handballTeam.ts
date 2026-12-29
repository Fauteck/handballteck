/**
 * Handball-Verfolgung: Spielplan, Tabelle, Kader, Logos und Torfolgen je
 * eingetragener Mannschaft — der Abruf bei handball.net (README §Abruf).
 *
 * Gebaut nach dem Muster der Darts-Favoriten aus Todoteck, nur
 * ohne deren Kontingent-Sorge: handball.net kennt kein Kontingent, dafür
 * keinen Vertrag. Der Zuschnitt bleibt trotzdem sparsam, weil ein Aufruf,
 * der nichts bringt, auch bei einer freien Quelle ein Aufruf ist, den jemand
 * irgendwann sperrt:
 *
 * - **Einmal je Kalendertag** kommen je Mannschaft der ganze Saison-Spielplan
 *   (ein Aufruf) und die Tabelle jeder Staffel, in der sie spielt (meist
 *   eine). Verlegte Spiele ziehen dabei mit, weil Datum und Status je Lauf
 *   neu kommen und die Zeile am Spiel hängt, nicht am Termin.
 * - **Jeder weitere Tick kostet nichts**, solange kein gespeichertes Spiel
 *   läuft. Die Vorankündigung braucht keinen Abruf: Der Anwurf steht seit
 *   dem Tageslauf in der Tabelle.
 * - **Am Spieltag** wird ab Anwurf plus 45 Minuten nachgefasst, bis der
 *   Status auf beendet steht — ein Jugendspiel dauert 2 × 25 Minuten plus
 *   Pause. Danach noch einmal die Tabelle, damit der Tab nach dem Endstand
 *   nicht die Tabelle von gestern zeigt.
 *
 * Die Meldungen an Menschen gehen von hier aus über den Telegram-Bot
 * (lib/handballBot.ts) und die Microsite (lib/handballSitePush.ts). Die Spalten `notified_upcoming`/`notified_result` sind geblieben,
 * weil die Zeilen 2026 eins zu eins aus Todoteck kamen — gesetzt werden sie hier
 * nicht mehr.
 */

import { and, eq, inArray, like, or } from 'drizzle-orm';
import { db, sqlite } from '../db';
import { handball_team_match, handball_standings, handball_roster, handball_match_player, handball_match_change, handball_team_logo, handball_opponent_form, handball_bot_sent } from '../db/schema';
import { teamIds as configTeamIds, palette as configPalette, syncLiveIntervalMs, syncIntervalMs } from '../config';
import { HANDBALL_KIND, HANDBALL_LABEL, fetchActiveSeason, fetchTeamMatches, fetchStandingsWithHistory, fetchRoster, fetchLineups, fetchMatchEventList, fetchMatchLive, klassifiziereHandballFehler, HandballEmptyError, HandballNichtDaError, HandballKeinSpielplanError, type HandballMatch, type HandballStandingRow, type HandballLineupSide, type HandballMatchEventItem, type HandballLineup, type HandballLiveSpieler } from './handballNetClient';
import type { HandballPalette } from './handballTableImage';
import { meldeBetreiber, entwarnung } from './alerts';
import { laufendeSaison } from './handballSaison';
import { KeyedBackoff, DEFAULT_LOG_THRESHOLD, AUTH_BACKOFF_MS, transientBackoffMs, type BackoffSnapshot } from './pollerBackoff';
import { serviceLog } from './serviceLogger';
import { TeilAbruf } from './teilAbruf';
import type { HandballTeamView, HandballMatchView } from './handballSicht';
import { anzeigeName } from './handballNamen';
import { bewerteZeitzone, merkeAnwurfSchaetzung } from './handballZeitzone';
import { logoGescheitert, logosNachholen } from './handballLogos';

/** Ab wann nach dem Anwurf nachgefasst wird: 2 × 25 Minuten plus Pause, minus etwas Luft. */
const NACHFASSEN_AB_MS = 45 * 60 * 1000;
/** Im Live-Takt (`SYNC_LIVE_INTERVAL_MS`) schon fünf Minuten vor dem Anwurf. */
const LIVE_VORLAUF_MS = 5 * 60 * 1000;
/**
 * Und nur so lange, wie ein Spiel samt Verzug dauert: zweieinhalb Stunden nach
 * Anwurf. Danach gilt wieder der normale Takt — sonst hinge ein Spiel, das die
 * Quelle nie auf „beendet" setzt, sechs Stunden lang im Minutentakt an ihr.
 */
const LIVE_BIS_MS = 150 * 60 * 1000;

function nachfassenAb(): number {
  return syncLiveIntervalMs() > 0 ? -LIVE_VORLAUF_MS : NACHFASSEN_AB_MS;
}

/**
 * Ob gerade ein Spiel läuft oder gleich beginnt — dann tickt der Dienst im
 * Live-Takt, falls einer eingestellt ist. Liest nur die gespeicherten Spiele.
 */
export function liveFensterOffen(now = Date.now()): boolean {
  return db.select({ starts_at: handball_team_match.starts_at }).from(handball_team_match)
    .where(and(inArray(handball_team_match.team_id, readTeamIds()), inArray(handball_team_match.status, ['scheduled', 'live', 'other']))).all().some(r =>
    now - Date.parse(r.starts_at) >= -LIVE_VORLAUF_MS
    && now - Date.parse(r.starts_at) < LIVE_BIS_MS);
}

/**
 * Läuft das Spiel gerade? Die Quelle sagt es mit `live`; sagt sie es (noch)
 * nicht, gilt ein angesetztes Spiel ab Anwurf als laufend — bis zur Frist, die
 * auch der Live-Takt nutzt. Eine Seite, die in dieser Zeit „Nächstes Spiel"
 * zeigt, wäre falsch, und ein Zwischenstand lässt sich nachreichen.
 * Dieselbe Frist gilt für `live`: handball.net lässt ein Spiel manchmal
 * stundenlang „laufen“, wenn niemand den Bericht abschließt — ein Spiel um
 * 15 Uhr stand so um 19 Uhr noch im Live-Kasten (Rückmeldung 2026-11-22).
 */
export function laeuftGerade(status: string, startsAt: string, now = Date.now()): boolean {
  const seit = now - Date.parse(startsAt);
  if (status === 'live') return seit < LIVE_BIS_MS;
  if (status !== 'scheduled' && status !== 'other') return false;
  return seit >= 0 && seit < LIVE_BIS_MS;
}

/**
 * Der Abstand bis zum nächsten Takt: der normale, oder — mit
 * `SYNC_LIVE_INTERVAL_MS` und solange ein Spiel läuft oder gleich beginnt —
 * der kurze Live-Takt.
 */
export function naechsterAbstandMs(now = Date.now()): number {
  // PRF-2-006: Im Backoff wartet der Takt mindestens, bis er abgelaufen ist — auch im Live-Fenster.
  return Math.max(taktAbstand(now), backoff.remainingBackoffMs(BACKOFF_KEY, now));
}

function taktAbstand(now: number): number {
  const live = syncLiveIntervalMs();
  if (live <= 0) return syncIntervalMs();
  // Der Takt plant sich nach jedem Lauf selbst neu — scheitert der Blick in die
  // Datenbank, darf die Kette nicht abreißen: dann eben der normale Takt.
  try {
    return liveFensterOffen(now) ? Math.min(live, syncIntervalMs()) : syncIntervalMs();
  } catch (err) {
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[sync] Live-Fenster nicht lesbar — normaler Takt');
    return syncIntervalMs();
  }
}

/** Bis wann: Ein Spiel, das sechs Stunden nach Anwurf nicht beendet ist, holt der nächste Tageslauf. */
export const NACHFASSEN_BIS_MS = 6 * 60 * 60 * 1000;
/** Wie viele beendete Spiele ohne gespeicherte Aufstellung ein Tageslauf nachholt — Altbestand in Häppchen. */
const AUFSTELLUNGEN_JE_LAUF = 5;
/** Eine Änderung an einem Spiel, das länger her ist, ist Buchhaltung der Quelle, keine Nachricht. */
const AENDERUNG_MAX_ALTER_MS = 24 * 60 * 60 * 1000;
/** Torfolgen beendeter Spiele je Takt — ein Aufruf je Spiel, einmalig (auch eine leere Antwort wird gespeichert). */
const TORFOLGEN_JE_LAUF = 3;

const backoff = new KeyedBackoff();
const BACKOFF_KEY = 'team';

/** Für `/healthz` und die Einstellungsseite: Fehler-Serie, Backoff-Fenster und letzter Erfolg — null vor dem ersten Lauf. */
export function handballBackoffStand(): BackoffSnapshot | null {
  return backoff.snapshot(BACKOFF_KEY);
}
let lastError: string | null = null;
/** Wie der letzte gescheiterte Lauf endete — das meldet ein Lauf, der im Backoff übersprungen wird. */
let letzterFehlerStatus: 'auth_error' | 'transient_error' = 'transient_error';

/** Nur für Tests: Backoff und letzter Fehler wie nach dem Start. */
export function __resetHandballBackoffForTests(): void {
  backoff.reset();
  lastError = null;
  letzterFehlerStatus = 'transient_error';
  leereMannschaften.clear();
  leereSaison.clear();
  logoGescheitert.clear();
  teile.leeren();
  ohneTabelle.clear();
}

/**
 * ARC-2-102: Mannschaften, zu denen die Quelle gerade kein einziges Spiel nennt (Saisonwechsel,
 * falsche Team-ID), und ab wann der Takt sie wieder fragt. Sie hat nie eine Zeile von heute und
 * wäre sonst in jedem Takt fällig; als Fehler des ganzen Laufs hielt sie alle anderen auf.
 * Die Pause gilt der leeren Saison: Ein Nachholspiel der alten wird weiter nachgefasst.
 */
const leereMannschaften = new Map<string, { saisonId: number; bis: number }>();
/** Kannten wir ihren Spielplan schon, ist die leere Antwort eher eine Störung — dann früher nachfragen. */
const LEER_PAUSE_MS = 6 * 60 * 60 * 1000;
const LEER_PAUSE_MIT_PLAN_MS = 30 * 60 * 1000;

function ruht(teamId: string, jetzt: number, saisonId?: number): boolean {
  const pause = leereMannschaften.get(teamId);
  return !!pause && pause.bis > jetzt && (saisonId === undefined || saisonId === pause.saisonId);
}

/**
 * UXA-3-209: Wann die Quelle zuletzt ausdrücklich eine leere Spielliste nannte, und für welche Saison.
 * Anders als `leereMannschaften` überlebt das den Fall, dass alle Mannschaften leer sind (der gilt
 * als Ausfall) — so sieht es im Sommer aus, bis die neuen Spielpläne kommen.
 */
const leereSaison = new Map<string, { saisonId: number; at: number }>();

/**
 * Ob der Spielplan dieser Mannschaft nur deshalb alt ist, weil die neue Saison noch keinen hat: Die
 * Quelle hat binnen `fristMs` geantwortet, für eine spätere Saison als die gespeicherte, und es steht
 * kein Spiel mehr an. Eine leere Antwort zur laufenden Saison ist eher eine Störung und zählt nicht.
 */
export function neueSaisonNochLeer(team: Pick<HandballTeamView, 'team_id' | 'matches' | 'next_match'>, now: Date, fristMs: number): boolean {
  const leer = leereSaison.get(team.team_id);
  return !!leer && !team.next_match && now.getTime() - leer.at <= fristMs && team.matches.every(m => m.season_id < leer.saisonId);
}

const LEER_MELDUNG = `${HANDBALL_KIND}:leer`;

/** Merkt die leeren Mannschaften eines Laufs; der Betreiber hört einmal von jeder, in einer Meldung je Lauf. */
function merkeLeere(leere: ReadonlyMap<string, number>, mitPlan: ReadonlySet<string>, jetzt: number): void {
  const neue: string[] = [];
  for (const [teamId, saisonId] of leere) {
    if (!leereMannschaften.has(teamId)) neue.push(teamId);
    leereMannschaften.set(teamId, { saisonId, bis: jetzt + (mitPlan.has(teamId) ? LEER_PAUSE_MIT_PLAN_MS : LEER_PAUSE_MS) });
  }
  if (neue.length === 0) return;
  serviceLog.warn({ teams: neue }, '[handball] Kein Spielplan — der Abruf läuft weiter');
  void meldeBetreiber(LEER_MELDUNG, HANDBALL_LABEL, `${leerText(neue)} Der Abruf läuft sonst weiter.`);
}

/** Die alte Saison zu lesen heißt nicht, dass die neue einen Spielplan hat. */
function merkeSpielplan(teamId: string, saisonId: number): void {
  const pause = leereMannschaften.get(teamId);
  if (!pause || saisonId < pause.saisonId) return;
  leereMannschaften.delete(teamId);
  entwarnung(LEER_MELDUNG);
}

function leerText(teamIds: readonly string[]): string {
  return `handball.net nennt keine Spiele für Team ${teamIds.join(', ')} — neue Saison noch ohne Spielplan oder Team-ID falsch.`;
}

/** Nach einer Änderung an den Mannschaften: Die Sperren gelten der alten Liste, der nächste Lauf fragt sofort. */
export function abrufsperrenAufheben(): void {
  backoff.clearBackoff(BACKOFF_KEY);
  leereMannschaften.clear();
  ohneTabelle.clear();
}

export function getHandballHealth(): { lastError: string | null } {
  const leer = readTeamIds().filter(t => leereMannschaften.has(t));
  if (lastError || leer.length > 0) return { lastError: lastError ?? leerText(leer) };
  if (ohneTabelle.size === 0) return { lastError: null };
  // Eine Staffel der Vorsaison ruft niemand mehr ab — sie bliebe sonst bis zum Neustart als Fehler stehen.
  const aktuelle = new Set(readTeamIds().flatMap(phasenVon).map(p => p.phaseId));
  const namen = [...ohneTabelle].filter(([phaseId]) => aktuelle.has(phaseId)).map(([, name]) => name);
  return { lastError: namen.length > 0 ? `Tabelle nicht aktuell: ${namen.join(', ')} — der Abruf versucht es weiter.` : null };
}

function berlinDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function readTeamIds(): string[] {
  return configTeamIds();
}

/**
 * Die Vereinsfarben aus der Konfiguration (`PRIMARY_COLOR`, `SECONDARY_COLOR`,
 * `ACCENT_COLOR`, je `#rrggbb`). Was fehlt oder nicht passt, bleibt leer —
 * `themeFor` setzt dann die Wölfe-Farben ein.
 */
export function readPalette(): Partial<HandballPalette> {
  return configPalette();
}

/** Was der Kalender von einem Spiel zeigt: Termin, Halle, Namen und ob es verschoben oder abgesetzt ist. */
function kalenderStand(r: { starts_at: string; status: string; venue_name: string | null; venue_address: string | null; home_name: string; away_name: string }): string {
  return JSON.stringify([r.starts_at, r.status === 'postponed' || r.status === 'cancelled' ? r.status : '', r.venue_name, r.venue_address, r.home_name, r.away_name]);
}

function upsertMatch(teamId: string, m: HandballMatch): void {
  const now = new Date().toISOString();
  const id = `${teamId}:${m.id}`;
  const existing = db.select().from(handball_team_match).where(eq(handball_team_match.id, id)).get();
  const felder = {
    team_id: teamId,
    match_id: m.id,
    season_id: m.seasonId,
    starts_at: m.startsAt,
    status: m.status,
    status_name: m.statusName,
    round: m.round,
    phase_id: m.phaseId,
    competition_name: m.competitionName,
    championship_name: m.championshipName,
    home_id: m.homeId,
    home_name: m.homeName,
    away_id: m.awayId,
    away_name: m.awayName,
    score_home: m.scoreHome,
    score_away: m.scoreAway,
    venue_name: m.venueName,
    venue_address: m.venueAddress,
    venue_lat: m.venueLat,
    venue_lon: m.venueLon,
    report_url: m.reportUrl,
    home_logo_url: m.homeLogoUrl,
    away_logo_url: m.awayLogoUrl,
    missing_since: null,
    updated_at: now,
  };
  if (!existing) {
    db.insert(handball_team_match).values({
      id, ...felder, notified_upcoming: false, notified_result: false,
      // Ein Spiel, das beim ersten Sehen schon beendet ist, hat keinen
      // beobachteten Statuswechsel — der Zeitzonen-Selbsttest lässt es aus.
      unfinished_seen_at: m.status === 'finished' ? null : now,
    }).run();
    return;
  }
  // Die Merker bleiben, was sie sind — sie gehören der Meldung, nicht dem
  // Abruf. Ein verlegtes Spiel bekommt seine Vorankündigung aber erneut:
  // Der alte Merker gehörte zu einem Termin, der nicht mehr gilt.
  const verlegt = existing.starts_at !== m.startsAt && m.status !== 'finished';
  // Zeitzonen-Selbsttest (§6): wann zuletzt unbeendet, wann zuerst beendet gesehen.
  const jetztBeendet = m.status === 'finished' && existing.status !== 'finished';
  const beobachtet = m.status === 'finished'
    ? (jetztBeendet ? { finished_seen_at: now } : {})
    : { unfinished_seen_at: now };
  db.update(handball_team_match)
    .set({ ...felder, ...beobachtet, ics_sequence: existing.ics_sequence + (kalenderStand(existing) === kalenderStand(felder) ? 0 : 1) })
    .where(eq(handball_team_match.id, id))
    .run();
  if (verlegt) {
    // Ankündigung und Spieltagsgruß dürfen zum neuen Termin noch einmal raus (Bot und `site:` für Web-Push).
    db.delete(handball_bot_sent).where(or(...['', 'site:'].flatMap(vor => ['upcoming', 'morning']
      .map(art => like(handball_bot_sent.id, `${vor}${id}:${art}:%`))))).run();
  }
  if (jetztBeendet && !existing.tz_check) bewerteZeitzone(teamId, id);
  const aenderung = erkenneAenderung(existing, m, Date.parse(now));
  if (aenderung) {
    db.insert(handball_match_change).values({
      team_id: teamId, match_id: m.id, kind: aenderung,
      old_starts_at: existing.starts_at, new_starts_at: m.startsAt, detected_at: now,
    }).run();
  }
}

/** So lange muss ein Spiel mindestens fehlen, bevor es als abgesetzt gilt — also über zwei Tagesläufe. */
const FEHLT_AB_MS = 12 * 60 * 60 * 1000;

/**
 * ARC-3-105: Spiele, die der Spielplan der Quelle nicht mehr nennt. Der Abruf legt Spiele nur an und ändert sie; ein verschwundenes
 * blieb sonst „Nächstes Spiel“ und wurde angekündigt. Beim ersten Fehlen nur gemerkt, danach als
 * abgesetzt markiert und einmal gemeldet; steht es wieder im Plan, gilt wieder dessen Status.
 *
 * Schutz vor halben Antworten: Fehlt mehr als ein Viertel des Plans, passiert nichts.
 */
function fehlendeAbsetzen(teamId: string, saisonId: number, spiele: readonly HandballMatch[]): void {
  const imPlan = new Set(spiele.map(m => m.id));
  const zeilen = db.select().from(handball_team_match)
    .where(and(eq(handball_team_match.team_id, teamId), eq(handball_team_match.season_id, saisonId))).all();
  // Was hier schon abgesetzt wurde, zählt nicht mehr zum Plan — sonst schöpfte es das Viertel aus.
  const plan = zeilen.filter(r => imPlan.has(r.match_id) || !(r.status === 'cancelled' && r.missing_since));
  const fehlen = plan.filter(r => !imPlan.has(r.match_id));
  if (fehlen.length > Math.max(1, Math.floor(plan.length / 4))) {
    serviceLog.warn({ team: teamId, fehlen: fehlen.length, plan: plan.length }, '[handball] Im Spielplan fehlt mehr als ein Viertel der bekannten Spiele — keins abgesetzt');
    return;
  }
  const jetzt = Date.now();
  const now = new Date(jetzt).toISOString();
  for (const r of fehlen) {
    if (r.status !== 'scheduled' && r.status !== 'postponed') continue;
    if (!r.missing_since) {
      db.update(handball_team_match).set({ missing_since: now }).where(eq(handball_team_match.id, r.id)).run();
      continue;
    }
    if (jetzt - Date.parse(r.missing_since) < FEHLT_AB_MS) continue;
    // Altbestand von vor `neuNummerieren`: Dieselbe Partie steht schon unter anderer Nummer daneben.
    if (spiele.some(m => gleichePaarung(m, r) && (m.startsAt === r.starts_at || (m.round !== null && m.round === r.round)))) {
      db.delete(handball_team_match).where(eq(handball_team_match.id, r.id)).run();
      serviceLog.info({ team: teamId, spiel: r.match_id }, '[handball] Doppelte Zeile eines neu nummerierten Spiels entfernt');
      continue;
    }
    db.update(handball_team_match).set({ status: 'cancelled', status_name: 'Nicht mehr im Spielplan', updated_at: now }).where(eq(handball_team_match.id, r.id)).run();
    serviceLog.info({ team: teamId, spiel: r.match_id }, '[handball] Spiel steht nicht mehr im Spielplan der Quelle — als abgesetzt markiert');
    if (Date.parse(r.starts_at) > jetzt) {
      db.insert(handball_match_change).values({
        team_id: teamId, match_id: r.match_id, kind: 'cancelled',
        old_starts_at: r.starts_at, new_starts_at: r.starts_at, detected_at: now,
      }).run();
    }
  }
}

/**
 * Dieselbe Partie unter neuer Nummer: Ein bekanntes Spiel fehlt im Plan, und erstmals taucht eines
 * mit gleicher Staffel, gleichem Heim- und gleichem Gastteam auf. Die Zeile behält alles und bekommt
 * die neue Nummer, ebenso die Merker schon verschickter Meldungen. Einen neuen Termin erkennt danach
 * `upsertMatch` wie bei jedem anderen Spiel als Verlegung.
 */
function neuNummerieren(teamId: string, saisonId: number, spiele: readonly HandballMatch[]): void {
  const bekannt = db.select().from(handball_team_match)
    .where(and(eq(handball_team_match.team_id, teamId), eq(handball_team_match.season_id, saisonId))).all();
  const imPlan = new Set(spiele.map(m => m.id));
  const nummern = new Set(bekannt.map(r => r.match_id));
  const neue = new Set(spiele.filter(m => !nummern.has(m.id)));
  const offen = new Set(bekannt.filter(r => !imPlan.has(r.match_id) && (r.status === 'scheduled' || r.status === 'postponed')));
  // Trifft dieselbe Paarung zweimal aufeinander, entscheidet erst der Termin, dann der Spieltag.
  const stufen: Array<(m: HandballMatch, r: BekanntesSpiel) => boolean> = [
    (m, r) => m.startsAt === r.starts_at,
    (m, r) => m.round !== null && m.round === r.round,
    () => true,
  ];
  for (const passt of stufen) {
    for (const alt of offen) {
      const neu = [...neue].find(m => gleichePaarung(m, alt) && passt(m, alt));
      if (!neu) continue;
      neue.delete(neu);
      offen.delete(alt);
      nummerUebertragen(teamId, alt.match_id, neu.id);
      serviceLog.info({ team: teamId, spiel: alt.match_id, neu: neu.id }, '[handball] Spiel steht unter neuer Nummer im Spielplan');
    }
  }
}

type BekanntesSpiel = typeof handball_team_match.$inferSelect;

function gleichePaarung(m: HandballMatch, r: BekanntesSpiel): boolean {
  return m.phaseId === r.phase_id && m.homeId === r.home_id && m.awayId === r.away_id;
}

/** Alles, was an der Spielnummer hängt: die Zeile, ihre Änderungen und die Merker von Bot und Seite. */
function nummerUebertragen(teamId: string, alt: string, neu: string): void {
  const von = `${teamId}:${alt}`;
  const nach = `${teamId}:${neu}`;
  sqlite.transaction(() => {
    db.update(handball_team_match).set({ id: nach, match_id: neu }).where(eq(handball_team_match.id, von)).run();
    db.update(handball_match_change).set({ match_id: neu })
      .where(and(eq(handball_match_change.team_id, teamId), eq(handball_match_change.match_id, alt))).run();
    // Die Merker der Seite stehen in derselben Tabelle, mit `site:` davor.
    for (const vorsatz of ['', 'site:']) {
      const altesPraefix = `${vorsatz}${von}:`;
      sqlite.prepare('UPDATE OR IGNORE handball_bot_sent SET id = ? || substr(id, ?) WHERE substr(id, 1, ?) = ?')
        .run(`${vorsatz}${nach}:`, altesPraefix.length + 1, altesPraefix.length, altesPraefix);
    }
  })();
}

/** Den geholten Spielplan einer Mannschaft übernehmen. */
function uebernehmeSpielplan(teamId: string, saisonId: number, spiele: readonly HandballMatch[]): void {
  neuNummerieren(teamId, saisonId, spiele);
  for (const m of spiele) upsertMatch(teamId, m);
  fehlendeAbsetzen(teamId, saisonId, spiele);
  merkeSpielplan(teamId, saisonId);
}

export type HandballChangeKind = 'rescheduled' | 'postponed' | 'cancelled';

/**
 * Was sich an einem gespeicherten Spiel geändert hat, das eine Nachricht wert
 * ist. Bis zum 26.09.2026 kam der Status „Verschoben" nur stumm in der
 * Datenbank an — für jemanden, der mit in die Halle wollte, die nützlichste
 * Meldung der Saison. Ein beendetes Spiel ändert sich nicht mehr; eine
 * Änderung an einem Spiel, das länger als einen Tag her ist, ist Nachpflege
 * der Quelle und keine Nachricht.
 */
export function erkenneAenderung(
  alt: { status: string; starts_at: string },
  neu: { status: string; startsAt: string; scoreHome?: number | null; scoreAway?: number | null },
  jetzt: number,
): HandballChangeKind | null {
  if (alt.status === 'finished' || neu.status === 'finished') return null;
  // Abgesetzt, aber mit Ergebnis: eine Wertung (Nichtantreten, Abbruch) —
  // die meldet der Endstand mit „(gewertet)", nicht die Absage.
  if (neu.status === 'cancelled' && neu.scoreHome != null && neu.scoreAway != null) return null;
  if (Date.parse(alt.starts_at) < jetzt - AENDERUNG_MAX_ALTER_MS && Date.parse(neu.startsAt) < jetzt - AENDERUNG_MAX_ALTER_MS) return null;
  if (neu.status === 'cancelled') return alt.status === 'cancelled' ? null : 'cancelled';
  if (alt.starts_at !== neu.startsAt) return 'rescheduled';
  if (neu.status === 'postponed') return alt.status === 'postponed' ? null : 'postponed';
  return null;
}

export interface HandballChangeView {
  change_id: number;
  kind: HandballChangeKind;
  old_starts_at: string;
  new_starts_at: string;
  detected_at: string;
}

/** Alle erkannten Änderungen einer Mannschaft, älteste zuerst — der Bot filtert über seine Merker. */
export function changesFor(teamId: string): Array<HandballChangeView & { match_id: string }> {
  return db.select().from(handball_match_change).where(eq(handball_match_change.team_id, teamId)).all()
    .sort((a, b) => a.id - b.id)
    .map(c => ({
      change_id: c.id, match_id: c.match_id, kind: c.kind as HandballChangeKind,
      old_starts_at: c.old_starts_at, new_starts_at: c.new_starts_at, detected_at: c.detected_at,
    }));
}

/**
 * Die Aufstellung eines Spiels aufheben — die Zahlen, die die Quelle je
 * Spiel liefert und die bis zum 26.09.2026 nur für die eine Endstand-
 * Nachricht gelesen wurden. Grundlage der Spielerbilanz.
 */
export function storeLineup(teamId: string, matchId: string, seite: HandballLineupSide): void {
  const now = new Date().toISOString();
  for (const p of seite.players) {
    if (!p.playerId) continue;
    db.insert(handball_match_player)
      .values({
        id: `${teamId}:${matchId}:${p.playerId}`, team_id: teamId, match_id: matchId, player_id: p.playerId,
        number: p.number, is_goalkeeper: p.isGoalkeeper, is_captain: p.isCaptain, goals: p.goals, seven_meter_goals: p.sevenMeterGoals,
        seven_meter_attempts: p.sevenMeterAttempts, two_minutes: p.twoMinutes, updated_at: now,
      })
      .onConflictDoUpdate({
        target: handball_match_player.id,
        set: {
          number: p.number, is_goalkeeper: p.isGoalkeeper, is_captain: p.isCaptain, goals: p.goals, seven_meter_goals: p.sevenMeterGoals,
          seven_meter_attempts: p.sevenMeterAttempts, two_minutes: p.twoMinutes, updated_at: now,
        },
      })
      .run();
  }
  db.update(handball_team_match).set({ lineup_stored_at: now })
    .where(eq(handball_team_match.id, `${teamId}:${matchId}`)).run();
}

/**
 * Beendete Spiele, deren Aufstellung noch nicht aufgehoben ist — der
 * Altbestand beim ersten Lauf nach dem Umbau, sonst höchstens das Spiel vom
 * Wochenende. In Häppchen, weil ein Aufruf je Spiel ein Aufruf ist.
 */
async function aufstellungenNachholen(teamId: string): Promise<number> {
  const offen = db.select().from(handball_team_match)
    .where(and(eq(handball_team_match.team_id, teamId), eq(handball_team_match.status, 'finished'))).all()
    // Was die Quelle nicht liefert, wartet (TeilAbruf), damit ältere Spiele nachrücken.
    .filter(r => !r.lineup_stored_at && (!teile.bekannt(`aufstellung:${r.id}`, Date.now()) || teile.faellig(`aufstellung:${r.id}`, Date.now())))
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
    .slice(0, AUFSTELLUNGEN_JE_LAUF);
  let fetched = 0;
  for (const r of offen) {
    fetched++;
    try {
      const lineup = await fetchLineups(r.match_id);
      teile.erledigt(`aufstellung:${r.id}`);
      const seite = lineup.home.teamId === teamId ? lineup.home : lineup.away.teamId === teamId ? lineup.away : null;
      if (seite) storeLineup(teamId, r.match_id, seite);
      else db.update(handball_team_match).set({ lineup_stored_at: new Date().toISOString() }).where(eq(handball_team_match.id, r.id)).run();
    } catch (err) {
      teilGescheitert(`aufstellung:${r.id}`, err);
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Aufstellung für Spiel ${r.match_id} nicht abrufbar`);
    }
  }
  return fetched;
}

/**
 * Ein Spiel, das die Quelle nicht auf beendet setzt, aber gewertet führt:
 * Abbruch, Nichtantreten mit späterer Wertung. Bis zum 27.09.2026 blieb es
 * ohne Endstand-Meldung (§6, Grenze 4). Zwei Belege, einer genügt:
 * ein Ergebnis bei Status „other"/„cancelled", oder die Tabelle zählt für
 * die eigene Mannschaft mehr Spiele, als beendete Zeilen in der Staffel
 * stehen — dann gelten die ältesten vergangenen „other"/„cancelled"-Spiele
 * als gewertet, so viele, wie fehlen.
 */
export function gewerteteSpiele(
  teamId: string,
  spiele: Array<{ match_id: string; status: string; starts_at: string; phase_id: number | null; score_home: number | null; score_away: number | null }>,
  tabellen: Array<{ phase_id: number; rows: HandballStandingRow[] }>,
  jetzt = Date.now(),
): Set<string> {
  const kandidat = (m: (typeof spiele)[number]) => (m.status === 'other' || m.status === 'cancelled') && Date.parse(m.starts_at) < jetzt;
  const out = new Set<string>();
  for (const m of spiele) if (kandidat(m) && m.score_home !== null && m.score_away !== null) out.add(m.match_id);
  for (const t of tabellen) {
    const eigene = t.rows.find(r => r.teamId === teamId);
    if (!eigene) continue;
    const inStaffel = spiele.filter(m => m.phase_id === t.phase_id);
    const gezaehlt = inStaffel.filter(m => m.status === 'finished' || out.has(m.match_id)).length;
    let fehlen = eigene.played - gezaehlt;
    for (const m of inStaffel.filter(x => kandidat(x) && !out.has(x.match_id)).sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
      if (fehlen <= 0) break;
      out.add(m.match_id);
      fehlen--;
    }
  }
  return out;
}

/** Wie lange nach dem letzten Spiel die Saisonkarte noch geht — danach ist es Rückblick, keine Nachricht. */
export const SAISONKARTE_MAX_ALTER_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Frühestens so lange nach dem letzten Anwurf: nicht direkt hinter Endstand
 * und Spielbericht, sondern am Morgen danach — und bis dahin hat die Quelle
 * die Tabelle nachgezogen, aus der der Endplatz kommt.
 */
export const SAISONKARTE_MIN_ALTER_MS = 12 * 60 * 60 * 1000;

/**
 * Ist die Saison einer Mannschaft vorbei? Ja, wenn jedes Spiel beendet,
 * gewertet oder abgesetzt ist — und mindestens eines gespielt wurde.
 * `frisch` sagt zusätzlich, ob das letzte gespielte mindestens zwölf Stunden
 * und höchstens sieben Tage her ist: nur dann geht die Saisonkarte von sich
 * aus raus. Ein verlegtes
 * Nachholspiel hält die Saison offen, auch wenn es erst im Juni ist.
 */
export function saisonVorbei(team: Pick<HandballTeamView, 'matches'>, now = new Date()): { vorbei: boolean; frisch: boolean } {
  const spiele = team.matches;
  const fertig = (m: HandballMatchView) => m.status === 'finished' || m.status === 'cancelled' || m.rated;
  const gespielt = spiele.filter(m => m.status === 'finished' || m.rated);
  if (spiele.length === 0 || gespielt.length === 0 || !spiele.every(fertig)) return { vorbei: false, frisch: false };
  const letztes = gespielt.map(m => m.starts_at).sort().at(-1)!;
  const alter = now.getTime() - Date.parse(letztes);
  return { vorbei: true, frisch: alter >= SAISONKARTE_MIN_ALTER_MS && alter <= SAISONKARTE_MAX_ALTER_MS };
}

/** Halbzeitstand am Spiel merken — aus der Torfolge, gesehen vom Live-Takt oder, wenn der aus ist, vom Bot. */
export function setzeHalbzeit(teamId: string, matchId: string, home: number, away: number): void {
  db.update(handball_team_match).set({ halftime_home: home, halftime_away: away })
    .where(eq(handball_team_match.id, `${teamId}:${matchId}`)).run();
}

/** Torfolge am Spiel ablegen — `[]` heißt ausdrücklich „geholt, es gibt keine". */
export function setzeTorfolge(teamId: string, matchId: string, events: HandballMatchEventItem[]): void {
  db.update(handball_team_match).set({ events_payload: JSON.stringify(events) })
    .where(eq(handball_team_match.id, `${teamId}:${matchId}`)).run();
}

export function torfolgeAusZeile(payload: string | null): HandballMatchEventItem[] | null {
  if (!payload) return null;
  try {
    const roh = JSON.parse(payload) as unknown;
    return Array.isArray(roh) ? (roh as HandballMatchEventItem[]) : null;
  } catch {
    return null;
  }
}

/**
 * Torfolgen beendeter Spiele nachholen, in jedem Takt, höchstens drei: Der
 * Spielverlauf auf der Microsite (Wiki „Handball-Verfolgung (handball.net)“ §7.5) liest
 * sie aus der Datenbank — eine öffentliche Seite darf keinen Abruf nach
 * draußen auslösen. Eine leere Antwort und ein 404 werden als `[]`
 * gespeichert, damit ein Spiel ohne Torfolge (gewertet, abgebrochen) nicht
 * bei jedem Takt erneut gefragt wird; ein Leitungsfehler bleibt null.
 */
async function torfolgenNachholen(teamId: string): Promise<number> {
  const offen = db.select().from(handball_team_match)
    .where(and(eq(handball_team_match.team_id, teamId), eq(handball_team_match.status, 'finished'))).all()
    .filter(r => r.events_payload === null)
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
    .slice(0, TORFOLGEN_JE_LAUF);
  let fetched = 0;
  for (const r of offen) {
    try {
      const events = await fetchMatchEventList(r.match_id);
      fetched++;
      setzeTorfolge(teamId, r.match_id, events);
    } catch (err) {
      fetched++;
      const message = err instanceof Error ? err.message : String(err);
      // Nicht über den Text: Auch ein 404 der Startseite beim Token-Abruf nennt „HTTP 404“.
      if (err instanceof HandballNichtDaError) setzeTorfolge(teamId, r.match_id, []);
      else serviceLog.warn({ err: message }, `[handball] Torfolge für Spiel ${r.match_id} nicht abrufbar`);
    }
  }
  return fetched;
}

/** Wie oft der Live-Takt die Aufstellung mit Statistik holt — seltener als den Stand, ein Aufruf mehr je Spiel. */
const LIVE_AUFSTELLUNG_ALLE_MS = 2 * 60 * 1000;
/** Ereignisnamen ohne Zuordnung, die schon im Log stehen — je Name einmal je Prozess. */
const unbekannteEreignisse = new Set<string>();

/** Die eigene Seite einer Aufstellung als knappe Liste für die Live-Ansicht. */
function liveAufstellung(lineup: HandballLineup, teamId: string): HandballLiveSpieler[] | null {
  const seite = lineup.home.teamId === teamId ? lineup.home : lineup.away.teamId === teamId ? lineup.away : null;
  if (!seite) return null;
  return seite.players.map(p => ({
    playerId: p.playerId, number: p.number, isGoalkeeper: p.isGoalkeeper, goals: p.goals,
    sevenMeterGoals: p.sevenMeterGoals, sevenMeterAttempts: p.sevenMeterAttempts, twoMinutes: p.twoMinutes,
  }));
}

/**
 * Den Zwischenstand der laufenden Spiele einer Mannschaft holen und am Spiel
 * ablegen — die Live-Ansicht der Seite liest ihn aus der Datenbank, eine
 * öffentliche Seite löst keinen Abruf aus. Ein Aufruf je laufendem Spiel und
 * Takt, dazu alle zwei Minuten die Aufstellung mit Statistik; scheitert ein
 * Aufruf, bleibt der vorige Stand stehen.
 */
async function liveStandHolen(teamId: string): Promise<number> {
  const jetzt = Date.now();
  const zeilen = db.select().from(handball_team_match).where(eq(handball_team_match.team_id, teamId)).all();
  const laufend = zeilen.filter(r => laeuftGerade(r.status, r.starts_at, jetzt));
  // Kurz vor dem Anwurf (Live-Vorlauf) nur die Aufstellung — die Karte „Nächstes Spiel“ zeigt sie schon.
  const gleich = zeilen.filter(r => r.status === 'scheduled' && Date.parse(r.starts_at) > jetzt && Date.parse(r.starts_at) - jetzt <= LIVE_VORLAUF_MS);
  let fetched = 0;
  const vorherAus = (r: typeof handball_team_match.$inferSelect): { aufstellung?: HandballLiveSpieler[] | null; aufstellung_at?: string | null; minute?: string | null; uhr_seit?: string | null } => {
    try { return r.live_payload ? JSON.parse(r.live_payload) : {}; } catch { return {}; }
  };
  const aufstellungHolen = async (r: typeof handball_team_match.$inferSelect, vorher: ReturnType<typeof vorherAus>) => {
    let aufstellung = vorher.aufstellung ?? null;
    let aufstellungAt = vorher.aufstellung_at ?? null;
    if (!aufstellungAt || jetzt - Date.parse(aufstellungAt) >= LIVE_AUFSTELLUNG_ALLE_MS) {
      fetched++;
      try {
        aufstellung = liveAufstellung(await fetchLineups(r.match_id), teamId) ?? aufstellung;
        aufstellungAt = new Date().toISOString();
      } catch (err) {
        serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Live-Aufstellung für Spiel ${r.match_id} nicht abrufbar`);
      }
    }
    return { aufstellung, aufstellungAt };
  };
  for (const r of gleich) {
    const { aufstellung, aufstellungAt } = await aufstellungHolen(r, vorherAus(r));
    db.update(handball_team_match)
      .set({ live_payload: JSON.stringify({ home: null, away: null, minute: null, block: null, halftime: null, items: [], aufstellung, aufstellung_at: aufstellungAt, fetched_at: new Date().toISOString() }) })
      .where(eq(handball_team_match.id, r.id)).run();
  }
  for (const r of laufend) {
    fetched++;
    try {
      const { unbekannt, torArten, kurz, ...stand } = await fetchMatchLive(r.match_id);
      // ARC-3-101: Der Halbzeitstand gehört ans Spiel, nicht zum Bot — der Push der Seite braucht ihn auch ohne Telegram.
      if (stand.halftime) {
        if (r.halftime_home === null) merkeAnwurfSchaetzung(teamId, r.match_id, kurz);
        setzeHalbzeit(teamId, r.match_id, stand.halftime.home, stand.halftime.away);
      }
      for (const name of unbekannt) {
        if (unbekannteEreignisse.has(name)) continue;
        unbekannteEreignisse.add(name);
        serviceLog.info(`[handball] Ereignis ohne Zuordnung im Live-Ticker: „${name}“`);
      }
      for (const name of torArten) {
        if (unbekannteEreignisse.has(`tor:${name}`)) continue;
        unbekannteEreignisse.add(`tor:${name}`);
        serviceLog.info(`[handball] Tor-Art im Live-Ticker: „${name}“`);
      }
      const vorher = vorherAus(r);
      const { aufstellung, aufstellungAt } = await aufstellungHolen(r, vorher);
      // Die Spieluhr der Quelle steht zwischen zwei Ereignissen still; die Seite zählt ab hier weiter.
      const uhrSeit = stand.minute && stand.minute === vorher.minute && vorher.uhr_seit ? vorher.uhr_seit : new Date().toISOString();
      db.update(handball_team_match)
        .set({ live_payload: JSON.stringify({ ...stand, aufstellung, aufstellung_at: aufstellungAt, uhr_seit: uhrSeit, fetched_at: new Date().toISOString() }) })
        .where(eq(handball_team_match.id, r.id)).run();
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Zwischenstand für Spiel ${r.match_id} nicht abrufbar`);
    }
  }
  return fetched;
}

/**
 * Der Spielplan des nächsten Gegners, einmal je Tageslauf: seine letzten
 * Ergebnisse stehen nicht in der eigenen Datenbank, und die Microsite darf
 * sie nicht selbst holen. Eine Zeile je Gegner; ein alter Eintrag bleibt
 * stehen, wenn der Abruf scheitert (nach bestem Bemühen, wie in der
 * Ankündigung des Bots).
 */
async function gegnerSpielplanHolen(teamId: string, seasonId: number, schon: Set<string> = new Set()): Promise<number> {
  const jetzt = Date.now();
  const naechstes = db.select().from(handball_team_match)
    .where(eq(handball_team_match.team_id, teamId)).all()
    .filter(r => r.status === 'scheduled' && Date.parse(r.starts_at) + NACHFASSEN_BIS_MS > jetzt)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  const teil = `gegner:${teamId}`;
  // Erledigt erst, wo nichts mehr zu holen ist: Sonst begänne der Versuchszähler bei jedem Fehlschlag neu.
  const fertig = () => { teile.erledigt(teil); return 0; };
  if (!naechstes) return fertig();
  const gegner = naechstes.home_id === teamId ? naechstes.away_id : naechstes.home_id;
  // Testspiele gegen Mannschaften außerhalb von handball.net tragen die ID 0 — die Quelle antwortet darauf mit 422.
  if (!gegner || gegner === '0') return fertig();
  // Derselbe Gegner zweier Mannschaften (oder zweimal im selben Lauf): einmal holen.
  if (schon.has(gegner)) return fertig();
  schon.add(gegner);
  try {
    const spiele = await fetchTeamMatches(gegner, seasonId);
    const now = new Date().toISOString();
    db.insert(handball_opponent_form)
      .values({ team_id: gegner, season_id: seasonId, payload: JSON.stringify(spiele), fetched_at: now })
      .onConflictDoUpdate({ target: handball_opponent_form.team_id, set: { season_id: seasonId, payload: JSON.stringify(spiele), fetched_at: now } })
      .run();
    teile.erledigt(teil);
  } catch (err) {
    teilGescheitert(teil, err);
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Spielplan des Gegners ${gegner} nicht abrufbar`);
  }
  return 1;
}

/** Der gespeicherte Spielplan eines Gegners — null, solange der Tageslauf ihn nie geholt hat. */
export function opponentFormFor(opponentId: string): { matches: HandballMatch[] } | null {
  const row = db.select().from(handball_opponent_form).where(eq(handball_opponent_form.team_id, opponentId)).get();
  if (!row) return null;
  try {
    const roh = JSON.parse(row.payload) as unknown;
    return Array.isArray(roh) ? { matches: roh as HandballMatch[] } : null;
  } catch {
    return null;
  }
}

/**
 * Tabelle ablegen — und den Stand davor behalten, wenn er sich geändert hat:
 * „von 3 auf 2 geklettert" im Endstand und die Tendenzpfeile im Bild
 * brauchen den Vergleich. Ein unveränderter Abruf (der Tageslauf ohne
 * Spieltag) überschreibt den Vorstand nicht.
 */
function upsertStandings(phaseId: number, seasonId: number, competitionName: string, rows: HandballStandingRow[], history: HandballStandingRow[] = []): void {
  const now = new Date().toISOString();
  const payload = JSON.stringify(rows);
  const historyPayload = history.length > 0 ? JSON.stringify(history) : null;
  const existing = db.select().from(handball_standings).where(eq(handball_standings.phase_id, phaseId)).get();
  if (!existing) {
    db.insert(handball_standings)
      .values({ phase_id: phaseId, season_id: seasonId, competition_name: competitionName, payload, fetched_at: now, history_payload: historyPayload })
      .run();
    return;
  }
  const geaendert = existing.payload !== payload;
  db.update(handball_standings)
    .set({
      season_id: seasonId, competition_name: competitionName, payload, fetched_at: now,
      // Ein leerer Verlauf überschreibt keinen vorhandenen — die Quelle nennt ihn bei jedem Abruf ganz.
      ...(historyPayload ? { history_payload: historyPayload } : {}),
      ...(geaendert ? { previous_payload: existing.payload, previous_fetched_at: existing.fetched_at } : {}),
    })
    .where(eq(handball_standings.phase_id, phaseId))
    .run();
}

/**
 * Staffeln, in denen eine Mannschaft in der laufenden Saison spielt — aus ihren gespeicherten Spielen.
 * Die der Vorjahre bleiben in der Datenbank, abgerufen werden sie nicht mehr (ARC-4-107).
 */
function phasenVon(teamId: string): Array<{ phaseId: number; seasonId: number; name: string }> {
  const rows = db.select().from(handball_team_match).where(eq(handball_team_match.team_id, teamId)).all();
  const out = new Map<number, { phaseId: number; seasonId: number; name: string }>();
  for (const r of laufendeSaison(rows)) {
    if (r.phase_id !== null && !out.has(r.phase_id)) {
      out.set(r.phase_id, { phaseId: r.phase_id, seasonId: r.season_id, name: r.competition_name });
    }
  }
  return [...out.values()];
}

/** Was vom heutigen Lauf noch fehlt: `tabelle:<Staffel>`, `kader:<Team>`, `gegner:<Team>`. */
const teile = new TeilAbruf(berlinDay);

/** Hat die Quelle dazu nichts, wartet der Teil auf den nächsten Tag; sonst versucht es ein späterer Takt. */
function teilGescheitert(teil: string, err: unknown): void {
  if (err instanceof HandballEmptyError || err instanceof HandballNichtDaError) teile.aufgeben(teil, Date.now());
  else teile.nochmal(teil, Date.now());
}

/** Staffeln, deren Tabelle zuletzt nicht zu holen war, mit Namen — sichtbar im Betriebsstand, bis es gelingt. */
const ohneTabelle = new Map<number, string>();

/** So lange nach dem Anwurf wartet die Tabelle darauf, dass die Quelle ein beendetes Spiel einrechnet. */
const TABELLE_WARTET_MS = 24 * 60 * 60 * 1000;

/**
 * Fehlt in der gespeicherten Tabelle noch ein gerade beendetes Spiel einer eigenen Mannschaft? Ein
 * älteres Spiel zählt nicht: Eine Wertung außer Konkurrenz rechnet die Quelle nie ein.
 */
function tabelleHinkt(phaseId: number, jetzt: number): boolean {
  const tabelle = db.select().from(handball_standings).where(eq(handball_standings.phase_id, phaseId)).get();
  if (!tabelle) return false;
  const eigene = readTeamIds();
  let zeilen: HandballStandingRow[];
  try { zeilen = JSON.parse(tabelle.payload) as HandballStandingRow[]; } catch { return false; }
  const beendet = db.select().from(handball_team_match)
    .where(and(eq(handball_team_match.phase_id, phaseId), eq(handball_team_match.status, 'finished'))).all();
  return zeilen.some(z => {
    if (!eigene.includes(z.teamId)) return false;
    const spiele = beendet.filter(r => r.team_id === z.teamId);
    return spiele.length > z.played && spiele.some(r => jetzt - Date.parse(r.starts_at) < TABELLE_WARTET_MS);
  });
}

/** Eine Staffel holen und merken, ob sie noch einmal dran ist. Wirft, wenn die Quelle nicht antwortet. */
async function tabelleHolen(phase: { phaseId: number; seasonId: number; name: string }): Promise<number> {
  const teil = `tabelle:${phase.phaseId}`;
  try {
    const { current, history } = await fetchStandingsWithHistory(phase.phaseId, phase.seasonId);
    upsertStandings(phase.phaseId, phase.seasonId, phase.name, current, history);
  } catch (err) {
    teilGescheitert(teil, err);
    if (err instanceof HandballNichtDaError) {
      // Diese eine Staffel kennt die Quelle nicht: morgen wieder, und der übrige Lauf geht weiter.
      ohneTabelle.set(phase.phaseId, phase.name);
      serviceLog.warn({ staffel: phase.phaseId, saison: phase.seasonId }, '[handball] Tabelle gibt es bei der Quelle nicht (404)');
      return 0;
    }
    // Ein Pokal ohne Tabelle ist keine leere Tabelle, sondern keine.
    if (err instanceof HandballEmptyError) { ohneTabelle.delete(phase.phaseId); return 0; }
    ohneTabelle.set(phase.phaseId, phase.name);
    throw err;
  }
  ohneTabelle.delete(phase.phaseId);
  if (tabelleHinkt(phase.phaseId, Date.now())) teile.nochmal(teil, Date.now());
  else teile.erledigt(teil);
  return 1;
}

/**
 * `schon`: die Staffeln, die dieser Lauf bereits geholt hat. Spielen zwei
 * Mannschaften des Vereins in derselben Staffel, ist die Tabelle dieselbe —
 * ein Abruf genügt.
 */
async function tabellenHolen(teamId: string, schon: Set<number> = new Set()): Promise<number> {
  let fetched = 0;
  for (const phase of phasenVon(teamId)) {
    if (schon.has(phase.phaseId)) continue;
    fetched += await tabelleHolen(phase);
    schon.add(phase.phaseId);
  }
  return fetched;
}

/**
 * Die offenen Teile des Tageslaufs einer Mannschaft, die heute schon dran war (OBS-3-106). Ein
 * Ausfall hält den Lauf hier nicht auf: Der Live-Stand der übrigen ist wichtiger als eine Tabelle.
 * Eine Abweisung schon — die trifft alles.
 */
async function offeneTeileHolen(teamId: string, jetzt: number, schon: Set<number>): Promise<number> {
  let fetched = 0;
  const heute = berlinDay(new Date(jetzt));
  for (const phase of phasenVon(teamId)) {
    if (schon.has(phase.phaseId)) continue;
    const teil = `tabelle:${phase.phaseId}`;
    const stand = db.select({ at: handball_standings.fetched_at }).from(handball_standings).where(eq(handball_standings.phase_id, phase.phaseId)).get();
    const veraltet = !!stand && !teile.bekannt(teil, jetzt) && berlinDay(new Date(stand.at)) !== heute;
    if (!veraltet && !teile.faellig(teil, jetzt)) continue;
    schon.add(phase.phaseId);
    fetched++;
    try { await tabelleHolen(phase); } catch (err) {
      if (klassifiziereHandballFehler(err) === 'auth_error') throw err;
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Tabelle der Staffel ${phase.phaseId} nicht abrufbar — später noch einmal`);
    }
  }
  const saisonId = Math.max(0, ...phasenVon(teamId).map(p => p.seasonId));
  if (teile.faellig(`kader:${teamId}`, jetzt)) fetched += await kaderHolen(teamId, saisonId);
  if (teile.faellig(`gegner:${teamId}`, jetzt)) fetched += await gegnerSpielplanHolen(teamId, saisonId);
  return fetched;
}

/**
 * Kader nach bestem Bemühen: Ohne ihn stehen in den Bot-Texten Nummern statt
 * Namen — kein Grund, den Lauf rot zu machen. Ein Spieler, der aus dem Kader
 * verschwindet, bleibt in der Tabelle; ein alter Name ist besser als „Nr. 29".
 */
async function kaderHolen(teamId: string, seasonId: number): Promise<number> {
  try {
    const kader = await fetchRoster(teamId, seasonId);
    const now = new Date().toISOString();
    for (const e of kader) {
      db.insert(handball_roster)
        .values({
          id: `${teamId}:${e.playerId}`, team_id: teamId, player_id: e.playerId,
          first_name: e.firstName, last_name: e.lastName, number: e.number, role: e.role,
          season_id: seasonId, updated_at: now,
        })
        .onConflictDoUpdate({
          target: handball_roster.id,
          set: { first_name: e.firstName, last_name: e.lastName, number: e.number, role: e.role, season_id: seasonId, updated_at: now },
        })
        .run();
    }
    teile.erledigt(`kader:${teamId}`);
    return 1;
  } catch (err) {
    teilGescheitert(`kader:${teamId}`, err);
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Kader für Team ${teamId} nicht abrufbar`);
    return 1;
  }
}

/** Was noch nachzuholen ist — für `/status` des Betreibers. */
export function backlogFor(teamId: string): { lineupsMissing: number; logosMissing: number } {
  const rows = db.select().from(handball_team_match).where(eq(handball_team_match.team_id, teamId)).all();
  const lineupsMissing = rows.filter(r => r.status === 'finished' && !r.lineup_stored_at).length;
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.home_logo_url) ids.add(r.home_id);
    if (r.away_logo_url) ids.add(r.away_id);
  }
  const vorhanden = new Set(db.select({ id: handball_team_logo.team_id }).from(handball_team_logo).all().map(r => r.id));
  const logosMissing = [...ids].filter(id => !vorhanden.has(id)).length;
  return { lineupsMissing, logosMissing };
}

export interface HandballSyncResult {
  status: 'ok' | 'not_configured' | 'auth_error' | 'transient_error';
  teams: number;
  fetched: number;
  /** Bei einem Fehler die Ursache; bei `ok` die Mannschaften ohne Spielplan. */
  detail?: string;
}

/**
 * So viele vorübergehende Fehler verträgt ein Lauf, bevor er abbricht: Der erste trifft
 * eine Mannschaft, der zweite spricht für einen Ausfall der Quelle — dann nicht noch
 * für jede weitere Mannschaft auf die Zeitüberschreitung warten.
 */
const TEAM_FEHLER_JE_LAUF = 2;

/**
 * Ein Lauf des Hintergrund-Jobs. `force` überspringt die Tagesprüfung — für
 * den Knopf „Jetzt abrufen“ der Einstellungsseite — und das Backoff-Fenster.
 */
export async function syncHandballTeams(force = false): Promise<HandballSyncResult> {
  const teams = readTeamIds();
  if (teams.length === 0) return { status: 'not_configured', teams: 0, fetched: 0 };
  // PRF-2-006: Nach einem 403 (30 min) oder Ausfall (gestaffelt 1 bis 10 min) fragt der Takt handball.net nicht
  // erneut — vorher wiederholte jeder Takt den Abruf, im Live-Fenster jede Minute. Ein Lauf von
  // Hand (`force`: Knopf der Einstellungsseite) geht trotzdem raus. Gemeldet wird der Fehler des
  // letzten Laufs.
  const wartezeit = force ? 0 : backoff.remainingBackoffMs(BACKOFF_KEY);
  if (wartezeit > 0) {
    return { status: letzterFehlerStatus, teams: teams.length, fetched: 0, detail: `Pause nach Fehler, noch ${Math.ceil(wartezeit / 60_000)} min: ${lastError ?? ''}`.trim() };
  }

  const heute = berlinDay();
  const jetzt = Date.now();
  let fetched = 0;

  const alleZeilen = db.select().from(handball_team_match).all();
  // `updated_at` ist UTC, `heute` der Berliner Tag — beide im selben
  // Kalender vergleichen, sonst läuft der Tageslauf zwischen 0 und 2 Uhr
  // bei jedem Takt erneut.
  // Je Mannschaft: Eine später in TEAM_IDS ergänzte Mannschaft wartet sonst
  // bis zum nächsten Tag, weil die erste heute schon Zeilen hat.
  const heuteGeholt = new Set(alleZeilen.filter(r => berlinDay(new Date(r.updated_at)) === heute).map(r => r.team_id));
  const faellig = force ? teams : teams.filter(t => !heuteGeholt.has(t) && !ruht(t, jetzt));
  const mitPlan = new Set(alleZeilen.map(r => r.team_id));
  /** Mannschaften, die heute ihren Spielplan haben und in diesem Lauf nicht gescheitert sind. */
  const vollstaendig = new Set(force ? [] : heuteGeholt);
  let teamFehler: unknown = null;
  let aufbauFehler: unknown = null;
  let leerFehler: unknown = null;
  /** Mannschaft → Saison, für die dieser Lauf eine leere Spielliste bekam. */
  const leerImLauf = new Map<string, number>();
  /** Hat in diesem Lauf irgendeine Mannschaft Spiele geliefert? */
  let spieleErhalten = false;
  let voruebergehend = 0;
  /**
   * Der Fehler einer Mannschaft hält die übrigen nicht auf — außer die Quelle weist ab
   * (das trifft alle) oder es häuft sich. Gemeldet wird er nach dem Lauf. Eine leere Antwort
   * ist kein Fehler des Laufs, sondern ein Zustand der Mannschaft (`merkeLeere`) — erst wenn
   * keine einzige Mannschaft Spiele hat, ist es ein Ausfall der Quelle. Ein geänderter Aufbau
   * ist dagegen immer ein Zugangsfehler und nennt seine Ursache.
   */
  const merkeTeamFehler = (teamId: string, saisonId: number, err: unknown): void => {
    if (err instanceof HandballKeinSpielplanError) {
      leerFehler ??= err;
      // Das Nachfassen fragt auch die alte Saison — die neuere Auskunft bleibt.
      if (saisonId >= (leereSaison.get(teamId)?.saisonId ?? 0)) leereSaison.set(teamId, { saisonId, at: jetzt });
      leerImLauf.set(teamId, saisonId);
      return;
    }
    if (err instanceof HandballEmptyError) { aufbauFehler ??= err; return; }
    if (klassifiziereHandballFehler(err) === 'auth_error') throw err;
    if (++voruebergehend >= TEAM_FEHLER_JE_LAUF) throw err;
    serviceLog.warn({ team: teamId, err: err instanceof Error ? err.message : String(err) }, '[handball] Abruf einer Mannschaft gescheitert — die übrigen laufen weiter');
    teamFehler ??= err;
  };
  /** Alle leer: Ausfall. Sonst je Mannschaft merken und melden. */
  const leereAuswerten = (): void => {
    if (leerImLauf.size === 0) return;
    if (!spieleErhalten && !aufbauFehler && !teamFehler && teams.every(t => leerImLauf.has(t) || leereMannschaften.has(t))) {
      // Der Ausfall hat seine eigene Pause und Meldung; danach fragt der Lauf wieder alle.
      leereMannschaften.clear();
      throw leerFehler;
    }
    merkeLeere(leerImLauf, mitPlan, jetzt);
  };

  try {
    // --- Teil 1: der Tageslauf ----------------------------------------------
    if (faellig.length > 0) {
      const saison = await fetchActiveSeason();
      fetched++;
      const tabellenSchon = new Set<number>();
      const gegnerSchon = new Set<string>();
      for (const teamId of faellig) {
        try {
          fetched++;
          const spiele = await fetchTeamMatches(teamId, saison.id);
          spieleErhalten = true;
          uebernehmeSpielplan(teamId, saison.id, spiele);
          // Scheitert eine Tabelle, endet der Lauf dieser Mannschaft hier — die übrigen Teile holt dann ein späterer Takt.
          for (const p of phasenVon(teamId)) if (!tabellenSchon.has(p.phaseId)) teile.vormerken(`tabelle:${p.phaseId}`, jetzt);
          teile.vormerken(`kader:${teamId}`, jetzt);
          teile.vormerken(`gegner:${teamId}`, jetzt);
          fetched += await tabellenHolen(teamId, tabellenSchon);
          fetched += await kaderHolen(teamId, saison.id);
          fetched += await gegnerSpielplanHolen(teamId, saison.id, gegnerSchon);
          vollstaendig.add(teamId);
        } catch (err) {
          merkeTeamFehler(teamId, saison.id, err);
        }
      }
    }

    // --- Teil 1b: Altbestand nachholen, in jedem Takt -------------------------
    // Aufstellungen beendeter Spiele und Vereinslogos, die noch fehlen. Ohne
    // Fehlbestand kostet das keinen Aufruf; mit hängt es bewusst nicht am
    // Tageslauf, damit ein Umbau nicht bis morgen wartet.
    for (const teamId of teams) {
      fetched += await aufstellungenNachholen(teamId);
      fetched += await logosNachholen(teamId);
      fetched += await torfolgenNachholen(teamId);
    }

    // --- Teil 2: am Spieltag nachfassen ---------------------------------------
    // Nur für Mannschaften, deren Spiel läuft oder durch sein müsste. An
    // einem Tag ohne Spiel passiert hier nichts.
    // ARC-2-002: Die Saison kommt vom Spiel, das nachgefasst wird — nicht von
    // irgendeiner Zeile der Mannschaft. Nach einem Saisonwechsel lieferte die
    // erste Zeile die alte Saison, und das Nachfassen holte deren Spielplan.
    const nachzufassen = new Map<string, number>();
    for (const r of db.select().from(handball_team_match).all()) {
      if (!teams.includes(r.team_id) || leerImLauf.get(r.team_id) === r.season_id || ruht(r.team_id, jetzt, r.season_id)) continue;
      if (r.status !== 'scheduled' && r.status !== 'live' && r.status !== 'other') continue;
      const seit = jetzt - Date.parse(r.starts_at);
      if (seit < nachfassenAb() || seit >= NACHFASSEN_BIS_MS) continue;
      nachzufassen.set(r.team_id, Math.max(nachzufassen.get(r.team_id) ?? 0, r.season_id));
    }

    for (const [teamId, saisonId] of nachzufassen) {
      try {
        const vorher = db.select().from(handball_team_match)
          .where(and(eq(handball_team_match.team_id, teamId), eq(handball_team_match.status, 'finished'))).all().length;
        fetched++;
        const spiele = await fetchTeamMatches(teamId, saisonId);
        spieleErhalten = true;
        uebernehmeSpielplan(teamId, saisonId, spiele);
        vollstaendig.add(teamId);
        const nachher = db.select().from(handball_team_match)
          .where(and(eq(handball_team_match.team_id, teamId), eq(handball_team_match.status, 'finished'))).all().length;
        // Ein neu beendetes Spiel ändert die Tabelle — nachholen, bis es darin steht, nicht je Tick.
        if (nachher > vorher) for (const phase of phasenVon(teamId).filter(p => p.seasonId === saisonId)) teile.vormerken(`tabelle:${phase.phaseId}`, jetzt);
        fetched += await liveStandHolen(teamId);
      } catch (err) {
        merkeTeamFehler(teamId, saisonId, err);
      }
    }

    // --- Teil 3: was vom Tageslauf oder nach einem Endstand noch fehlt ----------
    const nachgeholt = new Set<number>();
    for (const teamId of teams) {
      if (!vollstaendig.has(teamId)) continue;
      fetched += await offeneTeileHolen(teamId, Date.now(), nachgeholt);
    }
    leereAuswerten();
    if (aufbauFehler) throw aufbauFehler;
    if (teamFehler) throw teamFehler;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = klassifiziereHandballFehler(err);
    const isAuth = status === 'auth_error';
    const bisher = backoff.snapshot(BACKOFF_KEY)?.consecutiveFailures ?? 0;
    const { consecutiveFailures, logAsError } = backoff.recordFailure(BACKOFF_KEY, isAuth ? AUTH_BACKOFF_MS : transientBackoffMs(bisher));
    letzterFehlerStatus = isAuth ? 'auth_error' : 'transient_error';
    const line = `[handball] ${isAuth ? 'Zugangsfehler' : 'Vorübergehender Fehler'} (#${consecutiveFailures}): ${message}`;
    if (logAsError) serviceLog.error(line); else serviceLog.warn(line);
    lastError = message;
    // Eine leere Antwort oder ein 403 erholt sich nicht von selbst und meldet
    // sofort; ein Zucken der Leitung erst ab dem dritten Lauf, wie in Todoteck
    // — nur geht die Meldung hier an die Admin-Chats des Bots (lib/alerts.ts).
    if (isAuth || consecutiveFailures >= DEFAULT_LOG_THRESHOLD) {
      // Ohne den Zähler: Sonst wäre jeder Text neu und die Entprellung in alerts.ts wirkungslos.
      void meldeBetreiber(HANDBALL_KIND, HANDBALL_LABEL, `${isAuth ? 'Zugangsfehler' : 'Vorübergehender Fehler'}: ${message}`);
    }
    return { status, teams: teams.length, fetched, detail: message };
  }

  backoff.recordSuccess(BACKOFF_KEY);
  lastError = null;
  entwarnung(HANDBALL_KIND);
  const leer = teams.filter(t => leereMannschaften.has(t));
  return { status: 'ok', teams: teams.length, fetched, ...(leer.length > 0 ? { detail: leerText(leer) } : {}) };
}

/** Die Sicht der verfolgten Mannschaft auf ein Spiel. */
export function ausTeamSicht(r: typeof handball_team_match.$inferSelect) {
  const heim = r.home_id === r.team_id;
  return {
    heim,
    eigenerName: heim ? anzeigeName(r.home_id, r.home_name) : anzeigeName(r.away_id, r.away_name),
    gegner: heim ? anzeigeName(r.away_id, r.away_name) : anzeigeName(r.home_id, r.home_name),
    eigeneTore: heim ? r.score_home : r.score_away,
    gegnerTore: heim ? r.score_away : r.score_home,
  };
}
