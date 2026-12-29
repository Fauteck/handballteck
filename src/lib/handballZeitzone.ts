/**
 * Der Zeitzonen-Selbsttest (Wiki „Handball-Verfolgung (handball.net)“ §3): Die Quelle
 * liefert Anwurfzeiten ohne Zone. Ob die Lesart stimmt, zeigt sich an beendeten
 * Spielen — wann die Quelle sie als beendet meldete und wo die Spieluhr stand. Weicht
 * das um eine Stunde ab, geht eine Meldung an den Betreiber.
 *
 * Aus `handballTeam.ts` gelöst; dort bleibt der Abruf, der diese Prüfung anstößt.
 */
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { handball_team_match } from '../db/schema';
import { HANDBALL_KIND, HANDBALL_LABEL, type HandballMatchEvents } from './handballNetClient';
import { meldeBetreiber } from './alerts';
import { serviceLog } from './serviceLogger';

/**
 * Das Urteil über die Lesart „Ortszeit mit UTC-Etikett" (§3, Punkt 2),
 * einmal je Spiel beim Wechsel auf beendet:
 * - `confirmed` — der beobachtete Anwurf liegt unter 15 Minuten neben dem gespeicherten.
 * - `suspect_late` / `suspect_early` — er liegt 50 bis 135 Minuten dahinter
 *   bzw. davor: Das ist die Spanne, in der ein falsch gelesenes Etikett läge
 *   (Berliner Versatz 60 Minuten im Winter, 120 im Sommer), samt der
 *   Unschärfe der Beobachtung.
 * - `inconclusive` — dazwischen, oder die Beobachtung war zu grob.
 */
export type ZeitzonenUrteil = 'confirmed' | 'suspect_early' | 'suspect_late' | 'inconclusive';

/** Anwurf bis „beendet" bei handball.net: 2 × 25 Minuten, Pause, Unterbrechungen, Abschluss durch den Zeitnehmer. */
export const ANWURF_BIS_BEENDET_MIN = 70;

/** Breiter darf das Fenster zwischen „zuletzt unbeendet" und „zuerst beendet" nicht sein, sonst sagt es nichts. */
const STATUSFENSTER_MAX_MIN = 40;

const BESTAETIGT_UNTER_MIN = 15;

const VERDACHT_AB_MIN = 50;

const VERDACHT_BIS_MIN = 135;

export interface ZeitzonenPruefung {
  urteil: ZeitzonenUrteil;
  /** Beobachteter minus gespeicherter Anwurf in Minuten; positiv heißt: später als gespeichert. */
  abweichungMin: number | null;
  grundlage: 'torfolge' | 'statuswechsel' | null;
}

/**
 * Reine Funktion: Wo lag der Anwurf wirklich, gemessen an dem, was die
 * Instanz gesehen hat? Die Quelle liefert **keine** Uhrzeit je Ereignis und
 * kein Feld „Anwurf tatsächlich" (geprüft an `RawEvent` und den Fixtures:
 * nur `minute`, `global_minute`, `block`, `score`). Zwei Grundlagen, die
 * erste gewinnt:
 * 1. **Torfolge**: `kickoff_estimated_at`, gerechnet als Abrufzeit minus
 *    Spielminute des jüngsten Ereignisses (Halbzeit-Blick des Bots, `/live`).
 * 2. **Statuswechsel**: die Mitte zwischen „zuletzt unbeendet" und „zuerst
 *    beendet" gesehen, minus 70 Minuten. Gröber — der Zeitnehmer schließt
 *    den Bericht unterschiedlich schnell —, deshalb nur, wenn das Fenster
 *    höchstens 40 Minuten breit ist.
 */
export function pruefeZeitzone(e: {
  startsAt: string;
  kickoffEstimatedAt?: string | null;
  unfinishedSeenAt?: string | null;
  finishedSeenAt?: string | null;
}): ZeitzonenPruefung {
  const start = Date.parse(e.startsAt);
  let beobachtet: number | null = null;
  let grundlage: ZeitzonenPruefung['grundlage'] = null;
  if (e.kickoffEstimatedAt) {
    beobachtet = Date.parse(e.kickoffEstimatedAt);
    grundlage = 'torfolge';
  } else if (e.unfinishedSeenAt && e.finishedSeenAt) {
    const von = Date.parse(e.unfinishedSeenAt);
    const bis = Date.parse(e.finishedSeenAt);
    if (bis > von && bis - von <= STATUSFENSTER_MAX_MIN * 60_000) {
      beobachtet = (von + bis) / 2 - ANWURF_BIS_BEENDET_MIN * 60_000;
      grundlage = 'statuswechsel';
    }
  }
  if (beobachtet === null || !Number.isFinite(beobachtet) || !Number.isFinite(start)) {
    return { urteil: 'inconclusive', abweichungMin: null, grundlage: null };
  }
  const abweichung = Math.round((beobachtet - start) / 60_000);
  const betrag = Math.abs(abweichung);
  const urteil: ZeitzonenUrteil = betrag < BESTAETIGT_UNTER_MIN ? 'confirmed'
    : betrag >= VERDACHT_AB_MIN && betrag <= VERDACHT_BIS_MIN ? (abweichung > 0 ? 'suspect_late' : 'suspect_early')
    : 'inconclusive';
  return { urteil, abweichungMin: abweichung, grundlage };
}

