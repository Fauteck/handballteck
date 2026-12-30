/**
 * Die Bilder des Handball-Bots — je Funktion ein SVG (oder null, wenn es nichts
 * zu zeichnen gibt), für Bot, Microsite und Cockpit. Gerendert wird erst beim
 * Senden (`svgAlsPng` aus `bildCache.ts`); die Sender fallen auf den Text zurück, die Routen
 * antworten 404.
 */

import {
  renderStandingsSvg, renderRosterSvg, renderResultSvg, renderFixtureSvg, renderPositionChartSvg, renderScorersSvg, renderPlayerChartSvg,
  renderSeasonSummarySvg, renderGif, logoAccentColor, type ImageBrand,
} from './handballTableImage';
import { siteUrl, publicUrl, palette } from '../config';
import { punkteText } from './handballSiteBasis';
import { rosterFor, playerStats, playerMatchLog, playerGames, positionHistory, tendenzReferenz, matchPlayers, type HandballPlayerStats } from './handballStatistik';
import { logoDataUri } from './handballLogos';
import { saisonVorbei } from './handballTeam';
import { type HandballMatchView, type HandballTeamView, type HandballStandingsView, aktuellesSpiel } from './handballSicht';
import { ohneTestspiele } from './handballSaison';
import { DATUM, DATUM_MIT_JAHR, ZEIT, datum, gegnerId, gegnerVon, bilanz, hoechsterSieg } from './handballBotTexts';

/**
 * Fußzeile aller Bilder: Stand und die Adresse der Seite (ohne https://) —
 * die eigene Domain aus SITE_URL, sonst PUBLIC_URL. Bis Oktober 2026 stand
 * hier der Bot; die Bilder gehen aber auch über Seite, Push und Weiterleiten.
 */
export function bildMarke(now = new Date()): ImageBrand {
  return { adresse: seitenAdresse(), stand: `${DATUM.format(now)} ${ZEIT.format(now)}` };
}

function seitenAdresse(): string | null {
  try {
    const host = new URL(siteUrl() ?? publicUrl()).hostname;
    return host && host !== 'localhost' ? host : null;
  } catch {
    return null;
  }
}

/** Der Wettbewerb einer Mannschaft — aus der Tabelle, sonst aus dem ersten Spiel. */
export function wettbewerbVon(team: HandballTeamView): string | null {
  return team.standings[0]?.competition_name ?? aktuellesSpiel(team.matches)?.competition_name ?? null;
}

/** Die Tabelle einer Staffel, mit Tendenz, nächstem Gegner und Logos. */
export function bildTabelle(team: HandballTeamView, s: HandballStandingsView): string {
  const spieltag = s.rows[0]?.round;
  return renderStandingsSvg({
    competitionName: s.competition_name,
    ownTeamId: team.team_id,
    rows: s.rows,
    subtitle: [team.championship_name, spieltag ? `nach dem ${spieltag}. Spieltag` : null].filter(Boolean).join(' · ') || null,
    logo: logoDataUri(team.team_id),
    previousRows: tendenzReferenz(s),
    nextOpponentId: team.next_match && !team.next_match.is_live ? gegnerId(team.next_match) : null,
    logos: Object.fromEntries(s.rows.map(r => [r.teamId, logoDataUri(r.teamId)])),
    brand: bildMarke(),
    palette: palette(),
  });
}

/** Der Kader als Mannschaftsbogen — null ohne gespeicherten Kader. */
export function bildKader(team: HandballTeamView): string | null {
  const kader = rosterFor(team.team_id);
  const spieler = kader.filter(r => r.role === 'player');
  if (spieler.length === 0) return null;
  const ausAufstellung = spieler.filter(r => r.numberSource === 'lineup').length;
  return renderRosterSvg({
    teamName: team.name,
    subtitle: [team.championship_name, wettbewerbVon(team)].filter(Boolean).join(' · ') || null,
    players: spieler.map(r => ({ number: r.number, name: r.name, numberFromLineup: r.numberSource === 'lineup', goalkeeper: r.goalkeeper, captain: r.captain })),
    staff: kader.filter(r => r.role === 'staff').map(r => r.name),
    footnote: ausAufstellung > 0 ? 'Dunkles Trikot: Nummer aus der letzten Aufstellung' : null,
    logo: logoDataUri(team.team_id),
    brand: bildMarke(),
    palette: palette(),
  });
}

