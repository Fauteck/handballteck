/**
 * Die Texte und Tastaturen des Handball-Bots — alles, was aus einer Mannschafts-
 * oder Spielsicht eine Nachricht (Telegram-HTML) oder eine Tastatur macht, ohne
 * etwas zu senden. Rein und ohne Zustand, deshalb das, was man testet; der
 * Bot (`handballBot.ts`) führt sie aus und reicht sie weiter.
 */

import { escapeHtml, type InlineKeyboard } from './telegramClient';
import { siteEnabled, siteUrl, publicUrl } from '../config';
import { type HandballLineup, type HandballLineupSide, type HandballMatch, type HandballMatchEvents } from './handballNetClient';
import { rosterFor, playerNames, matchTopScorers, playerMatchLog, tendenzReferenz, type HandballPlayerStats, type HandballRosterName, type HandballPlayerGame } from './handballStatistik';
import { type HandballChangeView } from './handballTeam';
import { spieldauerMin, type HandballMatchView, type HandballTeamView, type HandballStandingsView } from './handballSicht';
import { ohneTestspiele } from './handballSaison';
import type { HandballVenue } from './handballBotSenden';

// ---------------------------------------------------------------------------
// Texte — exportiert, weil sie das sind, was man testet
// ---------------------------------------------------------------------------

/** Der Bot, wie Telegram ihn kennt — von der Registrierung gesetzt, für die Fußzeile der Bilder und den Einladungslink gelesen. */
export const botIdentity: { username: string | null } = { username: null };

export const DATUM = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
export const DATUM_MIT_JAHR = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
/** Ab diesem Abstand steht das Jahr dabei — in der Winterpause wird „Sa., 12.09." sonst mehrdeutig. */
export const JAHR_AB_MS = 60 * 24 * 60 * 60 * 1000;

export function datum(d: Date, now: Date): string {
  return Math.abs(d.getTime() - now.getTime()) > JAHR_AB_MS ? DATUM_MIT_JAHR.format(d) : DATUM.format(d);
}
export const DATUM_LANG = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
export const ZEIT = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

export function gegnerVon(m: HandballMatchView): string {
  return m.is_home ? m.away_name : m.home_name;
}

/** Ein Stand klassisch: Heimmannschaft zuerst, wie auf dem Spielberichtsbogen und der Seite. */
export function standHeimGast(heim: number | null, gast: number | null): string {
  return `${heim ?? '–'}:${gast ?? '–'}`;
}

/**
 * Die Paarung klassisch mit Stand, Gastgeber vorn: „HV Erftstadt – HSG Wölfe
 * Voreifel 25:20". Die eigene Mannschaft steht unter `eigenerName`, der
 * Gegner unter dem Namen der Quelle. Unescaped — der Aufrufer escapt.
 */
export function paarungMitStand(eigenerName: string, m: HandballMatchView, heim: number | null, gast: number | null): string {
  const gegner = gegnerVon(m);
  return `${m.is_home ? eigenerName : gegner} – ${m.is_home ? gegner : eigenerName} ${standHeimGast(heim, gast)}`;
}

/** Der Ausgang aus Sicht der eigenen Mannschaft, als Wort. */
export function ausgangWort(m: HandballMatchView): string {
  return m.won === true ? 'Sieg' : m.won === false ? 'Niederlage' : 'Unentschieden';
}

export function wo(m: HandballMatchView): string {
  return m.round ? `${m.competition_name}, ${m.round}. Spieltag` : m.competition_name;
}

function heuteOderDatum(start: Date, now: Date): string {
  const tag = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return tag(start) === tag(now) ? 'heute' : `am ${DATUM_LANG.format(start)}`;
}

export function gegnerId(m: HandballMatchView): string {
  return m.is_home ? m.away_id : m.home_id;
}

/**
 * Was der Gegner-Steckbrief auswählt — Bot-Nachricht und Seite zeigen dasselbe, nur anders: seine
 * Tabellenzeile, seine letzten `anzahl` Ergebnisse (neueste zuerst) und alle bisherigen Duelle der
 * Saison. `ausser` ist das Spiel, um das es gerade geht; es zählt nicht mit.
 */
export function gegnerDaten(team: HandballTeamView, gid: string, ausser: string, gegnerSpiele: HandballMatch[] | null, anzahl: number) {
  const zeile = team.standings.flatMap(s => s.rows).find(r => r.teamId === gid);
  const letzte = (gegnerSpiele ?? [])
    .filter(g => g.status === 'finished' && g.scoreHome !== null && g.scoreAway !== null && g.id !== ausser)
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
    .slice(0, anzahl)
    .map(g => {
      const heim = g.homeId === gid;
      return { g, heim, eigene: heim ? g.scoreHome! : g.scoreAway!, andere: heim ? g.scoreAway! : g.scoreHome! };
    });
  const duelle = team.matches.filter(h => h.match_id !== ausser && (h.status === 'finished' || h.rated) && gegnerId(h) === gid
    && h.score_home !== null && h.score_away !== null);
  return { zeile, letzte, duelle };
}

/**
 * Zwei Zeilen zum Gegner, aus dem, was schon da ist: seine Zeile in der
 * gespeicherten Tabelle, das Hinspiel aus dem eigenen Spielplan — und, wenn
 * der Aufrufer sie mitbringt, seine letzten drei Ergebnisse (ein Abruf seines
 * Spielplans, eine Stunde vor dem Anwurf; nach bestem Bemühen).
 */
export function gegnerSteckbrief(team: HandballTeamView, m: HandballMatchView, gegnerSpiele: HandballMatch[] | null = null): string[] {
  const { zeile, letzte, duelle } = gegnerDaten(team, gegnerId(m), m.match_id, gegnerSpiele, 3);
  const zeilen: string[] = [];
  if (zeile) {
    zeilen.push(`Gegner: ${zeile.position}. Platz · ${zeile.won}-${zeile.drawn}-${zeile.lost} · ${zeile.goalsFor}:${zeile.goalsAgainst} Tore · ${zeile.points}:${2 * zeile.lost + zeile.drawn} Punkte`);
  }
  if (letzte.length > 0) {
    const eintraege = letzte.map(({ g, heim, eigene, andere }) => {
      const zeichen = eigene > andere ? '✅' : eigene < andere ? '❌' : '➖';
      return `${zeichen} ${g.scoreHome}:${g.scoreAway} ${heim ? 'gegen' : 'bei'} ${escapeHtml(heim ? g.awayName : g.homeName)}`;
    });
    zeilen.push(`Zuletzt: ${eintraege.join(' · ')}`);
  }
  if (duelle.length > 0) {
    const eintrag = duelle.map(h => `${standHeimGast(h.score_home, h.score_away)} (${h.is_home ? 'H' : 'A'})`);
    zeilen.push(`${duelle.length === 1 ? 'Hinspiel' : 'Bisher'}: ${eintrag.join(' · ')}`);
  }
  return zeilen;
}

