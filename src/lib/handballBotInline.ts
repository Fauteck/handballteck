/**
 * Der Inline-Modus des Bots (`@bot …` in jedem Chat): die Auswahl der Bilder, ihre
 * signierten Adressen mit Ablauf und die Antwort auf eine Inline-Anfrage. Die Bilder
 * selbst liefert `routes/telegram.ts` unter `/inline/…` aus.
 *
 * Aus `handballBot.ts` gelöst.
 */
import crypto from 'node:crypto';
import { getMe, escapeHtml, type TelegramInlineQuery, type InlineQueryResultPhoto, type AnswerInlineQueryOptions } from './telegramClient';
import { playerStats, playerGames } from './handballTeam';
import { type HandballTeamView } from './handballSicht';
import { handballOverview } from './handballSicht';
import { DATUM, ZEIT, botIdentity, gegnerVon } from './handballBotTexts';
import { bildKader, bildSpiel, bildTabelle, bildTorjaeger, endstandBild, wettbewerbVon } from './handballBotImages';
import { inlineAn, getHandballBotToken, istAbonnent, meineTeams, ensureHandballBotSecrets, publicUrl, setzeInlineAn } from './handballBotBasis';
import { HandballBotDeps } from './handballBotSenden';

/** Was der Inline-Modus anbietet — je Art ein Bild, das es auch als Befehl gibt. */
export const INLINE_ARTEN = ['tabelle', 'spiel', 'endstand', 'kader', 'torjaeger'] as const;

export type InlineArt = typeof INLINE_ARTEN[number];

const INLINE_INFO: Record<InlineArt, { titel: string; emoji: string; stichworte: string[] }> = {
  tabelle: { titel: 'Tabelle', emoji: '📊', stichworte: ['tabelle', 'platz', 'liga', 'rang'] },
  spiel: { titel: 'Nächstes Spiel', emoji: '📅', stichworte: ['spiel', 'nächstes', 'naechstes', 'next', 'anwurf', 'termin'] },
  endstand: { titel: 'Letzter Endstand', emoji: '🏁', stichworte: ['endstand', 'ergebnis', 'letztes', 'resultat', 'stand'] },
  kader: { titel: 'Kader', emoji: '👥', stichworte: ['kader', 'mannschaft', 'team', 'spieler'] },
  torjaeger: { titel: 'Torjäger', emoji: '🥇', stichworte: ['torjäger', 'torjaeger', 'tore', 'torschützen', 'torschuetzen', 'scorer'] },
};

/** Wie lange ein Bild-Link aus dem Inline-Modus gilt. */
const INLINE_GUELTIG_MS = 24 * 60 * 60 * 1000;

const STUNDE_MS = 60 * 60 * 1000;

/**
 * Der Schlüssel der Bild-Links: abgeleitet aus dem Header-Geheimnis der
 * Bot-Instanz (zufällig, nur in der Datenbank, nie in einer URL) mit eigenem
 * Zweck, damit dieselben Bytes nicht zwei Aufgaben haben.
 */
function inlineSchluessel(): Buffer {
  return crypto.createHmac('sha256', ensureHandballBotSecrets().webhookHeaderSecret).update('handball-inline-bild').digest();
}

export function inlineSignatur(art: string, teamId: string, exp: number): string {
  return crypto.createHmac('sha256', inlineSchluessel()).update(`${art}\n${teamId}\n${exp}`).digest('base64url');
}

/**
 * Die signierte URL eines Inline-Bildes. `exp` (Sekunden) ist auf die volle
 * Stunde gerundet: Die URL wechselt höchstens stündlich — Telegram hält ein
 * Bild je URL vor, und so zeigt eine neue Tabelle spätestens nach einer
 * Stunde auch im Inline-Modus den neuen Stand.
 */
export function inlineBildUrl(art: InlineArt, teamId: string, now = new Date(), vorschau = false): string {
  const exp = Math.ceil((now.getTime() + INLINE_GUELTIG_MS) / STUNDE_MS) * STUNDE_MS / 1000;
  const q = new URLSearchParams({ team: teamId, exp: String(exp), t: inlineSignatur(art, teamId, exp) });
  if (vorschau) q.set('vorschau', '1');
  return `${publicUrl()}/inline/${art}.jpg?${q.toString()}`;
}

/** Prüft einen Bild-Link: Signatur zeitkonstant, Ablauf nicht vorbei und nicht weiter weg als die Gültigkeit plus eine Stunde. */
export function pruefeInlineSignatur(art: string, teamId: string, expRoh: string, t: string, now = Date.now()): boolean {
  if (!(INLINE_ARTEN as readonly string[]).includes(art) || !/^\d{9,11}$/.test(expRoh) || typeof t !== 'string') return false;
  const exp = Number(expRoh);
  if (exp * 1000 <= now || exp * 1000 > now + INLINE_GUELTIG_MS + STUNDE_MS) return false;
  const soll = Buffer.from(inlineSignatur(art, teamId, exp), 'utf8');
  const ist = Buffer.from(t, 'utf8');
  return soll.length === ist.length && crypto.timingSafeEqual(soll, ist);
}

/** Gibt es für diese Art gerade etwas zu zeichnen? Billig — ohne SVG, wo es geht. */
function inlineVerfuegbar(team: HandballTeamView, art: InlineArt): boolean {
  switch (art) {
    case 'tabelle': return (team.standings[0]?.rows.length ?? 0) > 0;
    case 'spiel': return !!team.next_match && !team.next_match.is_live;
    case 'endstand': return !!team.last_match && team.last_match.score_home !== null && team.last_match.score_away !== null;
    case 'kader': return bildKader(team) !== null;
    case 'torjaeger': return playerStats(team.team_id).some(p => p.goals > 0);
  }
}

