/**
 * Auswertungen aus der Datenbank, die nichts abrufen: Torschützen und Einsätze je
 * Spieler, der Kader mit Namen, der Tabellenplatz über die Spieltage. Gelesen von
 * Microsite, Bot und Bildern.
 *
 * Aus `handballTeam.ts` gelöst; dort bleiben Abruf und Speichern.
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { handball_team_match, handball_roster, handball_match_player } from '../db/schema';
import { type HandballStandingRow } from './handballNetClient';
import type { HandballStandingsView } from './handballSicht';
import { anzeigeName } from './handballNamen';

export interface HandballPlayerStats {
  playerId: string;
  name: string;
  /** Die zuletzt getragene Nummer. */
  number: number;
  games: number;
  goals: number;
  sevenMeterGoals: number;
  sevenMeterAttempts: number;
  twoMinutes: number;
}

/**
 * Die Saisonbilanz je Spieler aus den gespeicherten Aufstellungen — Tore
 * zuerst, dann Name. Der Name kommt aus dem Kader über die ID; wer dort
 * nicht steht, heißt „Nr. N".
 */
export function playerStats(teamId: string, opts: { excludeMatchId?: string } = {}): HandballPlayerStats[] {
  const namen = new Map(rosterFor(teamId).map(r => [r.playerId, r.name]));
  const zeilen = db.select().from(handball_match_player).where(eq(handball_match_player.team_id, teamId)).all()
    .filter(z => !opts.excludeMatchId || z.match_id !== opts.excludeMatchId)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  const out = new Map<string, HandballPlayerStats>();
  for (const z of zeilen) {
    const bisher = out.get(z.player_id) ?? {
      playerId: z.player_id, name: namen.get(z.player_id) ?? `Nr. ${z.number}`, number: z.number,
      games: 0, goals: 0, sevenMeterGoals: 0, sevenMeterAttempts: 0, twoMinutes: 0,
    };
    bisher.number = z.number;
    bisher.games++;
    bisher.goals += z.goals;
    bisher.sevenMeterGoals += z.seven_meter_goals;
    bisher.sevenMeterAttempts += z.seven_meter_attempts;
    bisher.twoMinutes += z.two_minutes;
    out.set(z.player_id, bisher);
  }
  return [...out.values()].sort((a, b) => b.goals - a.goals || a.name.localeCompare(b.name, 'de'));
}

// ---------------------------------------------------------------------------
// Zeitzonen-Selbsttest (Wiki „Handball-Verfolgung (handball.net)“ §6, Grenze 2)
// ---------------------------------------------------------------------------

export interface HandballRosterName {
  playerId: string;
  name: string;
  number: number | null;
  /** Woher die Nummer kommt: aus dem Kader, oder zuletzt im Spiel getragen (Kader ohne Nummer). */
  numberSource: 'roster' | 'lineup' | null;
  /** In mindestens einer gespeicherten Aufstellung als Torwart. */
  goalkeeper: boolean;
  /** In der letzten gespeicherten Aufstellung als Kapitän. */
  captain: boolean;
  role: 'player' | 'staff';
}

/** Je Spieler: zuletzt getragene Nummer, ob er je im Tor stand und ob er zuletzt Kapitän war — aus den aufgehobenen Aufstellungen. */
function aufstellungsMerkmale(teamId: string): Map<string, { number: number; goalkeeper: boolean; captain: boolean }> {
  const start = new Map(db.select({ id: handball_team_match.match_id, s: handball_team_match.starts_at }).from(handball_team_match)
    .where(eq(handball_team_match.team_id, teamId)).all().map(r => [r.id, r.s]));
  const zeilen = db.select().from(handball_match_player).where(eq(handball_match_player.team_id, teamId)).all()
    .sort((a, b) => (start.get(a.match_id) ?? '').localeCompare(start.get(b.match_id) ?? ''));
  const out = new Map<string, { number: number; goalkeeper: boolean; captain: boolean }>();
  for (const z of zeilen) {
    const bisher = out.get(z.player_id);
    // Torwart: je einmal genügt. Kapitän: nur die letzte Aufstellung zählt — die Binde wandert.
    out.set(z.player_id, { number: z.number, goalkeeper: (bisher?.goalkeeper ?? false) || z.is_goalkeeper, captain: z.is_captain });
  }
  return out;
}

/**
 * Der gespeicherte Kader einer Mannschaft — Spieler zuerst, nach Nummer,
 * dann Stab. Wer im Kader ohne Nummer steht, aber gespielt hat, bekommt die
 * zuletzt getragene aus der Aufstellung (drei von neunzehn am 27.09.2026);
 * wer je im Tor stand, ist als Torwart markiert.
 */
export function rosterFor(teamId: string): HandballRosterName[] {
  const merkmale = aufstellungsMerkmale(teamId);
  return db.select().from(handball_roster).where(eq(handball_roster.team_id, teamId)).all()
    .map(r => {
      const m = merkmale.get(r.player_id);
      const number = r.number ?? m?.number ?? null;
      // Die Quelle maskiert manche Namen auch im Kader („*" „*") — dann zählt die Nummer, nicht „* *".
      const klarname = `${r.first_name} ${r.last_name}`.replace(/\*+/g, ' ').replace(/\s+/g, ' ').trim();
      return {
        playerId: r.player_id,
        name: klarname || `Nr. ${number ?? '?'}`,
        number,
        numberSource: r.number !== null ? 'roster' as const : m ? 'lineup' as const : null,
        goalkeeper: m?.goalkeeper ?? false,
        captain: m?.captain ?? false,
        role: r.role === 'staff' ? 'staff' as const : 'player' as const,
      };
    })
    .sort((a, b) => (a.role === b.role ? (a.number ?? 999) - (b.number ?? 999) : a.role === 'player' ? -1 : 1));
}