/** Das nächste Spiel als Karte, mit der Farbe des Gegners aus seinem Logo. */
export async function bildSpiel(m: HandballMatchView): Promise<string> {
  const start = new Date(m.starts_at);
  return renderFixtureSvg({
    competitionName: m.competition_name,
    subtitle: m.round ? `${m.round}. Spieltag` : null,
    homeName: m.home_name, awayName: m.away_name, ownIsHome: m.is_home,
    dateLabel: DATUM_MIT_JAHR.format(start), timeLabel: `${ZEIT.format(start)} Uhr`,
    venue: [m.venue_name, m.venue_address].filter(Boolean).join(', ') || null,
    homeLogo: logoDataUri(m.home_id), awayLogo: logoDataUri(m.away_id),
    opponentColor: await logoAccentColor(logoDataUri(gegnerId(m))),
    brand: bildMarke(),
    palette: palette(),
  });
}

/** Der Tabellenplatz-Verlauf — null, solange die Historie keine zwei Spieltage hat. */
export function bildVerlauf(team: HandballTeamView): string | null {
  const staffel = team.standings.find(s => positionHistory(s, team.team_id).length >= 2);
  if (!staffel) return null;
  const punkte = positionHistory(staffel, team.team_id);
  const spieltage = team.matches.filter(m => m.competition_name === staffel.competition_name && m.status !== 'cancelled').length;
  return renderPositionChartSvg({
    teamName: team.name,
    subtitle: [staffel.competition_name, 'Tabellenplatz je Spieltag'].join(' · '),
    logo: logoDataUri(team.team_id),
    points: punkte,
    totalRounds: spieltage > 0 ? spieltage : null,
    nextOpponent: team.next_match ? { name: gegnerVon(team.next_match), logo: logoDataUri(gegnerId(team.next_match)) } : null,
    brand: bildMarke(),
    palette: palette(),
  });
}

/** Die Torjäger als Balken — null ohne ein gespeichertes Tor. */
export function bildTorjaeger(team: HandballTeamView, stats: HandballPlayerStats[] = playerStats(team.team_id)): string | null {
  const mitTor = stats.filter(p => p.goals > 0);
  if (mitTor.length === 0) return null;
  const tore = stats.reduce((a, p) => a + p.goals, 0);
  const spiele = new Set(playerGames(team.team_id).map(g => g.matchId)).size;
  return renderScorersSvg({
    teamName: team.name,
    subtitle: [team.championship_name, `Torjäger der Saison · ${tore} Tore in ${spiele} Spiel${spiele === 1 ? '' : 'en'}`].filter(Boolean).join(' · '),
    logo: logoDataUri(team.team_id),
    scorers: mitTor.map(p => ({ name: p.name, goals: p.goals, sevenMeterGoals: p.sevenMeterGoals, games: p.games })),
    totalGoals: tore,
    brand: bildMarke(),
    palette: palette(),
  });
}

/** Die Tore je Spiel eines Spielers — null unter zwei Spielen. */
export function bildSpieler(team: HandballTeamView, p: HandballPlayerStats, now = new Date()): string | null {
  const verlauf = playerMatchLog(team.team_id, p.playerId);
  if (verlauf.length < 2) return null;
  return renderPlayerChartSvg({
    name: p.name,
    number: p.number,
    subtitle: [team.name, 'Tore je Spiel'].join(' · '),
    logo: logoDataUri(team.team_id),
    games: verlauf.map(v => ({ opponent: v.opponent, dateLabel: v.startsAt ? datum(new Date(v.startsAt), now) : '', goals: v.goals, isHome: v.isHome, logo: v.opponentId ? logoDataUri(v.opponentId) : null })),
    brand: bildMarke(),
    palette: palette(),
  });
}

/** „2026/27" aus der Saison-ID der Quelle („2627") — sonst null. */
export function saisonName(seasonId: number | undefined): string | null {
  const s = String(seasonId ?? '');
  return /^\d{4}$/.test(s) ? `20${s.slice(0, 2)}/${s.slice(2)}` : null;
}