/** Der gemeinsame Rumpf von Ankündigung und Spieltagsgruß: Gegner, Halle, ggf. Wettbewerb und Steckbrief. */
function spielText(team: HandballTeamView, m: HandballMatchView, kopf: string, wettbewerb: string | null, gegnerSpiele: HandballMatch[] | null): string {
  const zeilen = [kopf, m.is_home ? `gegen ${escapeHtml(gegnerVon(m))} (Heimspiel)` : `bei ${escapeHtml(gegnerVon(m))}`];
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  if (halle) zeilen.push(`📍 ${escapeHtml(halle)}`);
  if (wettbewerb !== null) zeilen.push(escapeHtml(wettbewerb));
  const steckbrief = gegnerSteckbrief(team, m, gegnerSpiele);
  if (steckbrief.length > 0) zeilen.push('', ...steckbrief);
  return zeilen.join('\n');
}

export function textAnkuendigung(team: HandballTeamView, m: HandballMatchView, now = new Date(), gegnerSpiele: HandballMatch[] | null = null): string {
  const start = new Date(m.starts_at);
  const kopf = `🤾 <b>${escapeHtml(team.name)}</b> spielt ${heuteOderDatum(start, now)} um ${ZEIT.format(start)} Uhr`;
  return spielText(team, m, kopf, wo(m), gegnerSpiele);
}

const BERLIN_TAG = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Berlin' });
const BERLIN_STUNDE = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Berlin' });
/** Ab dieser Berliner Stunde kommt der Spieltagsgruß — nicht vor dem Frühstück. */
const SPIELTAGSGRUSS_AB_STUNDE = 8;
/** Bis zum Anwurf muss mindestens so viel Zeit sein, sonst übernimmt die Ankündigung. */
const SPIELTAGSGRUSS_MIN_VORLAUF_MS = 4 * 60 * 60 * 1000;

/** Ob jetzt der Gruß am Spieltagsmorgen fällig ist: Anwurf heute, es ist nach acht Uhr, und bis dahin ist noch Zeit. */
export function spieltagsGrussFaellig(m: HandballMatchView, now: Date): boolean {
  const start = new Date(m.starts_at);
  if (BERLIN_TAG.format(start) !== BERLIN_TAG.format(now)) return false;
  if (Number(BERLIN_STUNDE.format(now)) < SPIELTAGSGRUSS_AB_STUNDE) return false;
  return start.getTime() - now.getTime() >= SPIELTAGSGRUSS_MIN_VORLAUF_MS;
}

/** Der Morgengruß am Spieltag: wann, wo, gegen wen — und der Steckbrief des Gegners. */
export function textSpieltag(team: HandballTeamView, m: HandballMatchView, gegnerSpiele: HandballMatch[] | null = null): string {
  const kopf = `☀️ <b>Spieltag!</b> ${escapeHtml(team.name)} spielt heute um ${ZEIT.format(new Date(m.starts_at))} Uhr`;
  return spielText(team, m, kopf, null, gegnerSpiele);
}

/**
 * Der Routen-Knopf unter der Ankündigung: Koordinaten der Halle, wie die
 * Quelle sie führt; ohne Koordinaten die Anschrift als Suchbegriff.
 */
export function routenTastatur(m: HandballMatchView): InlineKeyboard | null {
  const knopf = routenKnopf(m);
  return knopf ? { inline_keyboard: [[knopf]] } : null;
}

function routenKnopf(m: HandballMatchView): { text: string; url: string } | null {
  const ziel = m.venue_lat !== null && m.venue_lon !== null ? `${m.venue_lat},${m.venue_lon}` : m.venue_address;
  return ziel ? { text: '🗺 Route (Google Maps)', url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ziel)}` } : null;
}

/**
 * Die Mannschaftsseite der Microsite, gesprungen auf „Nächstes Spiel“
 * (`<Wurzel>/<Team-ID>/#naechstes`) — dort steht vor dem Anwurf das Spiel
 * und währenddessen der Live-Ticker, der sich selbst aktualisiert. Null,
 * solange die Microsite nicht freigegeben ist.
 */
export function liveSeiteUrl(teamId: string): string | null {
  const seite = teamSeiteUrl(teamId);
  return seite && `${seite}#naechstes`;
}

/** Die eigene Seite eines Spiels auf der Microsite, mit Verlauf und Torschützen; null, solange sie nicht freigegeben ist. */
export function spielSeiteUrl(teamId: string, matchId: string): string | null {
  const seite = teamSeiteUrl(teamId);
  return seite && `${seite}spiel/${encodeURIComponent(matchId)}`;
}

function teamSeiteUrl(teamId: string): string | null {
  return siteEnabled() ? `${siteUrl() ?? publicUrl()}/${encodeURIComponent(teamId)}/` : null;
}

/** Route und Live-Seite in einer Zeile — was davon da ist. */
function routeUndLive(teamId: string, m: HandballMatchView): InlineKeyboard['inline_keyboard'] {
  const live = liveSeiteUrl(teamId);
  const zeile = [routenKnopf(m), live ? { text: '⏱ Live-Seite', url: live } : null].filter((k): k is { text: string; url: string } => k !== null);
  return zeile.length > 0 ? [zeile] : [];
}

/** Die Halle eines Spiels als Ort (`/halle`) — nur mit Koordinaten; Telegram verlangt Name und Anschrift. */
export function halleAlsOrt(m: HandballMatchView): HandballVenue | null {
  if (m.venue_lat === null || m.venue_lon === null) return null;
  const title = m.venue_name || 'Halle';
  return { latitude: m.venue_lat, longitude: m.venue_lon, title, address: m.venue_address || title };
}