/** Der Satz für `sync_error` und `/status` — mit Richtung. */
export function zeitzonenMeldung(p: ZeitzonenPruefung): string {
  const min = Math.abs(p.abweichungMin ?? 0);
  const richtung = (p.abweichungMin ?? 0) > 0 ? 'hinter' : 'vor';
  const woher = p.grundlage === 'torfolge' ? 'Die Torfolge' : 'Der Statuswechsel auf beendet';
  return `Zeitzonen-Lesart vermutlich falsch: ${woher} liegt ${min} min ${richtung} dem gespeicherten Anwurf — handball.net meint die Uhrzeit womöglich doch als UTC (Wiki „Handball-Verfolgung (handball.net)“ §3, Punkt 2).`;
}

/**
 * Den Anwurf aus einer live gelesenen Torfolge schätzen und am Spiel
 * merken: Abrufzeit minus Spielminute. Weil die Spieluhr hinter der Wanduhr
 * zurückbleibt (Pause, Auszeiten), ist das eine obere Grenze — deshalb
 * bleibt die früheste Schätzung stehen.
 */
export function merkeAnwurfSchaetzung(teamId: string, matchId: string, events: HandballMatchEvents, now = new Date()): void {
  if (events.count === 0 || events.latestGlobalMinute === null || events.latestGlobalMinute < 0) return;
  const row = db.select().from(handball_team_match).where(eq(handball_team_match.id, `${teamId}:${matchId}`)).get();
  if (!row || row.status === 'finished') return;
  // In der zweiten Halbzeit liegt die Pause zwischen Anwurf und Spielminute.
  // Ohne Blockangabe erst ab Minute 31 — bei 2 × 30 ist 26–30 noch die erste Halbzeit.
  const zweite = events.latestBlock ? events.latestBlock.startsWith('2.') : events.latestGlobalMinute > 30;
  const pause = zweite ? 10 : 0;
  const schaetzung = new Date(now.getTime() - (events.latestGlobalMinute + pause) * 60_000).toISOString();
  if (row.kickoff_estimated_at && row.kickoff_estimated_at <= schaetzung) return;
  db.update(handball_team_match).set({ kickoff_estimated_at: schaetzung }).where(eq(handball_team_match.id, row.id)).run();
}

/**
 * Das Urteil für ein gerade beendetes Spiel schreiben — einmal. Ein Verdacht
 * geht über `sync_error` an alle, aber nur beim **ersten** Spiel mit
 * Verdacht: Wenn die Lesart falsch ist, ist sie es bei jedem Spiel, und
 * dieselbe Meldung jeden Samstag hilft niemandem.
 */
export function bewerteZeitzone(teamId: string, id: string): void {
  const row = db.select().from(handball_team_match).where(eq(handball_team_match.id, id)).get();
  if (!row || row.tz_check) return;
  const p = pruefeZeitzone({
    startsAt: row.starts_at, kickoffEstimatedAt: row.kickoff_estimated_at,
    unfinishedSeenAt: row.unfinished_seen_at, finishedSeenAt: row.finished_seen_at,
  });
  const schonVerdacht = db.select({ c: handball_team_match.tz_check }).from(handball_team_match).all()
    .some(r => r.c === 'suspect_late' || r.c === 'suspect_early');
  db.update(handball_team_match).set({ tz_check: p.urteil }).where(eq(handball_team_match.id, id)).run();
  if ((p.urteil === 'suspect_late' || p.urteil === 'suspect_early') && !schonVerdacht) {
    const text = zeitzonenMeldung(p);
    serviceLog.warn(`[handball] ${text} (Team ${teamId}, Spiel ${row.match_id})`);
    void meldeBetreiber(`${HANDBALL_KIND}:zeitzone`, HANDBALL_LABEL, text);
  }
}

export interface ZeitzonenStand {
  stand: 'bestätigt' | 'ungeprüft' | 'Verdacht';
  detail: string | null;
}

/**
 * Für `/status`: Verdacht schlägt Bestätigung — ein einziges Spiel, das eine
 * Stunde daneben lag, ist die Nachricht, auch nach drei passenden.
 */
export function zeitzonenStand(): ZeitzonenStand {
  const rows = db.select().from(handball_team_match).all().filter(r => r.tz_check)
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  const verdacht = rows.find(r => r.tz_check === 'suspect_late' || r.tz_check === 'suspect_early');
  if (verdacht) {
    const p = pruefeZeitzone({ startsAt: verdacht.starts_at, kickoffEstimatedAt: verdacht.kickoff_estimated_at, unfinishedSeenAt: verdacht.unfinished_seen_at, finishedSeenAt: verdacht.finished_seen_at });
    const min = Math.abs(p.abweichungMin ?? 0);
    return { stand: 'Verdacht', detail: `${min} min ${(p.abweichungMin ?? 0) > 0 ? 'später' : 'früher'} als gespeichert (${verdacht.home_name} – ${verdacht.away_name})` };
  }
  const bestaetigt = rows.filter(r => r.tz_check === 'confirmed').length;
  if (bestaetigt > 0) return { stand: 'bestätigt', detail: `an ${bestaetigt} Spiel${bestaetigt === 1 ? '' : 'en'}` };
  const offen = rows.filter(r => r.tz_check === 'inconclusive').length;
  return { stand: 'ungeprüft', detail: offen > 0 ? `${offen} Spiel${offen === 1 ? '' : 'e'} ohne eindeutige Beobachtung` : null };
}

// ---------------------------------------------------------------------------
// Wertung und Saisonende
// ---------------------------------------------------------------------------