/**
 * Die Saisonabschluss-Karte: Endplatz, Bilanz, Tore, Torschützenkönig,
 * höchster Sieg, Verlauf klein. Null, solange kein Spiel gewertet ist —
 * `/saisonkarte` zeigt sie auch mitten in der Saison, dann ausdrücklich als
 * **Zwischenbilanz** (ohne „Endplatz" und ohne Meister-Pille): Nach drei
 * Spieltagen auf Platz 1 stand bis zum 27.09.2026 „Meister" auf der Karte.
 */
export function bildSaison(team: HandballTeamView, now = new Date()): string | null {
  const gespielt = ohneTestspiele(team.matches.filter(m => (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null));
  if (gespielt.length === 0) return null;
  const { s, u, n, tf, ta } = bilanz(gespielt);
  const staffel = team.standings[0];
  const zeile = staffel?.rows.find(r => r.teamId === team.team_id);
  const bester = hoechsterSieg(gespielt);
  const koenig = playerStats(team.team_id).find(p => p.goals > 0);
  return renderSeasonSummarySvg({
    teamName: team.name,
    competitionName: staffel?.competition_name ?? wettbewerbVon(team) ?? '',
    subtitle: [team.championship_name, saisonName(aktuellesSpiel(team.matches)?.season_id) ? `Saison ${saisonName(aktuellesSpiel(team.matches)?.season_id)}` : null].filter(Boolean).join(' · ') || null,
    position: zeile?.position ?? null,
    teams: staffel ? staffel.rows.length : null,
    won: s, drawn: u, lost: n,
    goalsFor: tf,
    goalsAgainst: ta,
    points: zeile?.points ?? s * 2 + u,
    minusPoints: zeile ? 2 * zeile.lost + zeile.drawn : 2 * n + u,
    topScorer: koenig ? `${koenig.name} · ${koenig.goals} Tor${koenig.goals === 1 ? '' : 'e'}` : null,
    biggestWin: bester ? `${bester.score_home}:${bester.score_away} ${bester.is_home ? 'gegen' : 'bei'} ${gegnerVon(bester)}` : null,
    positions: staffel ? positionHistory(staffel, team.team_id).map(p => ({ round: p.round, position: p.position })) : null,
    logo: logoDataUri(team.team_id),
    brand: bildMarke(),
    palette: palette(),
    zwischenstand: !saisonVorbei(team, now).vorbei,
  });
}

export interface EndstandKarteExtras {
  /** „Eskil Lieck · 12 Tore" */
  playerOfMatch?: string | null;
}

/** Wie viele Siege in Folge, das genannte Spiel eingeschlossen — null unter zwei. */
function siegesserie(team: HandballTeamView, m: HandballMatchView): string | null {
  // Wertungen zählen mit; ohne Tore (nur durch die Tabelle belegt) werden sie übersprungen.
  const gespielt = team.matches.filter(x => (x.status === 'finished' || x.rated) && x.score_home !== null && x.score_away !== null);
  const bis = gespielt.findIndex(x => x.match_id === m.match_id);
  if (bis < 0 || gespielt[bis].won !== true) return null;
  let n = 0;
  for (let i = bis; i >= 0 && gespielt[i].won === true; i--) n++;
  return n >= 2 ? `${n}. Sieg in Folge` : null;
}

/** „Platz 1 · 6:0 Punkte" aus der gespeicherten Tabelle. */
function tabellenStand(team: HandballTeamView): string | null {
  const zeile = team.standings.flatMap(s => s.rows).find(r => r.teamId === team.team_id);
  return zeile ? `Platz ${zeile.position} · ${punkteText(zeile)} Punkte` : null;
}

function endstandEingabe(team: HandballTeamView, m: HandballMatchView, extras: EndstandKarteExtras, opponentColor: string | null) {
  const start = new Date(m.starts_at);
  return {
    competitionName: m.competition_name,
    subtitle: m.round ? `${m.round}. Spieltag` : null,
    dateLabel: `${DATUM_MIT_JAHR.format(start)} · ${ZEIT.format(start)}`,
    homeName: m.home_name,
    awayName: m.away_name,
    scoreHome: m.score_home ?? 0,
    scoreAway: m.score_away ?? 0,
    halftime: m.halftime_home !== null && m.halftime_away !== null ? { home: m.halftime_home, away: m.halftime_away } : null,
    ownIsHome: m.is_home,
    outcome: (m.won === true ? 'win' : m.won === false ? 'loss' : 'draw') as 'win' | 'loss' | 'draw',
    venue: m.venue_name,
    homeLogo: logoDataUri(m.home_id),
    awayLogo: logoDataUri(m.away_id),
    opponentColor,
    playerOfMatch: extras.playerOfMatch ?? null,
    streak: siegesserie(team, m),
    standing: tabellenStand(team),
    brand: bildMarke(),
    palette: palette(),
  };
}

/**
 * Die Endstand-Karte als SVG, ohne Animation: die Logos beider Vereine, der Stand groß,
 * Halbzeit, Ausgang als Pille und der Spieler des Spiels. Die Torschützenliste steht im
 * Text dazu, im Bild nur der beste.
 */
export async function endstandBild(team: HandballTeamView, m: HandballMatchView, extras: EndstandKarteExtras = {}): Promise<string> {
  return renderResultSvg(endstandEingabe(team, m, extras, await logoAccentColor(logoDataUri(gegnerId(m)))));
}

/** Bilder je Animationsschritt der Endstand-Karte; das GIF baut `renderGif` daraus. */
const ENDSTAND_FRAMES = 12;
const ENDSTAND_FRAME_MS = 90;
const ENDSTAND_HOLD_MS = 3500;

/**
 * Die Endstand-Karte als Animation: die Zahlen zählen hoch (schnell am
 * Anfang, langsam am Ende), Halbzeit, Ausgang und Glanz erscheinen mit dem
 * letzten Bild, das dann stehen bleibt. Ein Sieg, den man beim Aufzählen
 * kommen sieht, ist ein anderes Gefühl als eine Zahl.
 */
export async function endstandAnimation(team: HandballTeamView, m: HandballMatchView, extras: EndstandKarteExtras = {}): Promise<Buffer> {
  const eingabe = endstandEingabe(team, m, extras, await logoAccentColor(logoDataUri(gegnerId(m))));
  const frames: string[] = [];
  for (let i = 0; i <= ENDSTAND_FRAMES; i++) {
    const t = i / ENDSTAND_FRAMES;
    const ease = 1 - Math.pow(1 - t, 3);
    frames.push(renderResultSvg({
      ...eingabe,
      frame: { scoreHome: Math.round(eingabe.scoreHome * ease), scoreAway: Math.round(eingabe.scoreAway * ease), final: i === ENDSTAND_FRAMES },
    }));
  }
  return renderGif(frames, { delayMs: ENDSTAND_FRAME_MS, holdLastMs: ENDSTAND_HOLD_MS });
}

export type BildArt = 'spiel' | 'endstand' | 'tabelle' | 'verlauf' | 'torjaeger' | 'kader' | 'saison';

/** Welches Bild zu welcher Art gehört — für die Seite und den Inline-Modus. Null: nichts zu zeichnen. */
export async function bildSvg(team: HandballTeamView, art: BildArt, matchId: string | null): Promise<string | null> {
  switch (art) {
    case 'tabelle': {
      const s = team.standings[0];
      return s && s.rows.length > 0 ? bildTabelle(team, s) : null;
    }
    case 'kader': return bildKader(team);
    case 'spiel': {
      // Mit `match` auch während des Spiels: Der geteilte Link der Spielseite behält sein Vorschaubild.
      const m = matchId ? team.matches.find(x => x.match_id === matchId) : team.next_match?.is_live ? null : team.next_match;
      return m && (m.status === 'scheduled' || m.is_live) && !m.rated ? bildSpiel(m) : null;
    }
    case 'endstand': {
      const m = matchId
        ? team.matches.find(x => x.match_id === matchId && (x.status === 'finished' || x.rated)) ?? null
        : team.last_match;
      if (!m || m.score_home === null || m.score_away === null) return null;
      const bester = matchPlayers(team.team_id, m.match_id).sort((a, b) => b.goals - a.goals)[0];
      return endstandBild(team, m, {
        playerOfMatch: bester && bester.goals > 0 ? `${bester.name} · ${bester.goals} Tor${bester.goals === 1 ? '' : 'e'}` : null,
      });
    }
    case 'verlauf': return bildVerlauf(team);
    case 'torjaeger': return bildTorjaeger(team);
    case 'saison': return bildSaison(team);
  }
}