/** Unter der Karte zum nächsten Spiel und unter dem Spieltagsgruß: Route und Live-Seite. */
export function spielTastatur(teamId: string, m: HandballMatchView): InlineKeyboard | null {
  const zeilen = routeUndLive(teamId, m);
  return zeilen.length > 0 ? { inline_keyboard: zeilen } : null;
}

export function textHalbzeit(team: HandballTeamView, m: HandballMatchView, halbzeit: { home: number; away: number }): string {
  const eigene = m.is_home ? halbzeit.home : halbzeit.away;
  const andere = m.is_home ? halbzeit.away : halbzeit.home;
  const lage = eigene > andere ? 'vorn' : eigene < andere ? 'hinten' : 'gleichauf';
  return `⏸ <b>Halbzeit: ${escapeHtml(paarungMitStand(team.name, m, halbzeit.home, halbzeit.away))}</b> — ${lage}`;
}

export function textAenderung(team: HandballTeamView, m: HandballMatchView, c: HandballChangeView): string {
  const alt = new Date(c.old_starts_at);
  const neu = new Date(c.new_starts_at);
  const wann = (d: Date) => `${DATUM_LANG.format(d)}, ${ZEIT.format(d)} Uhr`;
  const paarung = `${escapeHtml(team.name)} ${m.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(m))}`;
  if (c.kind === 'cancelled') {
    return `❌ <b>Spiel abgesetzt:</b> ${paarung}\nwar angesetzt für ${wann(alt)} · ${escapeHtml(wo(m))}`;
  }
  if (c.kind === 'postponed') {
    return `📅 <b>Spiel verschoben:</b> ${paarung}\nwar angesetzt für ${wann(alt)} — ein neuer Termin steht noch nicht fest.`;
  }
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  return [
    `📅 <b>Spiel verlegt:</b> ${paarung}`,
    `ursprünglich ${wann(alt)}`,
    `jetzt <b>${wann(neu)}</b>${halle ? ` · 📍 ${escapeHtml(halle)}` : ''}`,
  ].join('\n');
}

function bilanzZeile(p: HandballPlayerStats): string {
  const teile = [`${p.goals} Tore in ${p.games} Spiel${p.games === 1 ? '' : 'en'}`];
  if (p.sevenMeterAttempts > 0) teile.push(`${p.sevenMeterGoals}/${p.sevenMeterAttempts} Siebenmeter`);
  if (p.twoMinutes > 0) teile.push(`${p.twoMinutes}× 2 min`);
  return teile.join(' · ');
}

/** Auf wen ein Name passt: Teil des Namens, Groß/Klein egal, oder die Nummer. */
export function spielerTreffer(stats: HandballPlayerStats[], suche: string): HandballPlayerStats[] {
  const q = suche.trim().toLowerCase();
  if (!q) return [];
  return stats.filter(p => p.playerId === suche.trim() || p.name.toLowerCase().includes(q) || String(p.number) === q);
}

/**
 * `/spieler` ohne Namen: die Torschützenliste der Saison. Mit Namen: die
 * Bilanz derer, auf die der Name passt (Teil des Namens, Groß/Klein egal) —
 * bei mehreren Treffern alle, kurz.
 */
export function textSpieler(team: HandballTeamView, stats: HandballPlayerStats[], suche: string): string {
  if (stats.length === 0) {
    return `<b>${escapeHtml(team.name)}</b>\nNoch keine Aufstellung gespeichert — sie kommt mit dem nächsten Spiel (und der Altbestand mit dem nächsten Tageslauf).`;
  }
  const q = suche.trim().toLowerCase();
  const schnitt = (p: HandballPlayerStats) => (p.goals / Math.max(1, p.games)).toFixed(1).replace('.', ',');
  if (!q) {
    const zeilen = stats.filter(p => p.goals > 0).slice(0, 10)
      .map((p, i) => `${i + 1}. ${escapeHtml(p.name)} — ${p.goals} (${p.games} Sp., ${schnitt(p)}/Spiel)`);
    return [
      `<b>${escapeHtml(team.name)}</b> — Torschützen der Saison`,
      ...(zeilen.length > 0 ? zeilen : ['Noch kein Tor gespeichert.']),
      'Für einen Spieler: /spieler Name',
    ].join('\n');
  }
  const treffer = spielerTreffer(stats, suche);
  if (treffer.length === 0) return `Zu „${escapeHtml(suche.trim())}" habe ich keinen Spieler mit Einsatz in dieser Saison.`;
  if (treffer.length === 1) {
    const p = treffer[0];
    const verlauf = playerMatchLog(team.team_id, p.playerId);
    const zeilen = [`<b>${escapeHtml(p.name)}</b> (Nr. ${p.number}) — ${escapeHtml(team.name)}`, `${bilanzZeile(p)} · ${schnitt(p)} pro Spiel`];
    if (verlauf.length > 1) zeilen.push(`Tore je Spiel: ${verlauf.map(v => String(v.goals)).join(' · ')}`);
    const bestes = [...verlauf].sort((a, b) => b.goals - a.goals)[0];
    if (bestes && bestes.goals > 0 && verlauf.length > 1) zeilen.push(`Bestes Spiel: ${bestes.goals} ${bestes.isHome ? 'gegen' : 'bei'} ${escapeHtml(bestes.opponent)}`);
    return zeilen.join('\n');
  }
  return treffer.slice(0, 8).map(p => `<b>${escapeHtml(p.name)}</b> — ${bilanzZeile(p)}`).join('\n');
}

export function eigeneSeite(lineup: HandballLineup, teamId: string): HandballLineupSide | null {
  if (lineup.home.teamId === teamId) return lineup.home;
  if (lineup.away.teamId === teamId) return lineup.away;
  return null;
}

/** Name aus dem Kader über die ID; ohne Treffer bleibt die Nummer. */
export type NameLookup = (playerId: string) => string | null;

export function namenAus(teamId: string): NameLookup {
  const kader = playerNames(teamId);
  return id => kader.get(id) ?? null;
}

export function spieler(p: { playerId: string; number: number; isGoalkeeper: boolean; isCaptain: boolean }, name: NameLookup): string {
  const zusatz = [p.isGoalkeeper ? 'TW' : null, p.isCaptain ? 'C' : null].filter(Boolean).join(', ');
  const n = name(p.playerId);
  const kern = n ? `${p.number} ${escapeHtml(n)}` : `Nr. ${p.number}`;
  return zusatz ? `${kern} (${zusatz})` : kern;
}