/**
 * Das SVG einer Inline-Art — dieselben Bilder wie Befehle und Cockpit.
 * Null: gerade nichts zu zeichnen.
 */
export async function inlineBildSvg(team: HandballTeamView, art: InlineArt): Promise<string | null> {
  if (!inlineVerfuegbar(team, art)) return null;
  switch (art) {
    case 'tabelle': return bildTabelle(team, team.standings[0]);
    case 'spiel': return bildSpiel(team.next_match!);
    case 'endstand': {
      const m = team.last_match!;
      const bester = playerGames(team.team_id).filter(g => g.matchId === m.match_id).sort((a, b) => b.goals - a.goals)[0];
      return endstandBild(team, m, { playerOfMatch: bester && bester.goals > 0 ? `${bester.name} · ${bester.goals} Tor${bester.goals === 1 ? '' : 'e'}` : null });
    }
    case 'kader': return bildKader(team);
    case 'torjaeger': return bildTorjaeger(team);
  }
}

function inlineUnterschrift(team: HandballTeamView, art: InlineArt): { beschreibung: string; caption: string } {
  const info = INLINE_INFO[art];
  const kopf = `${info.emoji} <b>${escapeHtml(team.name)}</b> — ${info.titel}`;
  if (art === 'spiel' && team.next_match) {
    const m = team.next_match;
    const zeile = `${DATUM.format(new Date(m.starts_at))} ${ZEIT.format(new Date(m.starts_at))} Uhr, ${m.is_home ? 'gegen' : 'bei'} ${gegnerVon(m)}`;
    return { beschreibung: zeile, caption: `${kopf}\n${escapeHtml(zeile)}` };
  }
  if (art === 'endstand' && team.last_match) {
    const m = team.last_match;
    const zeile = `${m.score_home}:${m.score_away} ${m.is_home ? 'gegen' : 'bei'} ${gegnerVon(m)}`;
    return { beschreibung: zeile, caption: `${kopf}\n${escapeHtml(zeile)}` };
  }
  const wettbewerb = wettbewerbVon(team);
  return { beschreibung: wettbewerb ?? team.name, caption: kopf };
}

function passtZurSuche(art: InlineArt, suche: string): boolean {
  const q = suche.trim().toLowerCase();
  if (!q) return true;
  return q.split(/\s+/).every(wort => INLINE_INFO[art].stichworte.some(w => w.startsWith(wort) || wort.startsWith(w)));
}

/**
 * Eine Inline-Anfrage: Wer den Bot abonniert hat (privater Chat mit seiner
 * Nutzer-ID), bekommt die passenden Bilder; wer nicht, eine leere Liste mit
 * dem Knopf „Bot starten". So erzeugt kein Fremder über den Bot Karten —
 * und wer ihn weiterempfiehlt, landet beim `/start` (mit Einladungscode
 * danach nur, wer den Code hat).
 *
 * `is_personal: true`, obwohl die Bilder für alle gleich sind: Die Antwort
 * hängt davon ab, **wer** fragt, und ohne das hielte Telegram die Antwort je
 * Suchtext vor — ein Fremder bekäme die zwischengespeicherten Karten eines
 * Abonnenten, und ein Abonnent die leere Liste eines Fremden.
 */
export async function antwortInline(q: TelegramInlineQuery, deps: HandballBotDeps, now = new Date()): Promise<void> {
  if (!deps.answerInline) return;
  const opts: AnswerInlineQueryOptions = { cacheTime: 300, isPersonal: true };
  if (!istAbonnent(String(q.from.id))) {
    await deps.answerInline(q.id, [], { ...opts, button: { text: 'Bot starten', start_parameter: 'inline' } });
    return;
  }
  const sicht = handballOverview();
  const ergebnisse: InlineQueryResultPhoto[] = [];
  for (const team of sicht.configured ? meineTeams(String(q.from.id), sicht.teams) : []) {
    for (const art of INLINE_ARTEN) {
      if (!passtZurSuche(art, q.query ?? '') || !inlineVerfuegbar(team, art)) continue;
      const { beschreibung, caption } = inlineUnterschrift(team, art);
      ergebnisse.push({
        type: 'photo',
        id: `${art}:${team.team_id}`.slice(0, 64),
        photo_url: inlineBildUrl(art, team.team_id, now),
        thumbnail_url: inlineBildUrl(art, team.team_id, now, true),
        title: `${INLINE_INFO[art].titel}${sicht.teams.length > 1 ? ` — ${team.label}` : ''}`,
        description: beschreibung,
        caption,
        parse_mode: 'HTML',
      });
    }
  }
  await deps.answerInline(q.id, ergebnisse.slice(0, 50), opts);
}

/** Für `/status`: ob der Inline-Modus eingeschaltet ist — einmal je Prozess erfragt. */
export async function inlineStandErfragen(): Promise<void> {
  if (inlineAn !== null) return;
  const token = getHandballBotToken();
  if (!token) return;
  try {
    const ich = await getMe(token);
    if (!botIdentity.username && ich.username) botIdentity.username = ich.username;
    setzeInlineAn(typeof ich.supports_inline_queries === 'boolean' ? ich.supports_inline_queries : null);
  } catch { /* bleibt „unbekannt" */ }
}

// ---------------------------------------------------------------------------
// Meldungen von sich aus
// ---------------------------------------------------------------------------