/** Bester Torschütze je Spiel — für die Ergebnisliste. */
export function matchTopScorers(teamId: string): Map<string, { name: string; goals: number }> {
  const namen = new Map(rosterFor(teamId).map(r => [r.playerId, r.name]));
  const out = new Map<string, { name: string; goals: number }>();
  for (const z of db.select().from(handball_match_player).where(eq(handball_match_player.team_id, teamId)).all()) {
    if (z.goals <= 0) continue;
    const bisher = out.get(z.match_id);
    if (!bisher || z.goals > bisher.goals) out.set(z.match_id, { name: namen.get(z.player_id) ?? `Nr. ${z.number}`, goals: z.goals });
  }
  return out;
}

export interface HandballPlayerMatch {
  matchId: string;
  startsAt: string;
  opponent: string;
  /** Team-ID des Gegners — für sein Logo unter dem Balken. */
  opponentId: string | null;
  isHome: boolean;
  goals: number;
}

/** Der Verlauf eines Spielers über die Saison — Tore je Spiel, chronologisch. */
export function playerMatchLog(teamId: string, playerId: string): HandballPlayerMatch[] {
  const spiele = new Map(db.select().from(handball_team_match).where(eq(handball_team_match.team_id, teamId)).all().map(r => [r.match_id, r]));
  return db.select().from(handball_match_player).where(and(eq(handball_match_player.team_id, teamId), eq(handball_match_player.player_id, playerId))).all()
    .map(z => {
      const m = spiele.get(z.match_id);
      const heim = m ? m.home_id === teamId : true;
      return { matchId: z.match_id, startsAt: m?.starts_at ?? '', opponent: m ? (heim ? anzeigeName(m.away_id, m.away_name) : anzeigeName(m.home_id, m.home_name)) : '?', opponentId: m ? (heim ? m.away_id : m.home_id) : null, isHome: heim, goals: z.goals };
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export interface HandballPlayerGame {
  playerId: string;
  name: string;
  number: number;
  matchId: string;
  goals: number;
  sevenMeterGoals: number;
  twoMinutes: number;
}

/**
 * Jede gespeicherte Aufstellungszeile mit Namen — die Rohform für `/rekorde`
 * („meiste Tore eines Spielers in einem Spiel"). Sortiert nach Toren, dann
 * nach Name, damit ein Gleichstand stabil bleibt.
 */
export function playerGames(teamId: string): HandballPlayerGame[] {
  const namen = new Map(rosterFor(teamId).map(r => [r.playerId, r.name]));
  return db.select().from(handball_match_player).where(eq(handball_match_player.team_id, teamId)).all()
    .map(z => ({
      playerId: z.player_id, name: namen.get(z.player_id) ?? `Nr. ${z.number}`, number: z.number,
      matchId: z.match_id, goals: z.goals, sevenMeterGoals: z.seven_meter_goals, twoMinutes: z.two_minutes,
    }))
    .sort((a, b) => b.goals - a.goals || a.name.localeCompare(b.name, 'de'));
}

export interface HandballPositionPoint {
  round: number;
  position: number;
  points: number;
  /** Wie viele Mannschaften in der Staffel — die Untergrenze der Achse. */
  teams: number;
}

/**
 * Der Tabellenplatz je gespieltem Spieltag aus der Historie (`history_rows`)
 * — eine Zeile je Spieltag, aufsteigend. Leer, solange der Verlauf noch nie
 * geholt wurde (Spalte seit Migration 0097, der nächste Tageslauf füllt sie).
 */
export function positionHistory(standings: HandballStandingsView, teamId: string): HandballPositionPoint[] {
  const jeRunde = new Map<number, HandballStandingRow[]>();
  for (const r of standings.history_rows) {
    const liste = jeRunde.get(r.round) ?? [];
    liste.push(r);
    jeRunde.set(r.round, liste);
  }
  const out: HandballPositionPoint[] = [];
  for (const runde of [...jeRunde.keys()].sort((a, b) => a - b)) {
    const zeilen = jeRunde.get(runde)!;
    const eigene = zeilen.find(r => r.teamId === teamId);
    if (!eigene) continue;
    out.push({ round: runde, position: eigene.position, points: eigene.points, teams: zeilen.length });
  }
  return out;
}

/**
 * Der Stand, gegen den Tendenzpfeile und „von 3 auf 2 geklettert" gemessen
 * werden: die Tabelle **nach dem vorigen Spieltag** aus der Historie — nicht
 * der letzte Abruf, der anders aussah (`previous_rows`).
 *
 * Der Unterschied ist kein Detail. Am 28.09.2026 stand ein ▼ neben den
 * Wölfen, die auf Platz 2 geblieben waren: Sie hatten am Samstag gespielt,
 * der Tabellenführer erst am Sonntag, und der Abruf dazwischen sah sie kurz
 * auf 1. Gegen diesen Zwischenstand gemessen war der Sonntag ein Abstieg —
 * gegen den Stand nach dem 2. Spieltag ein Verharren. Ein Zwischenstand
 * während eines Spieltags ist kein Stand, gegen den sich etwas bewegt.
 *
 * Null, solange es keinen vorigen Spieltag gibt (erster Spieltag) oder die
 * Historie noch nie geholt wurde — dann gibt es keine Pfeile; wer den alten
 * Vergleich als Rückfall will, nimmt `previous_rows` selbst.
 */
export function tendenzReferenz(standings: HandballStandingsView): HandballStandingRow[] | null {
  const spieltag = standings.rows[0]?.round ?? 0;
  if (spieltag < 2) return null;
  const vorig = standings.history_rows.filter(r => r.round === spieltag - 1);
  return vorig.length > 0 ? vorig : null;
}