export function textAufstellung(team: HandballTeamView, m: HandballMatchView, seite: HandballLineupSide, name: NameLookup = namenAus(team.team_id)): string {
  const ohneNamen = seite.players.filter(p => !name(p.playerId)).length;
  const zeilen = [
    `📋 <b>Aufstellung ${escapeHtml(team.name)}</b> ${m.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(m))}`,
    seite.players.map(p => spieler(p, name)).join('\n'),
    `${seite.players.length} Spieler${seite.staffCount > 0 ? `, ${seite.staffCount} an der Bank` : ''}`,
  ];
  if (ohneNamen === seite.players.length) {
    zeilen.push('Namen fehlen noch — der Kader wird beim nächsten Tageslauf geholt.');
  }
  return zeilen.join('\n');
}

/**
 * „Weiter Platz 1, Vorsprung 3 Punkte" / „von 3 auf 2 geklettert" — aus dem
 * Vergleich der gespeicherten Tabelle mit ihrem Stand davor. Null, solange
 * es keinen Vorstand gibt oder die Tabelle sich nicht bewegt hat.
 */
export function tabellenBewegung(team: HandballTeamView): string | null {
  const s = team.standings[0];
  if (!s) return null;
  // Gemessen am Stand nach dem vorigen Spieltag (`tendenzReferenz`); der
  // letzte geänderte Abruf bleibt der Rückfall für Tabellen ohne Verlauf.
  const referenz = tendenzReferenz(s) ?? s.previous_rows;
  if (!referenz) return null;
  const jetzt = s.rows.find(r => r.teamId === team.team_id);
  const davor = referenz.find(r => r.teamId === team.team_id);
  if (!jetzt || !davor || jetzt.played === davor.played) return null;
  const teile: string[] = [];
  if (jetzt.position === davor.position) teile.push(`weiter Platz ${jetzt.position}`);
  else if (jetzt.position < davor.position) teile.push(`von Platz ${davor.position} auf ${jetzt.position} geklettert`);
  else teile.push(`von Platz ${davor.position} auf ${jetzt.position} gerutscht`);
  if (jetzt.position === 1) {
    const zweiter = s.rows.find(r => r.position === 2);
    if (zweiter) teile.push(`Vorsprung ${jetzt.points - zweiter.points} Punkt${jetzt.points - zweiter.points === 1 ? '' : 'e'}`);
  } else {
    const erster = s.rows.find(r => r.position === 1);
    if (erster) teile.push(`${erster.points - jetzt.points} Punkt${erster.points - jetzt.points === 1 ? '' : 'e'} hinter Platz 1`);
  }
  const text = teile.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface EndstandExtras {
  /** Bilanz der Spieler **vor** diesem Spiel — für „erstes Saisontor". */
  vorher?: HandballPlayerStats[] | null;
  bewegung?: string | null;
}

export function textEndstand(team: HandballTeamView, m: HandballMatchView, seite: HandballLineupSide | null, name: NameLookup = namenAus(team.team_id), extras: EndstandExtras = {}): string {
  const ohneStand = m.score_home === null || m.score_away === null;
  const zusatz = m.rated ? ' (gewertet)' : '';
  // Klassisch: Gastgeber vorn, dann der Ausgang aus Sicht der eigenen Mannschaft.
  const zeilen = [
    ohneStand
      ? `🏁 <b>${escapeHtml(team.name)}: Spiel gewertet</b> ${m.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(m))}`
      : `🏁 <b>${escapeHtml(paarungMitStand(team.name, m, m.score_home, m.score_away))}</b> · ${ausgangWort(m)}${zusatz}`,
  ];
  if (m.rated) {
    zeilen.push(ohneStand
      ? `handball.net hat das Spiel nicht zu Ende gemeldet („${escapeHtml(m.status_name || m.status)}"), die Tabelle zählt es aber — das Ergebnis steht dort noch nicht.`
      : `handball.net führt das Spiel als „${escapeHtml(m.status_name || m.status)}", aber mit Ergebnis — Abbruch oder Nichtantreten, von der Spielleitung gewertet.`);
  }
  if (m.halftime_home !== null && m.halftime_away !== null) {
    zeilen.push(`Halbzeit ${standHeimGast(m.halftime_home, m.halftime_away)}`);
  }
  const schuetzen = (seite?.players ?? []).filter(p => p.goals > 0).sort((a, b) => b.goals - a.goals || a.number - b.number);
  const wer = (p: { playerId: string; number: number }) => { const n = name(p.playerId); return n ? escapeHtml(n) : `Nr. ${p.number}`; };
  if (schuetzen.length > 0) {
    zeilen.push(`Tore: ${schuetzen.map(p => `${wer(p)} ${p.goals}${p.sevenMeterGoals > 0 ? ` (${p.sevenMeterGoals}× 7m)` : ''}`).join(', ')}`);
    // Spieler des Spiels: der beste Torschütze, mit Siebenmeter-Quote, wenn er welche hatte.
    const bester = schuetzen[0];
    const quote = bester.sevenMeterAttempts > 0 ? `, ${bester.sevenMeterGoals}/${bester.sevenMeterAttempts} Siebenmeter` : '';
    zeilen.push(`⭐ Spieler des Spiels: ${wer(bester)} mit ${bester.goals} Tor${bester.goals === 1 ? '' : 'en'}${quote}`);
    if (extras.vorher && extras.vorher.length > 0) {
      const bisherige = new Map(extras.vorher.map(p => [p.playerId, p.goals]));
      const erste = schuetzen.filter(p => (bisherige.get(p.playerId) ?? 0) === 0 && bisherige.has(p.playerId)).map(wer);
      if (erste.length > 0) zeilen.push(`🎯 Erstes Saisontor: ${erste.join(', ')}`);
    }
  }
  if (extras.bewegung) zeilen.push(`📊 ${escapeHtml(extras.bewegung)}`);
  zeilen.push(escapeHtml(wo(m)));
  zeilen.push(`<a href="${m.url}">handball.net</a>`);
  return zeilen.join('\n');
}

/** Ein Bot-Text ohne Telegram-HTML — für den Cockpit-Tab, der Zeilen statt Markup zeigt. */
export function alsKlartext(html: string): string[] {
  return html.replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map(z => z.trimEnd()).filter(z => z.length > 0);
}

/** 27,7 statt 27.7 — Zahlen im Bot sind deutsch. */
export function komma(n: number): string {
  return n.toFixed(1).replace('.', ',');
}

/** Tore der eigenen Mannschaft und des Gegners in einem Spiel mit Stand. */
const eigeneTore = (m: HandballMatchView) => (m.is_home ? m.score_home! : m.score_away!);
const andereTore = (m: HandballMatchView) => (m.is_home ? m.score_away! : m.score_home!);
const eigeneHz = (m: HandballMatchView) => (m.is_home ? m.halftime_home! : m.halftime_away!);
const andereHz = (m: HandballMatchView) => (m.is_home ? m.halftime_away! : m.halftime_home!);

/** Siege, Unentschieden, Niederlagen und Tore — für den Text und die Saisonkarte dieselbe Rechnung. */
export function bilanz(spiele: HandballMatchView[]): { s: number; u: number; n: number; tf: number; ta: number } {
  const s = spiele.filter(m => m.won === true).length;
  const n = spiele.filter(m => m.won === false).length;
  return { s, u: spiele.length - s - n, n, tf: spiele.reduce((a, m) => a + eigeneTore(m), 0), ta: spiele.reduce((a, m) => a + andereTore(m), 0) };
}

/** Der höchste Sieg; Wertungen sind keine Bestmarke. Null ohne einen Sieg. */
export function hoechsterSieg(spiele: HandballMatchView[]): HandballMatchView | null {
  const bester = spiele.filter(m => !m.rated).sort((a, b) => (eigeneTore(b) - andereTore(b)) - (eigeneTore(a) - andereTore(a)))[0];
  return bester && eigeneTore(bester) > andereTore(bester) ? bester : null;
}

/** Die längste Serie der Spiele, die zählen, und die, die am Ende noch läuft. */
function serien(spiele: HandballMatchView[], zaehlt: (m: HandballMatchView) => boolean): { laengste: number; laufend: number } {
  let laufend = 0; let laengste = 0;
  for (const m of spiele) {
    laufend = zaehlt(m) ? laufend + 1 : 0;
    laengste = Math.max(laengste, laufend);
  }
  return { laengste, laufend };
}

/**
 * `/rekorde`: die Bestmarken der Saison aus dem gespeicherten Spielplan und
 * den aufgehobenen Aufstellungen. Was `/saison` schon nennt (höchster Sieg,
 * längste Serie), steht hier noch einmal — die Liste soll für sich stehen.
 */
export function textRekorde(team: HandballTeamView, spiele: HandballPlayerGame[], now = new Date()): string {
  // Ohne Testspiele: Ein 40:15 in der Vorbereitung ist kein Rekord der Saison.
  // Wertungen zählen für die Serien, sind aber keine Bestmarken (kein 20:0 als „höchster Sieg“).
  const mitWertung = ohneTestspiele(team.matches.filter(m => (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null));
  const gespielt = mitWertung.filter(m => !m.rated);
  if (gespielt.length === 0) return `<b>${escapeHtml(team.name)}</b>\nNoch kein Spiel in dieser Saison — Rekorde gibt es ab dem ersten.`;
  const wann = (m: HandballMatchView) => `${standHeimGast(m.score_home, m.score_away)} ${m.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(m))} (${datum(new Date(m.starts_at), now)})`;
  const nach = (f: (m: HandballMatchView) => number, richtung: 1 | -1) => [...gespielt].sort((a, b) => richtung * (f(b) - f(a)))[0];
  const zeilen = [`🏆 <b>${escapeHtml(team.name)}</b> — Rekorde der Saison`];
  const sieg = hoechsterSieg(gespielt);
  if (sieg) zeilen.push(`Höchster Sieg: ${wann(sieg)}`);
  const niederlage = nach(m => eigeneTore(m) - andereTore(m), -1);
  if (eigeneTore(niederlage) < andereTore(niederlage)) zeilen.push(`Höchste Niederlage: ${wann(niederlage)}`);
  zeilen.push(`Meiste eigene Tore: ${wann(nach(eigeneTore, 1))}`);
  zeilen.push(`Wenigste Gegentore: ${wann(nach(andereTore, -1))}`);
  const torreich = nach(m => eigeneTore(m) + andereTore(m), 1);
  zeilen.push(`Torreichstes Spiel: ${wann(torreich)} — ${eigeneTore(torreich) + andereTore(torreich)} Tore`);
  const mitHz = gespielt.filter(m => m.halftime_home !== null && m.halftime_away !== null);
  if (mitHz.length > 0) {
    const beste = [...mitHz].sort((a, b) => (eigeneHz(b) - andereHz(b)) - (eigeneHz(a) - andereHz(a)))[0];
    zeilen.push(`Beste erste Halbzeit: ${standHeimGast(beste.halftime_home, beste.halftime_away)} ${beste.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(beste))}`);
  }
  const bestes = spiele[0];
  if (bestes && bestes.goals > 0) {
    const m = gespielt.find(x => x.match_id === bestes.matchId);
    zeilen.push(`Meiste Tore eines Spielers: ${bestes.goals} — ${escapeHtml(bestes.name)}${m ? ` ${m.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(m))}` : ''}`);
  }
  const siebener = [...spiele].sort((a, b) => b.sevenMeterGoals - a.sevenMeterGoals)[0];
  if (siebener && siebener.sevenMeterGoals > 1) zeilen.push(`Meiste Siebenmeter-Tore in einem Spiel: ${siebener.sevenMeterGoals} — ${escapeHtml(siebener.name)}`);
  const siege = serien(mitWertung, m => m.won === true);
  const ohne = serien(mitWertung, m => m.won !== false);
  if (siege.laengste > 1) zeilen.push(`Längste Siegesserie: ${siege.laengste} Spiele${siege.laufend === siege.laengste ? ' — läuft noch' : ''}`);
  if (ohne.laengste > siege.laengste && ohne.laengste > 1) zeilen.push(`Längste Serie ohne Niederlage: ${ohne.laengste} Spiele${ohne.laufend === ohne.laengste ? ' — läuft noch' : ''}`);
  return zeilen.join('\n');
}

/**
 * Die Saisonbilanz aus dem gespeicherten Spielplan — Siege, Tore, Heim gegen
 * Auswärts, höchster Sieg, längste Serie. Nichts davon braucht einen Abruf.
 */
export function textSaison(team: HandballTeamView): string {
  const mitTests = team.matches.filter(m => (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null);
  // Ohne Testspiele, damit die Bilanz zur Tabelle darunter passt (dort zählen sie nicht).
  const gespielt = ohneTestspiele(mitTests);
  const tests = mitTests.length - gespielt.length;
  if (gespielt.length === 0) return `<b>${escapeHtml(team.name)}</b>\nNoch kein Spiel in dieser Saison.`;
  const alle = bilanz(gespielt);
  const heim = bilanz(gespielt.filter(m => m.is_home));
  const ausw = bilanz(gespielt.filter(m => !m.is_home));
  const punkte = alle.s * 2 + alle.u;
  const bester = hoechsterSieg(gespielt);
  const { laengste, laufend } = serien(gespielt, m => m.won === true);
  const zeilen = [
    `<b>${escapeHtml(team.name)}</b> — Saison ${team.championship_name ? escapeHtml(team.championship_name) : ''}`.trimEnd(),
    `${gespielt.length} Spiel${gespielt.length === 1 ? '' : 'e'}: ${alle.s} Siege, ${alle.u} Unentschieden, ${alle.n} Niederlagen · ${punkte}:${gespielt.length * 2 - punkte} Punkte${tests > 0 ? ` · ohne ${tests} Testspiel${tests === 1 ? '' : 'e'}` : ''}`,
    `Tore ${alle.tf}:${alle.ta} · Schnitt ${komma(alle.tf / gespielt.length)} : ${komma(alle.ta / gespielt.length)}`,
    `Heim ${heim.s}-${heim.u}-${heim.n} (${heim.tf}:${heim.ta}) · Auswärts ${ausw.s}-${ausw.u}-${ausw.n} (${ausw.tf}:${ausw.ta})`,
  ];
  // Der Schnitt je Halbzeit — nur aus Spielen, deren Halbzeitstand der Bot gesehen hat.
  const mitHz = gespielt.filter(m => m.halftime_home !== null && m.halftime_away !== null);
  if (mitHz.length > 0) {
    const n = mitHz.length;
    const hz1 = { f: mitHz.reduce((a, m) => a + eigeneHz(m), 0) / n, a: mitHz.reduce((a, m) => a + andereHz(m), 0) / n };
    const hz2 = { f: mitHz.reduce((a, m) => a + eigeneTore(m) - eigeneHz(m), 0) / n, a: mitHz.reduce((a, m) => a + andereTore(m) - andereHz(m), 0) / n };
    const basis = n < gespielt.length ? ` (${n} Spiel${n === 1 ? '' : 'e'} mit Halbzeitstand)` : '';
    zeilen.push(`1. Halbzeit Ø ${komma(hz1.f)}:${komma(hz1.a)} · 2. Halbzeit Ø ${komma(hz2.f)}:${komma(hz2.a)}${basis}`);
  }
  if (bester) {
    zeilen.push(`Höchster Sieg: ${standHeimGast(bester.score_home, bester.score_away)} ${bester.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(bester))}`);
  }
  if (laengste > 1) zeilen.push(`Längste Siegesserie: ${laengste} Spiele${laufend === laengste ? ' — und sie läuft noch' : ''}`);
  else if (laufend === 1) zeilen.push('Das letzte Spiel gewonnen.');
  const zeile = team.standings.flatMap(s => s.rows).find(r => r.teamId === team.team_id);
  if (zeile) zeilen.push(`Tabelle: Platz ${zeile.position} mit ${zeile.points} Punkten`);
  return zeilen.join('\n');
}

/** `/live`: der Zwischenstand aus der Torfolge, mit Minute und Halbzeit. */
export function textLive(team: HandballTeamView, m: HandballMatchView, events: HandballMatchEvents): string {
  if (!events.latest || events.count === 0) {
    return `⏱ ${escapeHtml(team.name)} ${m.is_home ? 'gegen' : 'bei'} ${escapeHtml(gegnerVon(m))} — die Torfolge ist noch leer, der Zeitnehmer hat noch nichts eingetragen.`;
  }
  const minute = events.latestMinute ? `${events.latestMinute.split(':')[0].replace(/^0/, '')}. Minute` : null;
  const wo = [minute, events.latestBlock].filter(Boolean).join(', ');
  return `⏱ <b>${escapeHtml(paarungMitStand(team.name, m, events.latest.home, events.latest.away))}</b>${wo ? ` — ${escapeHtml(wo)}` : ''}${events.halftime ? `\nHalbzeit ${standHeimGast(events.halftime.home, events.halftime.away)}` : ''}`;
}

/**
 * Der Sockel der SEQUENCE. Kalender nehmen nur höhere Nummern an: Bis Dezember 2026 stand hier eine
 * Minutenzahl unter 100000, dann 100000. Mit der Dauer je Bereich (UXA-4-220) hebt der neue Sockel
 * jeden schon importierten Termin genau einmal an. Ändert sich wieder die Bauart aller Termine, den Sockel erhöhen, nie senken.
 */
const SEQUENCE_AB = 200_000;

/**
 * Der Spielplan als Kalenderdatei (RFC 5545), zum Import ins Telefon. Eine
 * neue Datei bei jedem `/kalender`; wer sie nach einer Verlegung erneut
 * holt, bekommt dieselben UIDs mit höherer SEQUENCE, und der Kalender
 * ersetzt den Termin statt ihn zu verdoppeln. SEQUENCE zählt, wie oft
 * sich Termin, Halle, Namen oder Absage des Spiels geändert haben (COM-3-103); ohne Änderung bleibt die Datei gleich.
 * Auch eine neue Spieldauer zählt sie hoch (`spieldauerAbgleichen`).
 */
export function icsKalender(team: HandballTeamView): string {
  const stamp = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  // Zeilenumbrüche werden `\n`, auch ein einzelnes \r: Es beendete sonst die Zeile. Andere
  // Steuerzeichen verbietet RFC 5545 im Text (SEC-4-105).
  const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n').replace(/\p{Cc}/gu, '');
  const zeilen = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Handballteck//Bot//DE', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(team.name)}`];
  const dauerMs = spieldauerMin(team) * 60 * 1000;
  for (const m of team.matches) {
    if (m.status === 'cancelled') continue;
    const start = new Date(m.starts_at);
    const ende = new Date(start.getTime() + dauerMs);
    const titel = `${m.home_name} – ${m.away_name}${m.status === 'postponed' ? ' (verschoben)' : ''}`;
    const ort = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
    zeilen.push(
      'BEGIN:VEVENT',
      `UID:handball-${m.match_id}@todoteck`,
      `DTSTAMP:${stamp(new Date().toISOString())}`,
      `DTSTART:${stamp(start.toISOString())}`,
      `DTEND:${stamp(ende.toISOString())}`,
      `SUMMARY:${esc(titel)}`,
      ...(ort ? [`LOCATION:${esc(ort)}`] : []),
      `DESCRIPTION:${esc(`${wo(m)}\n${m.url}`)}`,
      `SEQUENCE:${SEQUENCE_AB + m.ics_sequence}`,
      'END:VEVENT',
    );
  }
  zeilen.push('END:VCALENDAR');
  return zeilen.join('\r\n') + '\r\n';
}

export function textSpiele(teams: HandballTeamView[], now = new Date()): string {
  const bloecke = teams.map(team => {
    const kommend = team.matches
      .filter(m => (m.status === 'scheduled' || m.status === 'live') && Date.parse(m.starts_at) > now.getTime() - 3 * 60 * 60 * 1000)
      .slice(0, 5);
    if (kommend.length === 0) return `<b>${escapeHtml(team.name)}</b>\nKein Spiel angesetzt.`;
    const zeilen = kommend.map(m => {
      const start = new Date(m.starts_at);
      const ort = m.is_home ? 'H' : 'A';
      const halle = m.venue_name ? ` · ${escapeHtml(m.venue_name)}` : '';
      return `${datum(start, now)} ${ZEIT.format(start)} ${ort} ${escapeHtml(gegnerVon(m))}${halle}${m.status === 'live' ? ' · läuft' : ''}`;
    });
    return `<b>${escapeHtml(team.name)}</b> — nächste Spiele\n${zeilen.join('\n')}`;
  });
  return bloecke.join('\n\n');
}

const OHNE_NAMEN = /^Nr\. \d+$/;

/** Der Nachname; „Nr. 22“ (Spieler ohne Namen) bleibt ganz, sonst stünde da nur eine zweite Zahl. */
function kurzname(name: string): string {
  return OHNE_NAMEN.test(name) ? name : name.split(' ').slice(-1)[0];
}

export function textErgebnisse(teams: HandballTeamView[], now = new Date(), schuetzen: (teamId: string) => Map<string, { name: string; goals: number }> = matchTopScorers): string {
  const bloecke = teams.map(team => {
    const gespielt = team.matches.filter(m => m.status === 'finished' || (m.rated && m.score_home !== null && m.score_away !== null)).slice(-5).reverse();
    if (gespielt.length === 0) return `<b>${escapeHtml(team.name)}</b>\nNoch kein Ergebnis in dieser Saison.`;
    const beste = schuetzen(team.team_id);
    const zeilen = gespielt.map(m => {
      const zeichen = m.won === true ? '✅' : m.won === false ? '❌' : '➖';
      const hz = m.halftime_home !== null && m.halftime_away !== null
        ? ` (HZ ${standHeimGast(m.halftime_home, m.halftime_away)})` : '';
      const b = beste.get(m.match_id);
      const bester = b ? ` · ${escapeHtml(kurzname(b.name))} ${b.goals}` : '';
      return `${zeichen} ${datum(new Date(m.starts_at), now)} ${m.is_home ? 'H' : 'A'} ${escapeHtml(gegnerVon(m))} ${standHeimGast(m.score_home, m.score_away)}${m.rated ? ' (gewertet)' : ''}${hz}${bester}`;
    });
    return `<b>${escapeHtml(team.name)}</b> — letzte Ergebnisse\n${zeilen.join('\n')}`;
  });
  return bloecke.join('\n\n');
}

export function textTabelle(team: HandballTeamView, standings: HandballStandingsView): string {
  const breite = Math.min(22, Math.max(8, ...standings.rows.map(r => r.teamName.length)));
  const meiste = Math.max(0, ...standings.rows.map(r => r.played));
  const zeilen = standings.rows.map(r => {
    const name = r.teamName.length > breite ? `${r.teamName.slice(0, breite - 1)}…` : r.teamName.padEnd(breite);
    const marker = r.teamId === team.team_id ? '▶' : ' ';
    const nachzuholen = r.played < meiste ? '*' : ' ';
    return `${marker}${String(r.position).padStart(2)} ${name} ${String(r.played).padStart(2)}${nachzuholen}${`${r.goalsFor}:${r.goalsAgainst}`.padStart(7)} ${`${r.points}:${2 * r.lost + r.drawn}`.padStart(5)}`;
  });
  const spieltag = standings.rows[0]?.round;
  const teile = [
    `<b>${escapeHtml(standings.competition_name)}</b>${spieltag ? ` — nach dem ${spieltag}. Spieltag` : ''}`,
    `<pre>${escapeHtml([` #  ${'Mannschaft'.padEnd(breite)} Sp    Tore  Pkt.`, ...zeilen].join('\n'))}</pre>`,
  ];
  if (standings.rows.some(r => r.played < meiste)) teile.push('* weniger Spiele als die Spitze — der Spieltag ist noch nicht komplett.');
  return teile.join('\n');
}

export function textKader(team: HandballTeamView): string {
  const kader = rosterFor(team.team_id);
  if (kader.length === 0) return `<b>${escapeHtml(team.name)}</b>\nKader noch nicht geholt — der nächste Tageslauf bringt ihn.`;
  const spieler = kader.filter(r => r.role === 'player');
  const stab = kader.filter(r => r.role === 'staff');
  const zeilen = spieler.map(r => `${r.number !== null ? String(r.number).padStart(2, ' ') : ' –'}${r.numberSource === 'lineup' ? '*' : ' '} ${escapeHtml(r.name)}${r.goalkeeper ? ' (TW)' : ''}`);
  const teile = [`<b>${escapeHtml(team.name)}</b> — Kader (${spieler.length} Spieler)`, `<pre>${zeilen.join('\n')}</pre>`];
  if (stab.length > 0) teile.push(`Trainer: ${stab.map(r => escapeHtml(r.name)).join(', ')}`);
  teile.push(kaderFussnote(spieler));
  return teile.join('\n');
}

function kaderFussnote(spieler: HandballRosterName[]): string {
  const ausAufstellung = spieler.filter(r => r.numberSource === 'lineup').length;
  return ausAufstellung > 0
    ? `Nummern laut Kader — am Spieltag werden sie manchmal getauscht. ${ausAufstellung === 1 ? 'Eine Nummer (*) fehlt im Kader und stammt' : `${ausAufstellung} Nummern (*) fehlen im Kader und stammen`} aus der letzten Aufstellung.`
    : 'Nummern laut Kader — am Spieltag werden sie manchmal getauscht.';
}

/** Ein Knopf, der einen Befehl auslöst — Callback `cmd:<befehl>[:<argument>]`, unter 64 Byte. */
export function knopf(text: string, befehl: string, argument?: string): { text: string; callback_data: string } {
  return { text, callback_data: `cmd:${befehl}${argument ? `:${argument}` : ''}` };
}

export function hilfeTastatur(): InlineKeyboard {
  return { inline_keyboard: [
    [knopf('📅 Spiele', 'spiele'), knopf('📊 Tabelle', 'tabelle'), knopf('👥 Kader', 'kader')],
    [knopf('🥇 Torjäger', 'torjaeger'), knopf('📈 Saison', 'saison'), knopf('🏆 Rekorde', 'rekorde')],
    [knopf('🗓 Kalender', 'kalender'), knopf('⏰ Erinnerung', 'erinnerung'), knopf('🔔 Modus', 'modus')],
  ] };
}

/**
 * Unter den Torjägern ein Knopf je Spieler mit Einsatz — Nummer und
 * Nachname, drei je Zeile —, der seine Bilanz holt. Der Rückruf trägt die
 * Spieler-ID, nicht den Namen: kurz genug für Telegrams 64 Byte, und
 * eindeutig, auch wenn zwei Spieler denselben Nachnamen tragen.
 */
export function spielerTastatur(stats: HandballPlayerStats[]): InlineKeyboard | null {
  const spieler = stats.filter(p => p.games > 0).sort((a, b) => a.number - b.number);
  if (spieler.length === 0) return null;
  // Ohne Namen heißt der Spieler schon „Nr. 22“ — die Nummer stünde sonst doppelt.
  const knoepfe = spieler.map(p => knopf(OHNE_NAMEN.test(p.name) ? p.name : `${p.number} ${kurzname(p.name)}`, 'spieler', p.playerId));
  const zeilen: InlineKeyboard['inline_keyboard'] = [];
  for (let i = 0; i < knoepfe.length; i += 3) zeilen.push(knoepfe.slice(i, i + 3));
  return { inline_keyboard: zeilen };
}

/** Unter `/status`: ein Knopf je offener Rückmeldung, der sie als erledigt markiert. */
export function statusTastatur(offene: Array<{ id: number }>): InlineKeyboard | null {
  if (offene.length === 0) return null;
  return { inline_keyboard: offene.slice(0, 5).map(f => [knopf(`✓ #${f.id} erledigt`, 'erledigt', String(f.id))]) };
}

/** Was ein Chat verfolgt — die Antwort auf `/teams`. */
export function textTeams(alle: HandballTeamView[], gewaehlt: string[] | null): string {
  const eigene = gewaehlt ? alle.filter(t => gewaehlt.includes(t.team_id)) : alle;
  const namen = eigene.map(t => t.label).join(', ');
  if (alle.length > 1 && eigene.length === 0) {
    return 'Welche Mannschaften willst du verfolgen? Tipp sie unten an — gern mehrere. Bis du eine gewählt hast, schicke ich dir nichts.';
  }
  return alle.length > 1
    ? `Du verfolgst ${gewaehlt ? '' : '<b>alle</b> Mannschaften: '}<b>${escapeHtml(namen)}</b>.\nAntippen wählt eine Mannschaft an oder ab; Meldungen und Befehle gelten dann nur für die gewählten.`
    : `Es gibt nur eine Mannschaft: <b>${escapeHtml(namen)}</b>.`;
}

/** Ein Knopf je Mannschaft mit Haken, dazu „alle" — die Auswahl je Chat. */
export function teamsTastatur(alle: HandballTeamView[], gewaehlt: string[] | null): InlineKeyboard | null {
  if (alle.length < 2) return null;
  const zeilen = alle.map(t => [{ text: `${!gewaehlt || gewaehlt.includes(t.team_id) ? '✅' : '▫️'} ${t.label}`, callback_data: `cmd:teams:${t.team_id}` }]);
  if (gewaehlt) zeilen.push([{ text: 'Alle Mannschaften', callback_data: 'cmd:teams:alle' }]);
  return { inline_keyboard: zeilen };
}

export function erinnerungTastatur(): InlineKeyboard {
  return { inline_keyboard: [[
    knopf('1 Stunde', 'erinnerung', '1h'), knopf('3 Stunden', 'erinnerung', '3h'),
    knopf('Vorabend', 'erinnerung', 'abend'), knopf('Aus', 'erinnerung', 'aus'),
  ]] };
}

export function modusTastatur(): InlineKeyboard {
  return { inline_keyboard: [[knopf('Alles', 'modus', 'alles'), knopf('Nur Ergebnisse', 'modus', 'ergebnisse')]] };
}

/** Unter dem Endstand. „Spielseite“ ist wie auf der Microsite immer die eigene Seite, die fremde heißt „handball.net“ (UXA-4-217). */
export function endstandTastatur(teamId: string, m: HandballMatchView): InlineKeyboard {
  const zeilen: InlineKeyboard['inline_keyboard'] = [[knopf('📊 Tabelle', 'tabelle'), knopf('🥇 Torjäger', 'torjaeger')]];
  const eigene = spielSeiteUrl(teamId, m.match_id);
  if (eigene) zeilen.push([{ text: 'Spielseite', url: eigene }]);
  zeilen.push([{ text: 'handball.net', url: m.url }, ...(m.report_url ? [{ text: 'Bogen (PDF)', url: m.report_url }] : [])]);
  return { inline_keyboard: zeilen };
}

/** Unter der Ankündigung: oben Route und Live-Seite, darunter Kader, Tabelle, Saison. */
export function ankuendigungTastatur(teamId: string, m: HandballMatchView): InlineKeyboard {
  const unten = [knopf('👥 Kader', 'kader'), knopf('📊 Tabelle', 'tabelle'), knopf('📈 Saison', 'saison')];
  return { inline_keyboard: [...routeUndLive(teamId, m), unten] };
}
