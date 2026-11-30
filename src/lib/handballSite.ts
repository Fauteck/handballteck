/**
 * Die Handball-Microsite (Wiki „Handball-Verfolgung (handball.net)“ §7): eine öffentliche
 * Mannschaftsseite im CD des Vereins, ohne Anmeldung, ohne Todoteck-Gewand
 * — zum Weitergeben an Eltern, Spieler und Freunde, die weder ein
 * Todoteck-Konto noch Telegram haben.
 *
 * **Warum eine gerenderte Seite aus der API und kein zweiter Frontend-Build:**
 * Alles, was die Seite zeigt, liegt schon in der Datenbank (Spielplan,
 * Tabelle, Bilder des Bots). Ein eigener React-Build hätte eine zweite
 * Auslieferung gebraucht — hier ist es eine Route, die HTML zurückgibt, wie
 * `/public/display.png` ein Bild zurückgibt. Kein Bundler, keine Abhängigkeit
 * von `apps/web`, kein Todoteck-Stylesheet: Das CSS steht in dieser Datei
 * und nimmt die Vereinsfarben aus derselben Palette wie die Bilder
 * (`themeFor`), die Schrift ist dieselbe Barlow.
 *
 * **Alle Verweise sind relativ** (`./bild/spiel.png`, `./sw.js`, `./feed.xml`).
 * Deshalb kann ein Reverse-Proxy die Seite unter einer eigenen Domain
 * ausliefern (`woelfe.example.de/` → diese Wurzel, `SITE_URL`), ohne dass
 * hier etwas umgeschrieben werden muss — und deshalb endet die Seitenadresse
 * mit einem Schrägstrich (die Route ohne leitet dorthin um). Absolute
 * Adressen braucht nur, was außerhalb des Browsers gelesen wird: der
 * `webcal://`-Link, der Feed und die Open-Graph-Vorschau; die kommen aus
 * `siteBaseUrl`, also aus der Dienste-Zeile oder `PUBLIC_URL`.
 *
 * **Kein Inline-JavaScript.** Die CSP der API erlaubt Skripte nur von `'self'`
 * — das Skript der Seite kommt deshalb als eigene Route (`./app.js`), Stile
 * stehen in `site.css` — auch die kleinen Abstände, die früher als style-Attribut im Tag
 * standen: `style-src` der CSP kommt ohne `'unsafe-inline'` aus.
 *
 * **Spielernamen immer.** Torjäger, Kader, Saisonkarte und Live-Ticker nennen
 * Namen, auch von Jugendspielern — der Verein hat das so entschieden
 * (2026-10-23; vorher ein Schalter `SITE_PLAYERS`). Fotos bleiben an die
 * Freigabe je Mannschaft gebunden. Die Seite trägt `noindex` — sie ist zum
 * Weitergeben gedacht, nicht zum Finden.
 *
 * **Die Bilder werden zwischengespeichert.** Ein PNG kostet ein paar hundert
 * Millisekunden `sharp`; eine öffentliche Route, die bei jedem Aufruf rendert,
 * wäre ein offener Bild-Generator auf Kosten dieses Servers. Der Cache hängt
 * am Stand der Übersicht (`updated_at`) und an einer kurzen Frist.
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { siteEnabled, sitePhotos, siteUrl, publicUrl as configPublicUrl, siteOperator, siteFeedbackMail, clubName } from '../config';
import { vereinsName, logoDataUri, logoVersion, rosterFor, playerGames, playerStats, playerMatchLog, readPalette, changesFor, tendenzReferenz, opponentFormFor } from './handballTeam';
import { seitenUebersicht, aktuellesSpiel, HANDBALL_GROUPS, type HandballGroup, type HandballTeamView, type HandballMatchView, type HandballLiveView } from './handballSicht';
import { vervollstaendigePalette, renderWeekendSvg, type FullPalette } from './handballTableImage';
import { bildMitKurzweg, zwischengespeichert, standVon, leereBildCache } from './bildCache';
import { bildMarke } from './handballBotImages';
import { bildTabelle, bildKader, bildSpiel, bildVerlauf, bildTorjaeger, bildSaison, endstandBild, textSaison, alsKlartext, icsKalender } from './handballBot';
import { handballBotLink, getHandballBotUsername } from './handballBotBasis';
import { paarungMitStand, ausgangWort } from './handballBotTexts';
import type { HandballStandingRow, HandballLiveSpieler, HandballMatchEventItem } from './handballNetClient';
import { siteCss, inhaltsHash, SITE_SW_JS, SITE_APP_JS, SITE_THEME_JS } from './handballSiteAssets';
import { hatGruppenbild, portraits } from './clubdesk';

export { SITE_SW_JS, SITE_APP_JS, SITE_THEME_JS };

// ---------------------------------------------------------------------------
// Konfiguration
// ---------------------------------------------------------------------------

export interface HandballSiteConfig {
  /** Der Schalter „Microsite freigeben" der Dienste-Zeile. */
  enabled: boolean;
  /** Absolute Adresse der Seite mit Schrägstrich am Ende — aus der Dienste-Zeile, sonst der Pfad unter `PUBLIC_URL`. */
  baseUrl: string;
}

/**
 * Die Wurzel, unter der die Seiten liegen: `SITE_URL` (eigene Domain vor dem
 * Proxy), sonst `PUBLIC_URL`. Die Mannschaftsseite ist `<Wurzel>/<Team-ID>/`.
 */
/** Der Name der Startseite — Titel, App-Name und Teilen-Titel. */
export const SITE_TITEL = 'Wölfe live - Handball im Revier';

export function siteRootUrl(): string {
  return siteUrl() ?? configPublicUrl();
}

export function siteDefaultUrl(teamId: string): string {
  return `${siteRootUrl()}/${encodeURIComponent(teamId)}/`;
}

export function siteConfig(teamId: string): HandballSiteConfig {
  return { enabled: siteEnabled(), baseUrl: siteDefaultUrl(teamId) };
}

// ---------------------------------------------------------------------------
// Helfer
// ---------------------------------------------------------------------------

/**
 * PRF-1-001: Ein Logo für die Seite als Verweis auf `<Mannschaft>/logo/<id>.png`
 * statt als Data-URI. Mit den Logos der Tabelle trug eine Seite bis zu 13
 * davon im Original (bis 3 MB HTML), und der Live-Poll lud sie bei jedem neuen
 * Stand mit. `basis` ist der Weg zur Mannschaftsseite (`./`, `../`,
 * `./<Team-ID>/`); `?v=` wechselt mit dem Logo, deshalb darf es dauerhaft
 * zwischengespeichert werden. Null ohne Logo.
 */
export function logoPfad(teamId: string, basis: string): string | null {
  const v = logoVersion(teamId);
  return v ? `${basis}logo/${encodeURIComponent(teamId)}.png?v=${v}` : null;
}

/** HTML-Escaping — die Namen kommen aus einer fremden Quelle. */
export function h(text: string | number | null | undefined): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const DATUM_LANG = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
export const DATUM_KURZ = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
const DATUM_MIT_JAHR = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
export const ZEIT = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
export const STAND = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
/** Daten weiter als 60 Tage entfernt tragen das Jahr — in der Winterpause wäre „Sa., 12.09." mehrdeutig. */
const JAHR_AB_MS = 60 * 24 * 60 * 60 * 1000;

function datumKurz(d: Date, now: Date): string {
  return Math.abs(d.getTime() - now.getTime()) > JAHR_AB_MS ? DATUM_MIT_JAHR.format(d) : DATUM_KURZ.format(d);
}

/** `2627` → „2026/27". */
export function saisonLabel(seasonId: number | null | undefined): string | null {
  if (!seasonId) return null;
  const s = String(seasonId);
  if (s.length !== 4) return null;
  return `20${s.slice(0, 2)}/${s.slice(2)}`;
}

export function gegnerVon(m: HandballMatchView): string {
  return m.is_home ? m.away_name : m.home_name;
}

/** Punkte klassisch als Plus- und Minuspunkte („6:4"): je Niederlage zwei, je Unentschieden einer gegen. */
export function punkteText(r: HandballStandingRow): string {
  return `${r.points}:${2 * r.lost + r.drawn}`;
}

/** Der Stand klassisch: Heimmannschaft zuerst, wie auf dem Spielberichtsbogen — null ohne Ergebnis. */
export function standHeimGast(m: HandballMatchView): string | null {
  return m.score_home !== null && m.score_away !== null ? `${m.score_home}:${m.score_away}` : null;
}

/** Statuswort auf Deutsch — die Quelle mischt Deutsch und Spanisch. */
export function statusWort(m: HandballMatchView): string | null {
  switch (m.status) {
    case 'live': return m.is_live ? 'Live' : null;
    case 'scheduled': if (m.is_live) return 'Live'; return m.rated ? 'Gewertet' : null;
    case 'postponed': return 'Verlegt';
    case 'cancelled': return 'Abgesetzt';
    case 'other': return m.rated ? 'Gewertet' : (m.status_name || 'Sonderfall');
    default: return m.rated ? 'Gewertet' : null;
  }
}

/** Der Weg zur Halle: Google Maps, mit Koordinaten als Ziel, sonst mit der Anschrift als Suche. */
export function routenLinks(m: HandballMatchView): Array<{ label: string; href: string }> {
  const href = m.venue_lat !== null && m.venue_lon !== null
    ? `https://www.google.com/maps/dir/?api=1&destination=${m.venue_lat},${m.venue_lon}`
    : m.venue_address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.venue_address)}` : null;
  return href ? [{ label: 'Google Maps', href }] : [];
}

function eigeneZeile(team: HandballTeamView): HandballStandingRow | null {
  return team.standings.flatMap(s => s.rows).find(r => r.teamId === team.team_id) ?? null;
}

function gespielt(team: HandballTeamView): HandballMatchView[] {
  return team.matches.filter(m => (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null);
}

/**
 * Die Sprungleiste unter dem Kopf: je vorhandenem Abschnitt ein Chip mit
 * Anker. Ohne Skript sind es gewöhnliche Sprungmarken; mit Skript klebt sie
 * oben und markiert den Abschnitt, in dem man gerade liest.
 */
export function sprungleisteHtml(ziele: Array<[string, string, string]>): string {
  const da = ziele.filter(([, , html]) => html.trim() !== '');
  if (da.length < 2) return '';
  return `<nav class="sprung" aria-label="Abschnitte" data-sprung><div class="wrap"><ul>${da.map(([id, label]) => `<li><a href="#${id}">${h(label)}</a></li>`).join('')}</ul></div></nav>`;
}

/**
 * Ein Abschnitt, der mit Skript zunächst eingeklappt steht: das Attribut für
 * die Section und die eine Zeile, die im eingeklappten Zustand bleibt. Ohne
 * Skript ist alles offen und die Zeile versteckt.
 */
export function klappe(schluessel: string, vorschau: string): { attr: string; zeile: string } {
  return { attr: ` data-klappe="${h(schluessel)}"`, zeile: `<p class="vorschau" hidden>${h(vorschau)}</p>` };
}

/**
 * Freitag, Samstag und Sonntag des Wochenendes, das ansteht — als Berliner
 * Kalendertage `JJJJ-MM-TT`. Von Montag bis Freitag ist es das kommende; an
 * einem Samstag oder Sonntag das laufende, damit die Spiele von heute nicht
 * verschwinden. Der Freitag zählt dazu, weil auch dann Heimspiele sind.
 */
export function naechstesWochenende(now: Date): { fr: string; sa: string; so: string } {
  const [j, m, t] = TAG_ISO.format(now).split('-').map(Number);
  const heute = new Date(Date.UTC(j, m - 1, t));
  const wt = heute.getUTCDay(); // 0 = Sonntag
  const sa = new Date(heute.getTime() + (wt === 0 ? -1 : 6 - wt) * 86400000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { fr: iso(new Date(sa.getTime() - 86400000)), sa: iso(sa), so: iso(new Date(sa.getTime() + 86400000)) };
}

type Wochenende = { fr: string; sa: string; so: string };

/** Das Wochenende (Fr–So), auf dem ein Spiel liegt — null unter der Woche. */
function wochenendeVon(m: HandballMatchView): Wochenende | null {
  const tag = TAG_ISO.format(new Date(m.starts_at));
  const we = naechstesWochenende(new Date(`${tag}T12:00:00Z`));
  return [we.fr, we.sa, we.so].includes(tag) ? we : null;
}

function findetStatt(m: HandballMatchView): boolean {
  return m.status !== 'cancelled' && m.status !== 'postponed';
}

/**
 * Der Spieltag, den die Startseite zeigt: das kommende Wochenende — oder,
 * wenn dort keine Mannschaft spielt (Ferien), das nächste Wochenende mit
 * einem angesetzten Spiel. Ohne ein solches bleibt es beim kommenden.
 */
export function spielWochenende(matches: HandballMatchView[], now: Date): Wochenende {
  const we = naechstesWochenende(now);
  const tage = [we.fr, we.sa, we.so];
  if (matches.some(m => findetStatt(m) && tage.includes(TAG_ISO.format(new Date(m.starts_at))))) return we;
  const naechstes = matches
    .filter(m => m.status === 'scheduled' && TAG_ISO.format(new Date(m.starts_at)) > we.so && wochenendeVon(m) !== null)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  return naechstes ? wochenendeVon(naechstes)! : we;
}

/**
 * Das Wochenende für „Ergebnisse": das letzte vor `vor` mit einem gewerteten
 * Spiel — nach den Ferien also das letzte gespielte, nicht ein leeres. Ohne
 * Ergebnis das Wochenende eine Woche vor `vor`. Die Startseite übergibt ab
 * Freitag das Wochenende danach, damit das laufende mit seinem ersten
 * Ergebnis drankommt (siehe `ergebnisWochenende`).
 */
export function letztesSpielWochenende(matches: HandballMatchView[], vor: Wochenende): Wochenende {
  const letztes = matches
    .filter(m => (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null
      && TAG_ISO.format(new Date(m.starts_at)) < vor.fr && wochenendeVon(m) !== null)
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
  return letztes ? wochenendeVon(letztes)! : { fr: verschiebeTag(vor.fr, -7), sa: verschiebeTag(vor.sa, -7), so: verschiebeTag(vor.so, -7) };
}

/**
 * Das Wochenende, dessen Ergebnisse die Startseite zeigt. Stichtag ist der
 * Freitag: Ab dann zählt das laufende Wochenende, sobald dort ein Ergebnis
 * steht — samstags sieht man also schon die Spiele vom Freitag, sonntags die
 * vom Samstag. Vor dem ersten Ergebnis bleibt es beim letzten gespielten,
 * damit der Kasten nicht leer ist. Montag bis Donnerstag wie bisher das letzte.
 */
export function ergebnisWochenende(matches: HandballMatchView[], now: Date): Wochenende {
  const kommendes = naechstesWochenende(now);
  if (TAG_ISO.format(now) < kommendes.fr) return letztesSpielWochenende(matches, kommendes);
  const danach = { fr: verschiebeTag(kommendes.fr, 7), sa: verschiebeTag(kommendes.sa, 7), so: verschiebeTag(kommendes.so, 7) };
  return letztesSpielWochenende(matches, danach);
}

/** Wie lange vor dem Anwurf sich die Seite schon selbst aktualisiert, damit sie beim Anpfiff von allein auf Live springt. */
const LIVE_VORLAUF_MS = 20 * 60 * 1000;

/** Läuft das Spiel oder beginnt es in den nächsten 20 Minuten? Dann darf die Seite nur kurz im Zwischenspeicher liegen. */
export function istLiveFenster(m: HandballMatchView | null | undefined, now = new Date()): boolean {
  if (!m) return false;
  if (m.is_live) return true;
  const bis = Date.parse(m.starts_at) - now.getTime();
  return m.status === 'scheduled' && bis > 0 && bis <= LIVE_VORLAUF_MS;
}

/** Einen ISO-Tag (JJJJ-MM-TT) um n Tage verschieben. */
export function verschiebeTag(iso: string, n: number): string {
  const [j, m, t] = iso.split('-').map(Number);
  return new Date(Date.UTC(j!, m! - 1, t! + n)).toISOString().slice(0, 10);
}

export function tagMonat(iso: string): string {
  const [, m, t] = iso.split('-');
  return `${t}.${m}.`;
}

// ---------------------------------------------------------------------------
// Bilder mit Cache
// ---------------------------------------------------------------------------

/** Die Bilder der Seite — mit und ohne Spielernamen. */
export const SITE_IMAGES = ['spiel', 'endstand', 'tabelle', 'verlauf', 'torjaeger', 'kader', 'saison'] as const;
export type SiteImageArt = typeof SITE_IMAGES[number];

export function istBildArt(art: string): art is SiteImageArt {
  return (SITE_IMAGES as readonly string[]).includes(art);
}

// Die Bilder liegen im gemeinsamen Zwischenspeicher (`bildCache.ts`), gedeckelt nach Bytes.
const LOGO_FRIST_MS = 6 * 60 * 60 * 1000;

/** Nur für Tests. */
export function resetSiteImageCache(): void {
  leereBildCache();
}

async function bildSvg(team: HandballTeamView, art: SiteImageArt, matchId: string | null): Promise<string | null> {
  switch (art) {
    case 'tabelle': {
      const s = team.standings[0];
      return s && s.rows.length > 0 ? bildTabelle(team, s) : null;
    }
    case 'kader': return bildKader(team);
    case 'spiel': return team.next_match && !team.next_match.is_live ? bildSpiel(team.next_match) : null;
    case 'endstand': {
      const m = matchId
        ? team.matches.find(x => x.match_id === matchId && (x.status === 'finished' || x.rated)) ?? null
        : team.last_match;
      if (!m || m.score_home === null || m.score_away === null) return null;
      const bester = playerGames(team.team_id).filter(g => g.matchId === m.match_id).sort((a, b) => b.goals - a.goals)[0];
      return endstandBild(team, m, {
        playerOfMatch: bester && bester.goals > 0 ? `${bester.name} · ${bester.goals} Tor${bester.goals === 1 ? '' : 'e'}` : null,
      });
    }
    case 'verlauf': return bildVerlauf(team);
    case 'torjaeger': return bildTorjaeger(team);
    case 'saison': return bildSaison(team);
    default: return null;
  }
}

/**
 * Ein Bild der Seite als PNG — aus dem Zwischenspeicher, solange der Stand
 * dieser Mannschaft derselbe ist (`standVon`); sonst gerendert und abgelegt.
 * `null` heißt: dafür gibt es nichts zu zeichnen.
 */
export async function siteImagePng(team: HandballTeamView, art: SiteImageArt, matchId: string | null): Promise<Buffer | null> {
  return bildMitKurzweg(`seite:${team.team_id}:${art}:${matchId ?? ''}:${standVon(team)}`, () => bildSvg(team, art, matchId));
}

/**
 * Das Wochenende (Freitag bis Sonntag) als PNG: alle Heimspiele des Vereins
 * nach Tag, mit Mannschaft, Gegner und Halle — zum Weiterschicken. Gecacht wie
 * die Bilder der Mannschaften, Schlüssel ist das Wochenende. `null`, wenn die
 * Übersicht keine Mannschaft hat.
 */
export async function wochenendePng(teams: readonly HandballTeamView[], now = new Date()): Promise<Buffer | null> {
  const erste = teams[0];
  if (!erste) return null;
  const we = spielWochenende(teams.flatMap(t => t.matches), now);
  const dieses = we.fr === naechstesWochenende(now).fr;
  return bildMitKurzweg(`seite:*:wochenende:${we.fr}:${dieses}:${standVon(teams)}`, () => wochenendeSvg(teams, erste, we, dieses, now));
}

function wochenendeSvg(teams: readonly HandballTeamView[], erste: HandballTeamView, we: ReturnType<typeof spielWochenende>, dieses: boolean, now: Date): string {
  const tage: Array<[string, string]> = [['Freitag', we.fr], ['Samstag', we.sa], ['Sonntag', we.so]];
  const spiele = teams.flatMap(t => t.matches.filter(m => m.is_home && m.status !== 'cancelled' && m.status !== 'postponed').map(m => ({ t, m })));
  const days = tage.map(([name, iso]) => ({
    label: `${name}, ${tagMonat(iso)}`,
    games: spiele
      .filter(x => TAG_ISO.format(new Date(x.m.starts_at)) === iso)
      .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at))
      .map(({ t, m }) => ({ time: `${ZEIT.format(new Date(m.starts_at))} Uhr`, team: t.label, opponent: gegnerVon(m), venue: m.venue_name?.trim() || null })),
  }));
  const anzahl = days.reduce((a, d) => a + d.games.length, 0);
  const svg = renderWeekendSvg({
    title: `${dieses ? 'Dieses Wochenende' : 'Nächster Spieltag'}${anzahl === 0 ? '' : `: ${anzahl} Heimspiel${anzahl === 1 ? '' : 'e'}`}`,
    subtitle: `${clubName()} · ${tagMonat(we.fr)}–${tagMonat(we.so)}`,
    logo: logoDataUri(erste.team_id),
    days,
    empty: 'Von Freitag bis Sonntag ist kein Heimspiel angesetzt.',
    brand: bildMarke(now),
    palette: readPalette(),
  });
  return svg;
}

/**
 * Das Vereinslogo als quadratisches PNG (512×512) für Manifest, Home-Bildschirm
 * und Benachrichtigung — aus dem gespeicherten Logo, sonst ein Kreis in der
 * Vereinsfarbe mit den Initialen. Gecacht wie die anderen Bilder.
 */
export async function siteLogoPng(team: HandballTeamView, palette: FullPalette, groesse: 192 | 512 = 512): Promise<Buffer> {
  // Die Fassung im Schlüssel: Ein neues Logo oder der Schalter „Vereinslogo“ wirkt sofort.
  const fassung = logoVersion(team.team_id) ?? 'ohne';
  if (groesse === 192) {
    return (await zwischengespeichert(`logo:${team.team_id}:${fassung}:192`, async () => sharp(await siteLogoPng(team, palette, 512)).resize(192, 192).png().toBuffer(), LOGO_FRIST_MS))!;
  }
  return (await zwischengespeichert(`logo:${team.team_id}:${fassung}:512`, () => logoPng512(team, palette), LOGO_FRIST_MS))!;
}

async function logoPng512(team: HandballTeamView, palette: FullPalette): Promise<Buffer> {
  const uri = logoDataUri(team.team_id);
  let png: Buffer;
  if (uri) {
    const komma = uri.indexOf(',');
    const roh = Buffer.from(uri.slice(komma + 1), 'base64');
    png = await sharp(roh).resize(448, 448, { fit: 'inside', withoutEnlargement: false })
      .extend({ top: 32, bottom: 32, left: 32, right: 32, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toBuffer();
  } else {
    const initialen = team.name.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join('').slice(0, 3) || 'HB';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${palette.primary}"/><stop offset="1" stop-color="${palette.secondary}"/></linearGradient></defs>
      <circle cx="256" cy="256" r="248" fill="url(#g)"/>
      <text x="256" y="300" text-anchor="middle" font-family="'Barlow Condensed','DejaVu Sans Condensed',sans-serif" font-weight="700" font-size="200" fill="${palette.accent}">${h(initialen)}</text>
    </svg>`;
    png = await sharp(Buffer.from(svg)).png().toBuffer();
  }
  return png;
}

// ---------------------------------------------------------------------------
// Schrift
// ---------------------------------------------------------------------------

/**
 * Die Schriftdateien, die die Seite ausliefert — eine Allowlist, kein Verzeichnis-Listing.
 * Die Seite lädt WOFF2 (`assets/webfonts`, verlustfrei aus den TTF gepackt: gut ein Drittel
 * der Größe, alle Zeichen). Die TTF bleiben erreichbar, weil ein Stil aus dem Speicher eines
 * Browsers oder des Service Workers sie noch nennen kann; die Bilder rastert `sharp` ohnehin
 * mit den TTF des Systems.
 */
const SITE_FONT_NAMEN = ['BarlowCondensed-Bold', 'BarlowCondensed-SemiBold', 'Barlow-Regular', 'Barlow-Medium', 'Barlow-SemiBold'];
export const SITE_FONTS: Record<string, { ordner: 'webfonts' | 'fonts'; typ: string }> = Object.fromEntries(SITE_FONT_NAMEN.flatMap(n => [
  [`${n}.woff2`, { ordner: 'webfonts', typ: 'font/woff2' }],
  [`${n}.ttf`, { ordner: 'fonts', typ: 'font/ttf' }],
]));

/**
 * Wo die Barlow-Dateien liegen: im Repo unter `assets/webfonts` und `assets/fonts`, im
 * Image unter `/app/assets/webfonts` und — die TTF — unter
 * `/usr/share/fonts/truetype/barlow`. Der erste Ort, an dem die Datei existiert,
 * gewinnt; null heißt 404, und das CSS fällt auf die Systemschrift zurück.
 */
export function siteFontPath(datei: string): { pfad: string; typ: string } | null {
  const eintrag = Object.hasOwn(SITE_FONTS, datei) ? SITE_FONTS[datei] : undefined;
  if (!eintrag) return null;
  const kandidaten = [
    path.resolve(process.cwd(), 'assets', eintrag.ordner),
    path.resolve(__dirname, '../../assets', eintrag.ordner),
    ...(eintrag.ordner === 'fonts' ? ['/usr/share/fonts/truetype/barlow'] : []),
  ];
  for (const dir of kandidaten) {
    const p = path.join(dir, datei);
    if (fs.existsSync(p)) return { pfad: p, typ: eintrag.typ };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Die Seite
// ---------------------------------------------------------------------------

/** Eine Mannschaft in der Mannschaftswahl: `group` ist die obere Ebene, `url` relativ (`../96300/`). */
export interface SiteTeamLink {
  id: string;
  label: string;
  group: HandballGroup | null;
  url: string;
}

export interface SiteRenderOptions {
  baseUrl: string;
  /**
   * Alle Mannschaften des Vereins für die Schaltflächen im Kopf — leer oder
   * eine, und es gibt keine. `url` ist relativ (`../96300/`), damit die Seite
   * unter jeder Wurzel funktioniert.
   */
  teams?: SiteTeamLink[];
  /** Ob Web-Push überhaupt möglich ist (VAPID vorhanden) — sonst zeigt die Seite nur Kalender und Feed. */
  pushEnabled: boolean;
  stand: string | null;
  now?: Date;
  /**
   * Der Vorschau-Schlüssel, wenn die Seite als Vorschau angefragt wurde
   * (`?vorab=…`): Dann zeigt sie zusätzlich die Fotos der Vereinsseite,
   * und alle Verweise innerhalb der Seite tragen den Schlüssel weiter.
   */
  vorschau?: string | null;
}

/**
 * Wer die Seite baut und wohin Rückmeldungen gehen — steht im Footer jeder
 * Mannschaftsseite, aus `SITE_OPERATOR` und `SITE_FEEDBACK_MAIL`. Eine
 * Eigenschaft der Instanz, nicht der Mannschaft; ohne beides fehlt der Satz.
 */
export function betreiberZeile(): string {
  const wer = siteOperator();
  const mail = siteFeedbackMail();
  if (!wer && !mail) return '';
  const teile = [`Ein nicht-kommerzielles Projekt${wer ? ` von ${h(wer)}` : ''} — ohne Verbindung zum Verein oder zu handball.net.`];
  if (mail) teile.push(`Fehler gesehen, Wunsch offen? Feedback an <a href="mailto:${h(mail)}">${h(mail)}</a>.`);
  return `<div class="betreiber">${teile.join(' ')}</div>`;
}

let cssCache: { schluessel: string; text: string; hash: string } | null = null;

/** Der Stil der Seite samt Hash — nur neu gebaut, wenn sich die Vereinsfarben ändern. */
export function siteCssText(): { text: string; hash: string } {
  const palette = vervollstaendigePalette(readPalette());
  const schluessel = JSON.stringify(palette);
  if (!cssCache || cssCache.schluessel !== schluessel) {
    const text = siteCss(palette);
    cssCache = { schluessel, text, hash: inhaltsHash(text) };
  }
  return cssCache;
}

/** Inline-Icons für die Kanäle — `currentColor`, damit sie die Farbe der Kachel nehmen. */
const ICON: Record<'bell' | 'send' | 'calendar' | 'rss' | 'share' | 'app' | 'pin' | 'route' | 'vibrate' | 'vibrateOff' | 'bellOff', string> = {
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>',
  route: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3 3 10.6l7.6 2.8L13.4 21z"/></svg>',
  vibrate: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h6V5zM3 8h2v8H3zm16 0h2v8h-2z"/></svg>',
  vibrateOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h6V5zM3.4 2 22 20.6 20.6 22 2 3.4z"/></svg>',
  bellOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 2a6 6 0 0 0-6 6v4.2L4 15v1h16v-1l-2-2.8V8a6 6 0 0 0-6-6zm0 20a2.6 2.6 0 0 0 2.5-2h-5A2.6 2.6 0 0 0 12 22zM3.4 2 22 20.6 20.6 22 2 3.4z"/></svg>',
  app: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M7 1h10a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2zm0 3v14h10V4zm5 15.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM11 6h2v5h2.5L12 14.5 8.5 11H11z"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16a3 3 0 0 0-2.4 1.2L8.9 13.7a3 3 0 0 0 0-3.4l6.7-3.5A3 3 0 1 0 15 5a3 3 0 0 0 .1.7L8.4 9.2a3 3 0 1 0 0 5.6l6.7 3.5A3 3 0 1 0 18 16z"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a6 6 0 0 0-6 6v4.2L4 15v1h16v-1l-2-2.8V8a6 6 0 0 0-6-6zm0 20a2.6 2.6 0 0 0 2.5-2h-5A2.6 2.6 0 0 0 12 22z"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2v2H4v18h16V4h-3V2h-2v2H9V2zm-1 8h12v10H6z"/></svg>',
  rss: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4a16 16 0 0 1 16 16h-3A13 13 0 0 0 4 7zm0 6a10 10 0 0 1 10 10h-3a7 7 0 0 0-7-7zm2 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>',
};

/** Ein Icon aus `ICON` als Begleiter von Text: so groß wie die Schrift und in Textfarbe (Klasse `ico`). */
export function ico(name: keyof typeof ICON): string {
  return ICON[name].replace('<svg ', '<svg class="ico" ');
}

/**
 * Der Teilen-Knopf. Ohne Skript bleibt er verborgen; das Skript (`app.js`)
 * öffnet auf dem Telefon das Teilen-Menü des Geräts — mit dem Bild als Datei,
 * wo das Gerät das kann — und zeigt sonst ein Fenster mit WhatsApp, Telegram,
 * Facebook, LinkedIn, Link kopieren, Bild kopieren und Bild speichern.
 * `url` ist absolut (der Empfänger sieht sie), `bild` relativ zur Seite.
 */
export function teilenHtml(o: { url: string; titel: string; text: string; bild?: string | null }): string {
  return `<button type="button" class="btn teilen" data-teilen data-url="${h(o.url)}" data-titel="${h(o.titel)}" data-text="${h(o.text)}"${o.bild ? ` data-bild="${h(o.bild)}"` : ''} hidden>${ICON.share} Teilen</button>`;
}

/** Der Kalendertag in deutscher Ortszeit als Zahl — für „heute", „morgen", „in 6 Tagen". */
export const TAG_ISO = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Berlin' });
function tageBis(ziel: Date, now: Date): number {
  const tag = (d: Date) => { const [y, m, t] = TAG_ISO.format(d).split('-').map(Number); return Date.UTC(y, m - 1, t) / 86400000; };
  return tag(ziel) - tag(now);
}
export function inTagen(ziel: Date, now: Date): string {
  const n = tageBis(ziel, now);
  if (n <= 0) return 'Heute';
  if (n === 1) return 'Morgen';
  if (n < 14) return `In ${n} Tagen`;
  const wochen = Math.round(n / 7);
  return `In ${wochen} Wochen`;
}

function formStrip(team: HandballTeamView): string {
  const letzte = gespielt(team).slice(-5);
  if (letzte.length === 0) return '';
  const punkte = letzte.map(m => `<i class="${m.won === true ? 'w' : m.won === false ? 'l' : ''}" title="${h(`${standHeimGast(m)} ${m.is_home ? 'gegen' : 'bei'} ${gegnerVon(m)}`)}"></i>`).join('');
  return `<span class="form" aria-label="Form der letzten ${letzte.length} Spiele">${punkte}</span>`;
}

/**
 * Die Navigation jeder Seite, oben im Kopf über Logo und Titel: fünf große
 * Kästen (Herren, Damen, Jugend männlich, Jugend weiblich, Kinder), ein Klick klappt darunter die
 * Mannschaften auf. Reine `<details>` — kein Skript nötig; mit `name` ist
 * immer nur einer offen, beim Laden keiner (Platz); auf der Mannschaftsseite
 * ist der eigene Bereich markiert und die Kästen sind flacher. Eine
 * Gruppe ohne Mannschaft bleibt als gedämpfter Kasten stehen, damit die fünf
 * immer da sind. Die Verweise sind relativ (`url` je Seite), `anhang` trägt
 * den Vorschau-Schlüssel weiter.
 */
/**
 * Die Bereichskästen im Kopf. Vorne „Alle": der Weg zur Startseite mit allen
 * Mannschaften (`start` ist ihre Adresse von hier aus; auf der Startseite
 * selbst `null`, dann ist der Kasten markiert).
 */
export function gruppenKaesten(teams: SiteTeamLink[], aktuell: string | null, anhang = '', flach = false, start: string | null = null): string {
  const spalten: Array<{ id: string; label: string; teams: SiteTeamLink[] }> = HANDBALL_GROUPS.map(g => ({ id: g.id, label: g.label, teams: teams.filter(t => t.group === g.id) }));
  const weitere = teams.filter(t => t.group === null);
  if (weitere.length > 0) spalten.push({ id: 'weitere', label: 'Weitere', teams: weitere });
  const alle = start === null
    ? `<a class="kasten alle aktiv" href="./" aria-current="page"><span class="kopf"><b>Alle</b><small>alle Mannschaften</small></span></a>`
    : `<a class="kasten alle" href="${h(start + anhang)}"><span class="kopf"><b>Alle</b><small>alle Mannschaften</small></span></a>`;
  return `<nav class="kaesten${flach ? ' flach' : ''}" aria-label="Mannschaften nach Bereich">${alle}${spalten.map(g => {
    const offen = g.teams.some(t => t.id === aktuell);
    return g.teams.length === 0
      ? `<div class="kasten leer" aria-disabled="true"><span class="kopf"><b>${h(g.label)}</b><small>keine Mannschaft</small></span></div>`
      : `<details class="kasten${offen ? ' aktiv' : ''}" name="bereich" data-bereich="${h(g.id)}">
    <summary><span class="kopf"><b>${h(g.label)}</b><small>${g.teams.length} ${g.teams.length === 1 ? 'Mannschaft' : 'Mannschaften'}</small></span></summary>
    <ul class="liste">${g.teams.map(t => `<li><a href="${h(t.url + anhang)}"${t.id === aktuell ? ' aria-current="page"' : ''}>${h(t.label)}</a></li>`).join('')}</ul>
  </details>`;
  }).join('')}</nav>`;
}

/**
 * Der Kopf: Logo, Name, Wettbewerb — und die Saison in Kacheln (Platz,
 * Punkte, Bilanz, Tore, Form, nächstes Spiel), damit die Frage „wie
 * stehen wir?" beantwortet ist, bevor jemand scrollt.
 */
export function heroHtml(team: HandballTeamView, logo: string | null, now: Date, mannschaften: SiteTeamLink[], anhang = '', startUrl = '../', verpassen = ''): string {
  const zeile = eigeneZeile(team);
  const aktuell = aktuellesSpiel(team.matches);
  const saison = saisonLabel(aktuell?.season_id);
  const wettbewerb = [team.championship_name, team.standings[0]?.competition_name ?? aktuell?.competition_name].filter(Boolean).join(' · ');
  const initialen = team.name.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join('').slice(0, 3) || 'HB';
  const naechstes = team.next_match;
  const teams = team.standings[0]?.rows.length ?? 0;
  const form = formStrip(team);
  // Drei Kennzahlen im Kopf: Platz, Form, nächstes Spiel. Punkte, Bilanz und Tore stehen in der Tabellenkarte.
  const kacheln: string[] = [];
  if (zeile) {
    kacheln.push(`<div class="stat"><b class="a">${zeile.position}.<small>von ${teams}</small></b><span>Platz</span></div>`);
  }
  if (form) kacheln.push(`<div class="stat"><b>${form}</b><span>Form</span></div>`);
  if (naechstes) {
    const start = new Date(naechstes.starts_at);
    kacheln.push(`<div class="stat"><b class="a"${naechstes.is_live ? '' : ` data-countdown="${h(naechstes.starts_at)}"`}>${naechstes.is_live ? 'Jetzt' : h(inTagen(start, now))}</b><span>${naechstes.is_live ? 'Spiel läuft' : `Nächstes Spiel · ${h(DATUM_KURZ.format(start))}`}</span></div>`);
  }
  return `<header class="hero"><div class="wrap">
  <button type="button" class="theme" data-theme-toggle hidden aria-label="Farbschema: automatisch" title="Farbschema: automatisch">◐</button>
  ${verpassen}
  <a class="heim" href="${h(startUrl + anhang)}" aria-label="Zur Startseite">${logo ? `<img class="logo" src="${logo}" alt="">` : `<div class="initialen" aria-hidden="true">${h(initialen)}</div>`}</a>
  <div class="verein"><a class="heim titel" href="${h(startUrl + anhang)}"><span class="kicker">${h(clubName())}</span></a></div>
  ${gruppenKaesten(mannschaften, team.team_id, anhang, true, startUrl)}
  <div class="teaminfo">
    <h1>${h(team.label)}</h1>
    <div class="sub">${h(wettbewerb)}${saison ? ` · Saison ${h(saison)}` : ''}</div>
  </div>
  ${kacheln.length > 0 ? `<div class="stats">${kacheln.join('')}</div>` : ''}
</div></header>
<div class="mini" data-mini hidden inert>
  <a class="mlogo" href="${h(startUrl + anhang)}" aria-label="Zur Startseite">${logo ? `<img src="${logo}" alt="">` : `<span class="ini" aria-hidden="true">${h(initialen)}</span>`}</a>
  <b>${h(team.label)}</b>
  <span class="minfo">${[zeile ? `${zeile.position}. Platz` : '', naechstes ? (naechstes.is_live ? `läuft gegen ${gegnerVon(naechstes)}` : `${DATUM_KURZ.format(new Date(naechstes.starts_at))} ${naechstes.is_home ? 'gegen' : 'bei'} ${gegnerVon(naechstes)}`) : ''].filter(Boolean).map(x => h(x)).join(' · ')}</span>
  <button type="button" class="nachoben" data-nach-oben aria-label="Nach oben">↑</button>
</div>`;
}

/**
 * Der Gegner-Steckbrief unter dem nächsten Spiel — dieselben drei Dinge wie
 * in der Ankündigung des Bots (`gegnerSteckbrief`): seine Tabellenzeile, seine
 * letzten Ergebnisse (aus dem Spielplan, den der Tageslauf für ihn geholt
 * hat — die Seite selbst holt nichts) und der Direktvergleich aus den
 * eigenen Spielen. Leer, wenn es zu ihm nichts zu sagen gibt.
 */
function gegnerSteckbriefHtml(team: HandballTeamView, m: HandballMatchView, now: Date): string {
  return steckbriefHtml(team, m.is_home ? m.away_id : m.home_id, gegnerVon(m), m.match_id, now);
}

/** Der Steckbrief zu einer beliebigen Mannschaft der Staffel; `ausser` ist ein Spiel, das im Direktvergleich nicht mitzählt. */
function steckbriefHtml(team: HandballTeamView, gid: string, name: string, ausser: string, now: Date): string {
  const zeile = team.standings.flatMap(s => s.rows).find(r => r.teamId === gid);
  const form = opponentFormFor(gid);
  const letzte = (form?.matches ?? [])
    .filter(g => g.status === 'finished' && g.scoreHome !== null && g.scoreAway !== null && g.id !== ausser)
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
    .slice(0, 5)
    .map(g => {
      const heim = g.homeId === gid;
      const eigene = heim ? g.scoreHome! : g.scoreAway!;
      const andere = heim ? g.scoreAway! : g.scoreHome!;
      return { klasse: eigene > andere ? 'w' : eigene < andere ? 'l' : '', text: `${g.scoreHome}:${g.scoreAway} ${heim ? 'gegen' : 'bei'} ${heim ? g.awayName : g.homeName}`, datum: datumKurz(new Date(g.startsAt), now) };
    });
  const duelle = team.matches.filter(h => h.match_id !== ausser && (h.status === 'finished' || h.rated) && (h.is_home ? h.away_id : h.home_id) === gid
    && h.score_home !== null && h.score_away !== null);
  if (!zeile && letzte.length === 0 && duelle.length === 0) return '';
  const logo = logoPfad(gid, './');
  const initialen = name.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join('').slice(0, 3) || '?';
  const zeilen: string[] = [];
  if (letzte.length > 0) {
    zeilen.push(`<div class="zeile"><span class="lbl">Zuletzt</span><span class="form">${letzte.slice().reverse().map(l => `<i class="${l.klasse}" title="${h(`${l.text} · ${l.datum}`)}"></i>`).join('')}</span><span class="res">${letzte.slice(0, 3).map(l => h(l.text)).join(' · ')}</span></div>`);
  }
  if (duelle.length > 0) {
    zeilen.push(`<div class="zeile"><span class="lbl">${duelle.length === 1 ? 'Hinspiel' : 'Bisher'}</span><span class="res">${duelle.map(d => `${standHeimGast(d)} (${d.is_home ? 'H' : 'A'})`).join(' · ')}</span></div>`);
  }
  return `<div class="gegner">
    <div class="kopf">${logo ? `<img src="${logo}" alt="">` : `<span class="ini" aria-hidden="true">${h(initialen)}</span>`}<div><b>${h(name)}</b><span>${zeile ? `${zeile.position}. Platz · ${zeile.won}-${zeile.drawn}-${zeile.lost} · ${zeile.goalsFor}:${zeile.goalsAgainst} Tore · ${punkteText(zeile)} Punkte` : 'Noch ohne Tabellenzeile'}</span></div></div>
    ${zeilen.join('')}
  </div>`;
}

/**
 * Der Spielverlauf als Kurve: die Führung aus eigener Sicht je Spielminute,
 * über der Nulllinie in Grün, darunter in Rot — eine Grafik, die ohne Namen
 * auskommt und deshalb auch ohne den zweiten Schalter erscheinen darf.
 * Null, wenn die Torfolge fehlt, leer ist oder keine Minuten trägt.
 */
export function spielverlaufSvg(m: HandballMatchView): string | null {
  const events = (m.events ?? []).filter(e => e.minute !== null && e.goal);
  if (events.length < 2) return null;
  const punkte = events.map(e => ({ min: Math.max(0, e.minute!), diff: m.is_home ? e.home - e.away : e.away - e.home, home: e.home, away: e.away }));
  const ende = Math.max(60, Math.ceil(Math.max(...punkte.map(p => p.min))));
  const maxDiff = Math.max(3, ...punkte.map(p => Math.abs(p.diff)));
  const W = 600, H = 170, L = 30, R = 46, T = 14, B = 26;
  const x = (min: number) => L + (min / ende) * (W - L - R);
  const y = (d: number) => T + ((maxDiff - d) / (2 * maxDiff)) * (H - T - B);
  const y0 = y(0);
  // Stufenkurve: der Stand gilt, bis das nächste Tor fällt.
  let d = `M ${x(0).toFixed(1)} ${y0.toFixed(1)}`;
  let letzte = 0;
  for (const p of punkte) {
    d += ` H ${x(p.min).toFixed(1)} V ${y(p.diff).toFixed(1)}`;
    letzte = p.diff;
  }
  d += ` H ${x(ende).toFixed(1)}`;
  const flaeche = `${d} V ${y0.toFixed(1)} Z`;
  const ticks = [0, 15, 30, 45, 60].filter(t => t <= ende);
  const halbzeit = m.halftime_home !== null && m.halftime_away !== null
    ? `${m.halftime_home}:${m.halftime_away}` : null;
  const gid = `sv${m.match_id.replace(/[^a-z0-9]/gi, '')}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Spielverlauf: Führung je Spielminute">
<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="${T}" x2="0" y2="${H - B}"><stop offset="0" stop-color="var(--win)" stop-opacity=".35"/><stop offset="${((y0 - T) / (H - T - B)).toFixed(4)}" stop-color="var(--win)" stop-opacity=".35"/><stop offset="${((y0 - T) / (H - T - B)).toFixed(4)}" stop-color="var(--loss)" stop-opacity=".35"/><stop offset="1" stop-color="var(--loss)" stop-opacity=".35"/></linearGradient></defs>
${ticks.map(t => `<line x1="${x(t).toFixed(1)}" y1="${T}" x2="${x(t).toFixed(1)}" y2="${H - B}" stroke="var(--line)" stroke-width="1"${t === 30 ? ' stroke-dasharray="4 4"' : ''}/><text x="${x(t).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${t}${t === 30 && halbzeit ? ` · HZ ${halbzeit}` : ''}</text>`).join('')}
<text x="${L - 6}" y="${(y(maxDiff) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">+${maxDiff}</text>
<text x="${L - 6}" y="${(y(-maxDiff) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">−${maxDiff}</text>
<line x1="${L}" y1="${y0.toFixed(1)}" x2="${W - R}" y2="${y0.toFixed(1)}" stroke="var(--muted)" stroke-width="1"/>
<path d="${flaeche}" fill="url(#${gid})" stroke="none"/>
<path d="${d}" fill="none" stroke="var(--hd)" stroke-width="2.5" stroke-linejoin="round"/>
<text x="${(W - R + 6).toFixed(1)}" y="${(y(letzte) + 4).toFixed(1)}" font-size="12" font-weight="700" fill="${letzte > 0 ? 'var(--win)' : letzte < 0 ? 'var(--loss)' : 'var(--muted)'}">${letzte > 0 ? '+' : ''}${letzte}</text>
</svg>`;
}

/** Die Torfolge als Zeile: „1:0 (2.) · 1:1 (4.) …" — der Stand nach jedem Tor, aus Sicht der Quelle (Heim:Gast). */
export function torfolgeText(m: HandballMatchView): string {
  const tore = (m.events ?? []).filter(e => e.goal);
  if (tore.length === 0) return '';
  // Das Tor gehört der Seite, deren Stand gestiegen ist — erkennbar am Stand davor.
  let vorher = { home: 0, away: 0 };
  const teile = tore.map(e => {
    const eigenes = m.is_home ? e.home > vorher.home : e.away > vorher.away;
    vorher = { home: e.home, away: e.away };
    const stand = `${e.home}:${e.away}`;
    const minute = e.minute !== null ? ` (${Math.ceil(e.minute)}.)` : '';
    return eigenes ? `<b>${stand}</b>${minute}` : `${stand}${minute}`;
  });
  return `<p class="torfolge">${teile.join(' · ')}</p>`;
}

/** Ab so vielen Toren in Folge ist es ein Lauf, der einen Satz wert ist. */
const LAUF_AB = 4;
/** Unter so vielen Toren erzählt die Torfolge nichts (abgebrochen, lückenhaft eingetragen). */
const GESCHICHTE_AB_TOREN = 6;

/**
 * Das Spiel in höchstens drei Sätzen, gerechnet aus der Torfolge — ohne
 * Namen und ohne fremden Dienst: der längste Lauf, wann die Führung zuletzt
 * wechselte, und wie die letzten zehn Minuten ausgingen. Stände stehen wie
 * überall Heim:Gast. Leer ohne (brauchbare) Torfolge.
 */
export function spielGeschichte(m: HandballMatchView): string[] {
  const tore = (m.events ?? []).filter(e => e.goal);
  if (tore.length < GESCHICHTE_AB_TOREN) return [];
  const eigen = m.is_home ? m.home_name : m.away_name;
  const gegner = gegnerVon(m);
  const wer = (eigenes: boolean) => (eigenes ? eigen : gegner);
  const min = (e: { minute: number | null }) => (e.minute !== null ? Math.max(1, Math.ceil(e.minute)) : null);
  // Das Tor gehört der Seite, deren Stand gestiegen ist; `diff` ist der Vorsprung der eigenen Mannschaft danach.
  let vorher = { home: 0, away: 0 };
  const folge = tore.map(e => {
    const heimTor = e.home > vorher.home;
    const davor = vorher;
    vorher = { home: e.home, away: e.away };
    return { e, davor, eigenes: m.is_home ? heimTor : !heimTor, diff: m.is_home ? e.home - e.away : e.away - e.home };
  });
  const saetze: string[] = [];

  // 1. Der längste Lauf.
  let bester = { von: 0, bis: 0 };
  for (let i = 0, start = 0; i < folge.length; i++) {
    if (i > 0 && folge[i].eigenes !== folge[i - 1].eigenes) start = i;
    if (i - start > bester.bis - bester.von) bester = { von: start, bis: i };
  }
  const laenge = bester.bis - bester.von + 1;
  if (laenge >= LAUF_AB) {
    const a = folge[bester.von]; const b = folge[bester.bis];
    const zeit = min(a.e) !== null && min(b.e) !== null ? ` zwischen der ${min(a.e)}. und ${min(b.e)}. Minute` : '';
    saetze.push(`Längster Lauf: ${laenge} Tore in Folge für ${wer(a.eigenes)}${zeit}, von ${a.davor.home}:${a.davor.away} auf ${b.e.home}:${b.e.away}.`);
  }

  // 2. Die Führung: wie oft sie wechselte und seit wann der Sieger vorn lag.
  let wechsel = 0; let seite = 0;
  for (const f of folge) {
    const s = Math.sign(f.diff);
    if (s !== 0 && seite !== 0 && s !== seite) wechsel++;
    if (s !== 0) seite = s;
  }
  const wechselSatz = wechsel > 0 ? `Die Führung wechselte ${wechsel === 1 ? 'einmal' : `${wechsel}-mal`}. ` : '';
  const letztes = folge[folge.length - 1];
  const sieger = Math.sign(letztes.diff);
  if (sieger === 0) {
    const zeit = min(letztes.e) !== null ? ` in der ${min(letztes.e)}. Minute` : '';
    saetze.push(`${wechselSatz}Der Ausgleich zum ${letztes.e.home}:${letztes.e.away} fiel${zeit}.`);
  } else {
    // Das letzte Tor, nach dem der Sieger nicht vorn lag — das Tor danach war die Führung, die hielt.
    let zuletztNichtVorn = -1;
    folge.forEach((f, i) => { if (Math.sign(f.diff) !== sieger) zuletztNichtVorn = i; });
    const entscheidend = folge[zuletztNichtVorn + 1];
    if (zuletztNichtVorn === -1) saetze.push(`${wer(sieger > 0)} lag vom ersten Tor an vorn.`);
    else if (entscheidend) {
      const zeit = min(entscheidend.e) !== null ? ` in der ${min(entscheidend.e)}. Minute` : '';
      saetze.push(`${wechselSatz}${wer(sieger > 0)} ging${zeit} mit ${entscheidend.e.home}:${entscheidend.e.away} in Führung und gab sie nicht mehr ab.`);
    }
  }

  // 3. Die letzten zehn Minuten — nur, wenn jedes Tor eine Spielminute trägt.
  if (folge.every(f => f.e.minute !== null)) {
    const ende = Math.max(...folge.map(f => f.e.minute as number));
    const dauer = [40, 50, 60].find(d => d >= ende);
    if (dauer) {
      const schluss = folge.filter(f => (f.e.minute as number) > dauer - 10);
      const eigene = schluss.filter(f => f.eigenes).length;
      const fremde = schluss.length - eigene;
      if (eigene !== fremde) saetze.push(`Die letzten zehn Minuten gingen mit ${Math.max(eigene, fremde)}:${Math.min(eigene, fremde)} Toren an ${wer(eigene > fremde)}.`);
      else if (schluss.length > 0) saetze.push(`Die letzten zehn Minuten endeten ${eigene}:${fremde}.`);
    }
  }
  return saetze;
}

/** Die Spielgeschichte als Liste unter der Kurve — leer, wenn es nichts zu erzählen gibt. */
export function spielGeschichteHtml(m: HandballMatchView): string {
  const saetze = spielGeschichte(m);
  return saetze.length > 0 ? `<ul class="lines geschichte">${saetze.map(s => `<li>${h(s)}</li>`).join('')}</ul>` : '';
}

/**
 * Der Spielverlauf zu einem beendeten Spiel, aufklappbar. Er kommt ohne Namen
 * aus und steht immer da. Den Spielbericht der Quelle zeigt die Seite nicht
 * mehr — es bleibt der Verweis auf den Spielberichtsbogen (PDF). Leer, wenn
 * es keine Torfolge gibt. Immer zugeklappt, auch unter dem letzten Spiel.
 * Die Kurve und das Spiel in drei Sätzen (`spielGeschichte`): Die Torfolge
 * als Text (bis zu 60 Zwischenstände je Spiel) steht auf der Spielseite,
 * nicht 25-mal im Spielplan.
 */
function spielDetailsHtml(m: HandballMatchView): string {
  const verlauf = spielverlaufSvg(m);
  if (!verlauf) return '';
  return `<details class="more"><summary>Spielverlauf</summary>
    <div class="verlauf">${verlauf}</div>${spielGeschichteHtml(m)}
  </details>`;
}

/**
 * Wer ein Tor geworfen hat: bei der eigenen Mannschaft der Name aus dem Kader
 * (die Spieler-ID ist die Brücke, die Torfolge selbst maskiert bei der
 * Jugend), beim Gegner und ohne Kadereintrag die Rückennummer.
 */
function werfer(e: { player_id?: string | null; number?: number | null }, eigenes: boolean, namen: Map<string, string>): string | null {
  const name = eigenes && e.player_id ? namen.get(e.player_id) : undefined;
  if (name) return name;
  return e.number !== null && e.number !== undefined ? `Nr. ${e.number}` : null;
}

/** Vorsätze, die im Vereinsnamen nicht der Name sind („HSG Wölfe Voreifel“ → „Wölfe“). */
const VEREINS_VORSATZ = /^(HSG|JSG|SG|SC|TV|TuS|TSV|TSG|TG|TB|SV|HC|HV|VfL|VfB|MTV|DJK|BSV|ASV|SpVgg|FC|Handball)$/i;

/** Der Kurzname des Vereins für den Ticker: das erste Wort ohne Vorsatz. */
export function vereinsKurzname(name = clubName()): string {
  const woerter = name.split(/\s+/).filter(Boolean);
  return woerter.find(w => !VEREINS_VORSATZ.test(w)) ?? woerter[0] ?? name;
}

/** Ein Ereignis des Tickers mit allem, was Ticker, Statistik und Fazit daraus lesen. */
interface TickerEreignis {
  art: NonNullable<HandballMatchEventItem['kind']>;
  minute: number | null;
  home: number;
  away: number;
  block: string;
  /** true: Heim, false: Gast, null: unbekannt. */
  fuerHeim: boolean | null;
  eigenes: boolean;
  playerId: string | null;
  number: number | null;
  siebenmeter: boolean;
  /** „Ausgleich“, „Führung“, „3:0-Lauf“ — nur bei Toren. */
  hinweise: string[];
  /** Nummer der Auszeit dieser Mannschaft (1–3). */
  auszeitNr?: number;
}

/** Ab so vielen Toren in Folge steht der Lauf am Tor. */
const LAUF_HINWEIS_AB = 3;

export function tickerEreignisse(m: HandballMatchView, items: HandballMatchEventItem[]): TickerEreignis[] {
  let davor = { home: 0, away: 0 };
  let lauf = { heim: null as boolean | null, zahl: 0 };
  const auszeiten = { heim: 0, gast: 0 };
  return items.map(e => {
    const art = e.kind ?? 'tor';
    const fuerHeim = typeof e.is_home === 'boolean' ? e.is_home
      : art === 'tor' ? (e.home > davor.home ? true : e.away > davor.away ? false : null) : null;
    const hinweise: string[] = [];
    if (art === 'tor' && fuerHeim !== null) {
      const vorherDiff = fuerHeim ? davor.home - davor.away : davor.away - davor.home;
      const jetztDiff = fuerHeim ? e.home - e.away : e.away - e.home;
      if (jetztDiff === 0) hinweise.push('Ausgleich');
      else if (jetztDiff > 0 && vorherDiff <= 0 && davor.home + davor.away > 0) hinweise.push('Führung');
      lauf = lauf.heim === fuerHeim ? { heim: fuerHeim, zahl: lauf.zahl + 1 } : { heim: fuerHeim, zahl: 1 };
      if (lauf.zahl >= LAUF_HINWEIS_AB) hinweise.push(`${lauf.zahl}:0-Lauf`);
    }
    let auszeitNr: number | undefined;
    if (art === 'auszeit' && fuerHeim !== null) auszeitNr = fuerHeim ? ++auszeiten.heim : ++auszeiten.gast;
    if (art === 'tor') davor = { home: e.home, away: e.away };
    return {
      art, minute: e.minute, home: e.home, away: e.away, block: e.block, fuerHeim,
      eigenes: fuerHeim !== null && fuerHeim === m.is_home,
      playerId: e.player_id ?? null, number: e.number ?? null, siebenmeter: e.siebenmeter === true, hinweise, auszeitNr,
    };
  });
}

/** Der Name einer Seite im Ticker: die eigene als Kurzname des Vereins, der Gegner wie in der Spielliste. */
function seitenName(m: HandballMatchView, fuerHeim: boolean | null): string | null {
  if (fuerHeim === null) return null;
  return fuerHeim === m.is_home ? vereinsKurzname() : gegnerVon(m);
}

function minuteText(e: { minute: number | null }): string {
  return e.minute !== null ? `${Math.max(1, Math.ceil(e.minute))}.` : '–';
}

/** Eine Zeile des Tickers als HTML. */
function tickerZeile(m: HandballMatchView, e: TickerEreignis, namen: Map<string, string>): string {
  const min = `<span class="min">${minuteText(e)}</span>`;
  const fuer = seitenName(m, e.fuerHeim);
  const wer = e.fuerHeim === null ? null : werfer({ player_id: e.playerId, number: e.number }, e.eigenes, namen);
  const wen = `${fuer ? ` für ${h(fuer)}` : ''}${wer ? ` <span class="werfer">(${h(wer)})</span>` : ''}`;
  if (e.art === 'anpfiff' || e.art === 'halbzeit' || e.art === 'abpfiff') {
    const text = e.art === 'halbzeit' ? `Halbzeit · <b>${e.home}:${e.away}</b>`
      : e.art === 'abpfiff' ? `Abpfiff · <b>${e.home}:${e.away}</b>`
        : /^2\./.test(e.block) ? 'Anpfiff 2. Halbzeit' : 'Anpfiff';
    return `<li class="phase">${min} ${text}</li>`;
  }
  if (e.art === 'tor') {
    const hinweise = e.hinweise.map(t => ` <span class="hinweis">${h(t)}</span>`).join('');
    return `<li${e.eigenes ? ' class="eigen"' : ''}>${min} Tor${e.siebenmeter ? ' (7m)' : ''}${wen} · <b>${e.home}:${e.away}</b>${hinweise}</li>`;
  }
  const marke = e.art === 'zeitstrafe' ? '<span class="strafe zeit">2′</span>Zeitstrafe'
    : e.art === 'verwarnung' ? '<span class="strafe gelb" aria-hidden="true"></span>Verwarnung'
      : e.art === 'disqualifikation' ? '<span class="strafe rot" aria-hidden="true"></span>Disqualifikation'
        : e.art === 'auszeit' ? `<span class="strafe zeit">T</span>Auszeit${e.auszeitNr ? ` ${e.auszeitNr}/3` : ''}`
          : '<span class="strafe zeit">7m</span>Siebenmeter verworfen';
  return `<li class="karte${e.eigenes ? ' eigen' : ''}">${min} ${marke}${wen}</li>`;
}

/** Ein Ereignis als Klartext — für die Ansage an Screenreader und die Startseite. */
export function ereignisKlartext(m: HandballMatchView, e: TickerEreignis, namen: Map<string, string>): string {
  const fuer = seitenName(m, e.fuerHeim);
  const wer = e.fuerHeim === null ? null : werfer({ player_id: e.playerId, number: e.number }, e.eigenes, namen);
  const wen = `${fuer ? ` ${fuer}` : ''}${wer ? ` (${wer})` : ''}`;
  const stand = `${e.home}:${e.away}`;
  switch (e.art) {
    case 'tor': return `${minuteText(e)} Tor${e.siebenmeter ? ' (7m)' : ''}${wen} · ${stand}`;
    case 'zeitstrafe': return `${minuteText(e)} Zeitstrafe${wen}`;
    case 'verwarnung': return `${minuteText(e)} Verwarnung${wen}`;
    case 'disqualifikation': return `${minuteText(e)} Disqualifikation${wen}`;
    case 'auszeit': return `${minuteText(e)} Auszeit${wen}`;
    case 'siebenmeter_fehlwurf': return `${minuteText(e)} Siebenmeter verworfen${wen}`;
    case 'halbzeit': return `Halbzeit · ${stand}`;
    case 'abpfiff': return `Abpfiff · ${stand}`;
    default: return /^2\./.test(e.block) ? 'Anpfiff 2. Halbzeit' : 'Anpfiff';
  }
}

/** Dauer einer Zeitstrafe; eine Disqualifikation schwächt die Mannschaft ebenso zwei Minuten. */
const STRAFE_MIN = 2;

/**
 * Über- oder Unterzahl aus den Strafen: Wer gerade wie viele Spieler auf der
 * Bank hat, gemessen an der Spielminute `jetzt` (Minute über beide
 * Halbzeiten). Null, wenn beide gleich viele haben.
 */
export function zahlenverhaeltnis(ereignisse: TickerEreignis[], jetzt: number): { eigeneWeniger: number; gegnerWeniger: number; bis: number } | null {
  const aktiv = ereignisse.filter(e => (e.art === 'zeitstrafe' || e.art === 'disqualifikation') && e.minute !== null && e.fuerHeim !== null
    && e.minute <= jetzt && jetzt < e.minute + STRAFE_MIN);
  const eigene = aktiv.filter(e => e.eigenes);
  const gegner = aktiv.filter(e => !e.eigenes);
  if (eigene.length === gegner.length) return null;
  const mehr = eigene.length > gegner.length ? eigene : gegner;
  return { eigeneWeniger: eigene.length, gegnerWeniger: gegner.length, bis: Math.max(...mehr.map(e => (e.minute as number) + STRAFE_MIN)) };
}

/** „29:39“ → Sekunden; null ohne lesbare Uhr. */
function uhrSekunden(min: string | null | undefined): number | null {
  const t = /^(\d{1,3})(?::(\d{2}))?/.exec(min ?? '');
  return t ? Number(t[1]) * 60 + Number(t[2] ?? 0) : null;
}

/** So lange zählt die Seite die Spieluhr ohne neues Ereignis weiter — danach steht sie wieder. */
export const UHR_WEITER_MAX_S = 5 * 60;

function uhrText(sek: number): string {
  return `${Math.floor(sek / 60)}:${String(Math.floor(sek % 60)).padStart(2, '0')}`;
}

/**
 * Die Spieluhr der Live-Ansicht. Die Quelle nennt nur die Minute des letzten
 * Ereignisses; ab dem Zeitpunkt, an dem der Live-Takt sie zuerst sah, zählt
 * die Seite weiter (höchstens fünf Minuten, `app.js` jede Sekunde) und
 * schreibt „ca.“ davor. In der Halbzeitpause steht sie.
 */
function spieluhrHtml(live: HandballLiveView, pause: boolean, now: Date): { html: string; sekunden: number | null } {
  const basis = uhrSekunden(live.minute);
  if (basis === null) return { html: '', sekunden: null };
  if (pause) return { html: '<span class="uhr">Halbzeitpause</span>', sekunden: basis };
  const seit = live.uhr_seit ? Date.parse(live.uhr_seit) : NaN;
  const weiter = Number.isFinite(seit) ? Math.min(UHR_WEITER_MAX_S, Math.max(0, (now.getTime() - seit) / 1000)) : 0;
  const sek = basis + weiter;
  const daten = Number.isFinite(seit) ? ` data-uhr="${basis}" data-uhr-seit="${seit}" data-uhr-max="${UHR_WEITER_MAX_S}"` : '';
  return { html: `<span class="uhr"${daten}>${weiter > 0 ? 'ca. ' : ''}${uhrText(sek)} Min.</span>`, sekunden: sek };
}

/**
 * Die eigene Aufstellung (Reiter „Aufstellung“): Nummer, Name, Tore, 7m
 * (Treffer/Versuche) und Zeitstrafen. Die Aufstellung der Quelle kommt nur
 * alle zwei Minuten; Tore, Strafen und Siebenmeter zählt die Seite deshalb
 * zusätzlich aus dem Ticker und nimmt je Spalte den höheren Wert — so
 * widersprechen sich Ticker und Tabelle nicht. Namen aus dem Kader, ohne
 * Eintrag bleibt die Nummer. Sortiert nach Rückennummer.
 */
function aufstellungHtml(spieler: HandballLiveSpieler[], namen: Map<string, string>, ereignisse: TickerEreignis[] = []): string {
  const zaehle = (id: string, pruefe: (e: TickerEreignis) => boolean) => ereignisse.filter(e => e.eigenes && e.playerId === id && pruefe(e)).length;
  const zeilen = spieler.slice().sort((a, b) => a.number - b.number).map(p => {
    const name = namen.get(p.playerId) ?? '–';
    const tore = Math.max(p.goals, zaehle(p.playerId, e => e.art === 'tor'));
    const siebenTore = Math.max(p.sevenMeterGoals, zaehle(p.playerId, e => e.art === 'tor' && e.siebenmeter));
    const siebenVersuche = Math.max(p.sevenMeterAttempts, siebenTore + zaehle(p.playerId, e => e.art === 'siebenmeter_fehlwurf'));
    const zeitstrafen = Math.max(p.twoMinutes, zaehle(p.playerId, e => e.art === 'zeitstrafe'));
    const sieben = siebenVersuche > 0 ? `${siebenTore}/${siebenVersuche}` : '–';
    return `<tr><td class="nr">${p.number}</td><td>${h(name)}${p.isGoalkeeper ? ' <span class="muted small">TW</span>' : ''}</td><td class="z">${tore || '–'}</td><td class="z">${sieben}</td><td class="z">${zeitstrafen > 0 ? `${zeitstrafen}×` : '–'}</td></tr>`;
  }).join('');
  return `<table class="livekader" aria-label="Aufstellung und Statistik"><thead><tr><th class="nr">Nr.</th><th>Name</th><th class="z">Tore</th><th class="z">7m</th><th class="z">2 Min.</th></tr></thead><tbody>${zeilen}</tbody></table>`;
}

/** Die Steuerung der Live-Meldungen: Vibration an oder aus — gilt nur für dieses Gerät, das Skript blendet sie ein. */
export const VIBRATION_KNOPF = `<button type="button" class="btn ghost" data-vibration aria-pressed="true" hidden><span data-an>${ico('vibrate')} Vibration an</span><span data-aus hidden>${ico('vibrateOff')} Vibration aus</span></button>`;

/** Der Schalter „Nur Tore“ über dem Ticker — gilt nur für dieses Gerät, das Skript blendet ihn ein. */
const TICKER_FILTER_KNOPF = '<button type="button" class="btn ghost filterknopf" data-tickerfilter aria-pressed="false" hidden>Nur Tore</button>';

/** Drei Reiter ohne Skript: Radioknöpfe in einer Leiste, `:has()` zeigt das gewählte Feld. */
function reiterHtml(m: HandballMatchView, felder: Array<{ art: string; titel: string; inhalt: string }>): string {
  const sauber = m.match_id.replace(/[^\w-]/g, '');
  const rid = (art: string) => `reiter-${art}-${sauber}`;
  // Die IDs tragen die Spiel-ID, damit `app.js` die Wahl über die Aktualisierung rettet.
  const leiste = felder.map((f, i) => `<input type="radio" class="reiter-wahl w-${f.art}" name="reiter-${h(m.match_id)}" id="${rid(f.art)}"${i === 0 ? ' checked' : ''}><label for="${rid(f.art)}">${f.titel}</label>`).join('');
  return `<div class="reiter">
    <div class="reiter-leiste" role="radiogroup" aria-label="Ansicht">${leiste}</div>
    ${felder.map(f => `<div class="reiter-feld f-${f.art}">${f.inhalt}</div>`).join('\n    ')}
  </div>`;
}

/**
 * Die Live-Ansicht anstelle von „Nächstes Spiel": Spielstand klassisch (Heim
 * links, Gast rechts), Spieluhr, Über-/Unterzahl und drei Reiter — Ticker,
 * Aufstellung, Spielinfo. Liest nur, was der Live-Takt gespeichert hat; fehlt
 * es (der Takt ist aus oder die Quelle meldet noch nichts), bleibt es beim
 * Spielstand der Spielliste und einem Hinweis.
 */
function liveSpielHtml(team: HandballTeamView, m: HandballMatchView, now: Date): string {
  const live = m.live;
  const start = new Date(m.starts_at);
  const mitLive = live !== null && live.home !== null && live.away !== null;
  const heim = mitLive ? live.home : m.score_home;
  const gast = mitLive ? live.away : m.score_away;
  const stand = heim !== null && gast !== null ? `${heim}:${gast}` : '–:–';
  const hz = live?.halftime ? `${live.halftime.home}:${live.halftime.away}` : '';
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  const namen = new Map(rosterFor(team.team_id).map(r => [r.playerId, r.name] as const));
  const ereignisse = live ? tickerEreignisse(m, live.items) : [];
  const letztes = ereignisse[ereignisse.length - 1];
  const pause = letztes?.art === 'halbzeit';
  const uhr = live ? spieluhrHtml(live, pause, now) : { html: '', sekunden: null };
  // Die Minute über beide Halbzeiten, an der die Strafen gemessen werden: das letzte Ereignis plus die weitergezählte Zeit.
  const letzteMinute = [...ereignisse].reverse().find(e => e.minute !== null)?.minute ?? null;
  const basis = uhrSekunden(live?.minute);
  const jetztMinute = letzteMinute !== null ? letzteMinute + (uhr.sekunden !== null && basis !== null ? (uhr.sekunden - basis) / 60 : 0) : null;
  const zahl = jetztMinute !== null && !pause ? zahlenverhaeltnis(ereignisse, jetztMinute) : null;
  const wir = vereinsKurzname();
  const zahlHtml = zahl ? `<p class="zahl ${zahl.eigeneWeniger > zahl.gegnerWeniger ? 'unter' : 'ueber'}">${h(wir)} in ${zahl.eigeneWeniger > zahl.gegnerWeniger ? 'Unterzahl' : 'Überzahl'} · bis ca. ${Math.ceil(zahl.bis)}. Min.</p>` : '';

  const zeilen = ereignisse.map(e => tickerZeile(m, e, namen)).reverse();
  const nurToreMoeglich = ereignisse.some(e => e.art !== 'tor');
  const TICKER_SICHTBAR = 6;
  const oben = zeilen.slice(0, TICKER_SICHTBAR).join('');
  const aeltere = zeilen.slice(TICKER_SICHTBAR);
  const wort = nurToreMoeglich ? 'Ereignisse' : 'Tore';
  const tickerFeld = oben
    ? `${nurToreMoeglich ? TICKER_FILTER_KNOPF : ''}<ol class="livetore" aria-label="Letzte ${wort}">${oben}</ol>
    ${aeltere.length > 0 ? `<details class="more ticker"><summary>Alle ${zeilen.length} ${wort}</summary><ol class="livetore" aria-label="Frühere ${wort}">${aeltere.join('')}</ol></details>` : ''}`
    : '<p class="muted small">Noch kein Tor. Der Ticker füllt sich, sobald handball.net Ereignisse meldet.</p>';
  const kaderFeld = live?.aufstellung && live.aufstellung.length > 0
    ? aufstellungHtml(live.aufstellung, namen, ereignisse)
    : '<p class="muted small">Die Aufstellung kommt, sobald handball.net sie meldet.</p>';
  const auszeit = (eigen: boolean) => ereignisse.filter(e => e.art === 'auszeit' && e.eigenes === eigen && e.fuerHeim !== null).length;
  const routen = routenLinks(m);
  const infoFeld = `<ul class="lines spielinfo">
      <li><span class="lbl">Anwurf</span> ${h(ZEIT.format(start))} Uhr · ${m.is_home ? 'Heimspiel' : 'Auswärts'}</li>
      ${hz ? `<li><span class="lbl">Halbzeit</span> ${h(hz)}</li>` : ''}
      ${ereignisse.length > 0 ? `<li><span class="lbl">Auszeiten</span> ${h(wir)} ${auszeit(true)}/3 · ${h(gegnerVon(m))} ${auszeit(false)}/3</li>` : ''}
      <li><span class="lbl">Wettbewerb</span> ${h(m.competition_name)}${m.round ? `, ${m.round}. Spieltag` : ''}</li>
      ${halle ? `<li><span class="lbl">Halle</span> ${ico('pin')} ${h(halle)}</li>` : ''}
    </ul>
    ${routen.length > 0 ? `<div class="row mt-3">${routen.map(r => `<a class="btn ghost" href="${h(r.href)}" target="_blank" rel="noopener noreferrer">${ico('route')} ${h(r.label)}</a>`).join('')}</div>` : ''}`;
  const vorMin = live ? Math.max(0, Math.round((now.getTime() - Date.parse(live.fetched_at)) / 60000)) : null;
  const ansage = letztes ? ereignisKlartext(m, letztes, namen) : '';
  const uhrZeile = [uhr.html, live?.block && !pause ? h(live.block) : null, hz ? `Halbzeit ${h(hz)}` : null].filter(Boolean).join(' · ');
  return `<section class="card dark next live s-next" id="naechstes"${ansage ? ` data-ansage="${h(ansage)}"` : ''}>
  <h2>Läuft gerade <span class="badge live">Live</span></h2>
  <div class="livestand" aria-label="Spielstand" data-stand="${heim !== null && gast !== null ? stand : ''}" data-heim="${m.is_home ? '1' : '0'}">
    <span class="seite">${h(m.home_name)}</span>
    <b class="tore-gross">${stand}</b>
    <span class="seite">${h(m.away_name)}</span>
  </div>
  <div class="info">
    <span>${uhrZeile || 'Anwurf war um ' + h(ZEIT.format(start)) + ' Uhr'}</span>
  </div>
  ${zahlHtml}
  ${reiterHtml(m, [
    { art: 'ticker', titel: 'Ticker', inhalt: tickerFeld },
    { art: 'kader', titel: 'Aufstellung', inhalt: kaderFeld },
    { art: 'info', titel: 'Spielinfo', inhalt: infoFeld },
  ])}
  <p class="muted small abs-25">${vorMin !== null ? (vorMin < 1 ? 'Stand gerade eben' : `Stand vor ${vorMin} Min.`) : 'Der Zwischenstand kommt, sobald handball.net ihn liefert'} · die Seite aktualisiert sich selbst · Quelle: <a href="${h(m.url)}" target="_blank" rel="noopener noreferrer">handball.net</a></p>
  <div class="row mt-14">
    ${VIBRATION_KNOPF}
  </div>
</section>`;
}

/** Die gemeldete Aufstellung vor dem Anwurf: Nummer und Name, sortiert nach Rückennummer. */
function vorabKaderHtml(spieler: HandballLiveSpieler[], namen: Map<string, string>): string {
  const zeilen = spieler.slice().sort((a, b) => a.number - b.number)
    .map(p => `<li><span class="nr">${p.number}</span> ${h(namen.get(p.playerId) ?? '–')}${p.isGoalkeeper ? ' <span class="muted small">TW</span>' : ''}</li>`).join('');
  return `<details class="more aufstellung-vorab"><summary>Aufstellung (${spieler.length} gemeldet)</summary><ul class="vorabkader">${zeilen}</ul></details>`;
}

/**
 * Das Fazit eine Stunde lang nach dem Abpfiff anstelle von „Nächstes Spiel“:
 * Endstand, Halbzeit, beste Werfer, das Spiel in Sätzen und der ganze
 * Ticker zum Aufklappen. Liest den letzten Stand des Live-Takts.
 */
function fazitHtml(team: HandballTeamView, m: HandballMatchView, live: HandballLiveView, naechstes: HandballMatchView | null): string {
  const namen = new Map(rosterFor(team.team_id).map(r => [r.playerId, r.name] as const));
  const ereignisse = tickerEreignisse(m, live.items);
  const heim = m.score_home ?? live.home;
  const gast = m.score_away ?? live.away;
  const hz = m.halftime_home !== null && m.halftime_away !== null ? `${m.halftime_home}:${m.halftime_away}` : live.halftime ? `${live.halftime.home}:${live.halftime.away}` : '';
  const ausgang = m.won === true ? 'Sieg' : m.won === false ? 'Niederlage' : 'Unentschieden';
  // Beste Werfer der eigenen Mannschaft: aus der Aufstellung, ergänzt um die Tore im Ticker.
  const imTicker = new Map<string, number>();
  for (const e of ereignisse) if (e.art === 'tor' && e.eigenes && e.playerId) imTicker.set(e.playerId, (imTicker.get(e.playerId) ?? 0) + 1);
  const nummer = new Map<string, number>();
  for (const e of ereignisse) if (e.playerId && e.number !== null) nummer.set(e.playerId, e.number);
  for (const p of live.aufstellung ?? []) nummer.set(p.playerId, p.number);
  const toreJe = new Map<string, number>(imTicker);
  for (const p of live.aufstellung ?? []) toreJe.set(p.playerId, Math.max(p.goals, imTicker.get(p.playerId) ?? 0));
  const beste = [...toreJe.entries()].filter(([, t]) => t > 0).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([id, t]) => `${namen.get(id) ?? (nummer.has(id) ? `Nr. ${nummer.get(id)}` : 'Unbekannt')} (${t})`);
  const saetze = spielGeschichte({ ...m, events: live.items.filter(e => e.goal) });
  const zeilen = ereignisse.map(e => tickerZeile(m, e, namen)).reverse();
  const naechstesZeile = naechstes ? `<p class="muted small abs-3">Nächstes Spiel: ${h(DATUM_LANG.format(new Date(naechstes.starts_at)))}, ${h(ZEIT.format(new Date(naechstes.starts_at)))} Uhr ${naechstes.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(naechstes))}</p>` : '';
  return `<section class="card dark next s-next fazit" id="naechstes">
  <h2>Abpfiff <span class="badge">${h(ausgang)}</span></h2>
  <div class="livestand" aria-label="Endstand">
    <span class="seite">${h(m.home_name)}</span>
    <b class="tore-gross">${heim ?? '–'}:${gast ?? '–'}</b>
    <span class="seite">${h(m.away_name)}</span>
  </div>
  <div class="info"><span>${hz ? `Halbzeit ${h(hz)} · ` : ''}${h(m.competition_name)}${m.round ? `, ${m.round}. Spieltag` : ''}</span></div>
  ${beste.length > 0 ? `<p class="beste"><span class="lbl">Beste Werfer</span> ${beste.map(b => h(b)).join(' · ')}</p>` : ''}
  ${saetze.length > 0 ? `<ul class="lines geschichte">${saetze.map(t => `<li>${h(t)}</li>`).join('')}</ul>` : ''}
  ${zeilen.length > 0 ? `<details class="more ticker"><summary>Ticker zum Nachlesen (${zeilen.length})</summary><ol class="livetore">${zeilen.join('')}</ol></details>` : ''}
  ${naechstesZeile}
</section>`;
}

function naechstesSpielHtml(team: HandballTeamView, now: Date, baseUrl: string): string {
  const m = team.next_match;
  // Eine Stunde nach dem Abpfiff steht hier das Fazit — außer, das nächste Spiel läuft schon.
  const vorbei = team.matches.filter(x => x.nachlauf).sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
  if (vorbei?.nachlauf && !m?.is_live) return fazitHtml(team, vorbei, vorbei.nachlauf, m ?? null);
  if (!m) {
    return `<section class="card dark next s-next" id="naechstes"><h2>Nächstes Spiel</h2><p class="muted">Kein weiteres Spiel angesetzt.</p></section>`;
  }
  if (m.is_live) return liveSpielHtml(team, m, now);
  const start = new Date(m.starts_at);
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  const routen = routenLinks(m);
  const heute = tageBis(start, now) <= 0;
  return `<section class="card dark next s-next" id="naechstes">
  <h2>Nächstes Spiel <span class="badge" data-countdown="${h(m.starts_at)}">${h(inTagen(start, now))}</span></h2>
  <img class="bild" src="./bild/spiel.png" width="800" height="450" alt="${h(`${m.home_name} gegen ${m.away_name}`)}" loading="eager">
  <div class="info">
    <b>${m.is_home ? `gegen ${h(gegnerVon(m))}` : `bei ${h(gegnerVon(m))}`}</b>
    <span>${heute ? 'Heute' : h(DATUM_LANG.format(start))}, ${h(ZEIT.format(start))} Uhr · ${m.is_home ? 'Heimspiel' : 'Auswärts'}</span>
    ${halle ? `<span>${ico('pin')} ${h(halle)}</span>` : ''}
    <span class="muted small">${h(m.competition_name)}${m.round ? `, ${m.round}. Spieltag` : ''}</span>
  </div>
  <p class="livehinweis"><span class="punkt" aria-hidden="true"></span><span><b>Live ab Anwurf:</b> Ab ${h(ZEIT.format(start))} Uhr zeigt diese Seite hier den Spielstand und die Tore. Sie aktualisiert sich alle 15 Sekunden, meldet Tore mit Vibration und schaltet sich 20 Minuten vorher selbst um.</span></p>
  ${m.vorab_aufstellung && m.vorab_aufstellung.length > 0 ? vorabKaderHtml(m.vorab_aufstellung, new Map(rosterFor(team.team_id).map(r => [r.playerId, r.name] as const))) : ''}
  ${gegnerSteckbriefHtml(team, m, now)}
  <div class="row mt-14">
    ${teilenHtml({ url: baseUrl, titel: `${m.home_name} gegen ${m.away_name}`, text: `${m.home_name} gegen ${m.away_name} · ${DATUM_LANG.format(start)}, ${ZEIT.format(start)} Uhr${halle ? ` · ${halle}` : ''}`, bild: './bild/spiel.png' }).replace('class="btn teilen"', 'class="btn ghost teilen"')}
    ${routen.map(r => `<a class="btn ghost" href="${h(r.href)}" target="_blank" rel="noopener noreferrer">${ico('route')} ${h(r.label)}</a>`).join('')}
    <a class="btn ghost" href="${h(m.url)}" target="_blank" rel="noopener noreferrer">Spielseite auf handball.net</a>
  </div>
</section>`;
}

function letztesSpielHtml(team: HandballTeamView, baseUrl: string): string {
  const m = team.last_match;
  if (!m || m.score_home === null || m.score_away === null) return '';
  const start = new Date(m.starts_at);
  const ausgang = m.won === true ? 'Sieg' : m.won === false ? 'Niederlage' : 'Unentschieden';
  const hz = m.halftime_home !== null && m.halftime_away !== null ? `Halbzeit ${m.halftime_home}:${m.halftime_away}` : '';
  return `<section class="card result s-last" id="letztes">
  <h2>Letztes Spiel</h2>
  <img class="bild" src="./bild/endstand.png?match=${encodeURIComponent(m.match_id)}" width="800" height="450" alt="${h(`Endstand ${m.home_name} ${m.score_home}:${m.score_away} ${m.away_name}`)}" loading="lazy">
  <div class="row mt-3 zwischen">
    <div>
      <div class="stand">${standHeimGast(m)} <span class="muted stand-zusatz">${ausgang}${m.rated ? ' (gewertet)' : ''}</span></div>
      <div class="muted">${m.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(m))} · ${h(DATUM_LANG.format(start))}${hz ? ` · ${hz}` : ''}</div>
    </div>
    <div class="row">
      ${teilenHtml({ url: `${baseUrl}spiel/${encodeURIComponent(m.match_id)}`, titel: `${m.home_name} ${m.score_home}:${m.score_away} ${m.away_name}`, text: `Endstand: ${m.home_name} ${m.score_home}:${m.score_away} ${m.away_name}`, bild: `./bild/endstand.png?match=${encodeURIComponent(m.match_id)}` })}
      <a class="btn" href="${h(`./spiel/${encodeURIComponent(m.match_id)}`)}">Spielseite</a>
      ${m.report_url ? `<a class="btn" href="${h(m.report_url)}" target="_blank" rel="noopener noreferrer">Spielberichtsbogen (PDF)</a>` : ''}
      <a class="btn" href="${h(m.url)}" target="_blank" rel="noopener noreferrer">handball.net</a>
    </div>
  </div>
  ${spielDetailsHtml(m)}
</section>`;
}

/**
 * ▲/▼ gegenüber dem Stand nach dem **vorigen Spieltag** (`tendenzReferenz`),
 * nicht gegenüber dem letzten Abruf: Wer am Samstag spielt, während der
 * Tabellenführer erst am Sonntag dran ist, steht dazwischen kurz oben — das
 * ist kein Aufstieg, und der Sonntag danach kein Abstieg.
 */
function tendenz(row: HandballStandingRow, referenz: HandballStandingRow[] | null): string {
  if (!referenz) return '';
  const davor = referenz.find(r => r.teamId === row.teamId);
  if (!davor || davor.position === row.position) return '';
  return davor.position > row.position
    ? `<i class="up" title="${h(`von Platz ${davor.position} auf ${row.position} geklettert`)}">▲</i>`
    : `<i class="down" title="${h(`von Platz ${davor.position} auf ${row.position} gerutscht`)}">▼</i>`;
}

function tabelleHtml(team: HandballTeamView, now: Date, saison = ''): string {
  const s = team.standings[0];
  if (!s || s.rows.length === 0) return '';
  const spitze = Math.max(...s.rows.map(r => r.played));
  const referenz = tendenzReferenz(s);
  const gegnerNaechster = team.next_match ? (team.next_match.is_home ? team.next_match.away_id : team.next_match.home_id) : null;
  // Jede fremde Zeile ist antippbar und öffnet den Steckbrief der Mannschaft; ohne Skript bleibt sie eine gewöhnliche Zeile.
  const steckbriefe = new Map(s.rows.filter(r => r.teamId !== team.team_id).map(r => [r.teamId, steckbriefHtml(team, r.teamId, r.teamName, '', now)] as const).filter(([, html]) => html !== ''));
  const zeilen = s.rows.map(r => `<tr class="${r.teamId === team.team_id ? 'own' : ''}"${steckbriefe.has(r.teamId) ? ` data-sb="sb-${h(r.teamId)}" tabindex="0" role="button" aria-label="${h(`${r.teamName}: Steckbrief öffnen`)}"` : ''}>
    <td class="pos">${r.position}</td>
    <td class="name t">${h(r.teamName)}${tendenz(r, referenz)}${r.teamId === gegnerNaechster ? ' <span class="muted small">· nächster Gegner</span>' : ''}</td>
    <td${r.played < spitze ? ' class="muted"' : ''}>${r.played}</td>
    <td class="hide-sm">${r.won}</td><td class="hide-sm">${r.drawn}</td><td class="hide-sm">${r.lost}</td>
    <td class="hide-sm">${r.goalsFor}:${r.goalsAgainst}</td>
    <td>${r.goalsDiff > 0 ? '+' : ''}${r.goalsDiff}</td>
    <td class="pkt">${punkteText(r)}</td>
  </tr>`).join('');
  const spieltag = s.rows[0]?.round ?? 0;
  const unvollstaendig = s.rows.some(r => r.played < spitze);
  const hinweise = [
    referenz ? `▲▼ gegenüber dem Stand nach dem ${spieltag - 1}. Spieltag` : null,
    unvollstaendig ? 'Sp grau: weniger Spiele als die Spitze' : null,
  ].filter(Boolean);
  const eigene = s.rows.find(r => r.teamId === team.team_id);
  const kennzahlen = eigene ? `<dl class="kenn" aria-label="Unsere Zahlen">
    <div><dt>Punkte</dt><dd>${punkteText(eigene)}<small>${eigene.played} Sp.</small></dd></div>
    <div><dt>Siege · Unent. · Niederl.</dt><dd>${eigene.won}-${eigene.drawn}-${eigene.lost}</dd></div>
    <div><dt>Tore</dt><dd>${eigene.goalsFor}:${eigene.goalsAgainst}<small>${eigene.goalsDiff > 0 ? '+' : ''}${eigene.goalsDiff}</small></dd></div>
  </dl>` : '';
  const overlays = [...steckbriefe].map(([id, html]) => `<dialog class="popup steckbrief" id="sb-${h(id)}" aria-label="${h(`Steckbrief ${s.rows.find(r => r.teamId === id)?.teamName ?? ''}`)}">${html}<form method="dialog" class="schliessen"><button class="btn ghost" type="submit">Schließen</button></form></dialog>`).join('');
  return `<section class="card s-table" id="tabelle">
  <h2>Tabelle</h2>
  <p class="muted small abs-u25">${h(s.competition_name)}${spieltag ? ` · nach dem ${spieltag}. Spieltag` : ''}${unvollstaendig ? ' · Spieltag noch nicht komplett' : ''}</p>
  ${kennzahlen}
  <div class="rollbar"><table>
    <thead><tr><th>#</th><th class="name">Mannschaft</th><th>Sp</th><th class="hide-sm">S</th><th class="hide-sm">U</th><th class="hide-sm">N</th><th class="hide-sm">Tore</th><th>Diff</th><th>Pkt</th></tr></thead>
    <tbody>${zeilen}</tbody>
  </table></div>
  ${hinweise.length > 0 || steckbriefe.size > 0 ? `<p class="legend">${[...hinweise.map(x => h(x!)), ...(steckbriefe.size > 0 ? ['Zeile antippen: Steckbrief der Mannschaft'] : [])].join(' · ')}</p>` : ''}
  ${saison}
  ${overlays}
</section>`;
}

function spielplanHtml(team: HandballTeamView, now: Date): string {
  if (team.matches.length === 0) return '';
  const naechstesId = team.next_match?.match_id ?? null;
  // Eingeklappt bleiben drei Spiele sichtbar: das nächste und die zwei danach — am Saisonende die letzten drei.
  const ab = naechstesId ? team.matches.findIndex(m => m.match_id === naechstesId) : -1;
  const start3 = ab >= 0 ? Math.max(0, Math.min(ab, team.matches.length - 3)) : Math.max(0, team.matches.length - 3);
  const kurz = new Set(team.matches.slice(start3, start3 + 3).map(m => m.match_id));
  const items = team.matches.map(m => {
    const start = new Date(m.starts_at);
    const status = statusWort(m);
    const mitStand = m.score_home !== null && m.score_away !== null && (m.status === 'finished' || m.rated || m.is_live);
    let ergebnis: string;
    if (mitStand) {
      const klasse = m.is_live ? '' : m.won === true ? 'w' : m.won === false ? 'l' : '';
      ergebnis = `<span class="e ${klasse}" title="${h(m.is_live ? 'Zwischenstand' : m.won === true ? 'gewonnen' : m.won === false ? 'verloren' : 'unentschieden')}">${standHeimGast(m)}</span>`;
    } else if (status) {
      ergebnis = `<span class="e o">${h(status)}</span>`;
    } else {
      ergebnis = `<span class="e o">${h(ZEIT.format(start))} Uhr</span>`;
    }
    const gespieltEintrag = mitStand && !m.is_live;
    return `<li${m.match_id === naechstesId ? ' class="next"' : ''}${kurz.has(m.match_id) ? ' data-kurz' : ''} data-ha="${m.is_home ? 'heim' : 'aus'}" data-st="${gespieltEintrag ? 'gespielt' : 'kommend'}">
      <span class="d">${h(datumKurz(start, now))}<small>${m.round ? `${m.round}. Spieltag` : h(ZEIT.format(start))}</small></span>
      <span class="g"><a class="titel" href="${h(m.url)}" target="_blank" rel="noopener noreferrer">${h(gegnerVon(m))}</a><div class="ha">${m.is_home ? 'Heim' : 'Auswärts'}${m.venue_name ? ` · ${h(m.venue_name)}` : ''}${status && mitStand ? ` · ${h(status)}` : ''}${gespieltEintrag ? ` · <a class="spielseite" href="${h(`./spiel/${encodeURIComponent(m.match_id)}`)}">Spielseite →</a>` : ''}</div></span>
      ${ergebnis}
      ${mitStand && !m.is_live ? spielDetailsHtml(m) : ''}
    </li>`;
  }).join('');
  const bilanz = gespielt(team);
  const kPlan = klappe('spielplan', `${team.matches.length > 3 ? `${kurz.size} von ${team.matches.length} Spielen` : ''}`);
  return `<section class="card s-plan" id="spielplan"${team.matches.length > 3 ? kPlan.attr : ''}><h2>Spielplan${bilanz.length > 0 ? ` <span class="muted small h2-zusatz">${bilanz.length} von ${team.matches.length} gespielt</span>` : ''}</h2>
  <div class="filter" data-filter-bar role="group" aria-label="Spielplan filtern" hidden>
    <span class="ansicht" role="group" aria-label="Ansicht">${[['liste', 'Liste'], ['kalender', 'Kalender']].map(([k, l]) => `<button type="button" data-ansicht="${k}" aria-pressed="${k === 'liste'}">${l}</button>`).join('')}</span>
    ${[['alle', 'Alle'], ['heim', 'Heim'], ['aus', 'Auswärts'], ['kommend', 'Kommend'], ['gespielt', 'Gespielt']].map(([k, l]) => `<button type="button" class="liste-nur" data-filter="${k}" aria-pressed="${k === 'alle'}">${l}</button>`).join('')}
    ${naechstesId ? '<button type="button" data-jump class="jump liste-nur">Zum nächsten Spiel ↓</button>' : ''}
  </div>
  <ul class="plan">${items}</ul>
  ${kalenderHtml(team, now)}</section>`;
}

const MONAT = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Der Spielplan als Monatskalender — alle Monate mit einem Spiel, das Skript
 * zeigt einen davon und blättert. Heim und Auswärts stehen als Buchstabe vor
 * Uhrzeit oder Ergebnis, damit die Farbe nichts allein trägt. Ohne Skript
 * bleibt der Kalender unsichtbar (die Liste ist der Spielplan).
 */
function kalenderHtml(team: HandballTeamView, now: Date): string {
  const nachTag = new Map<string, HandballMatchView[]>();
  for (const m of team.matches) {
    if (m.status === 'cancelled') continue;
    const tag = TAG_ISO.format(new Date(m.starts_at));
    nachTag.set(tag, [...(nachTag.get(tag) ?? []), m]);
  }
  if (nachTag.size === 0) return '';
  const tage = [...nachTag.keys()].sort();
  const monate: string[] = [];
  for (let [j, mo] = tage[0]!.split('-').map(Number) as [number, number]; `${j}-${String(mo).padStart(2, '0')}` <= tage[tage.length - 1]!.slice(0, 7); mo === 12 ? (j++, mo = 1) : mo++) {
    monate.push(`${j}-${String(mo).padStart(2, '0')}`);
  }
  const heute = TAG_ISO.format(now);
  const aktuell = (team.next_match ? TAG_ISO.format(new Date(team.next_match.starts_at)) : tage[tage.length - 1]!).slice(0, 7);
  const html = monate.map(mon => {
    const [j, mo] = mon.split('-').map(Number) as [number, number];
    const erster = new Date(Date.UTC(j, mo - 1, 1));
    const versatz = (erster.getUTCDay() + 6) % 7;
    const anzahl = new Date(Date.UTC(j, mo, 0)).getUTCDate();
    const zellen: string[] = Array.from({ length: versatz }, () => '<div class="tag leer" aria-hidden="true"></div>');
    for (let t = 1; t <= anzahl; t++) {
      const iso = `${mon}-${String(t).padStart(2, '0')}`;
      const spiele = nachTag.get(iso) ?? [];
      const mitStand = (m: HandballMatchView) => m.score_home !== null && m.score_away !== null && (m.status === 'finished' || m.rated);
      const spielLink = (m: HandballMatchView) => `./spiel/${encodeURIComponent(m.match_id)}`;
      const label = (m: HandballMatchView) => `${DATUM_KURZ.format(new Date(m.starts_at))}, ${m.is_home ? 'Heimspiel gegen' : 'Auswärtsspiel bei'} ${gegnerVon(m)}${mitStand(m) ? `, ${standHeimGast(m)}` : `, ${ZEIT.format(new Date(m.starts_at))} Uhr`}`;
      // Ein Tag mit genau einem gespielten Spiel ist als ganze Zelle der Link: Der Chip allein wäre
      // auf dem Telefon kaum 17 px hoch. Mehrere Spiele an einem Tag behalten je einen Chip-Link.
      const zelleIstLink = spiele.length === 1 && mitStand(spiele[0]!);
      const chips = spiele.map(m => {
        // H/A fällt auf dem Telefon weg (die Zelle ist zu schmal); Auswärts zeigt dort der gestrichelte Rand.
        const inhalt = `<span class="hide-sm">${m.is_home ? 'H' : 'A'} </span>${h(mitStand(m) ? `${standHeimGast(m)}` : ZEIT.format(new Date(m.starts_at)))}`;
        const klasse = `chip ${m.is_home ? 'heim' : 'aus'} ${mitStand(m) ? (m.won === true ? 'w' : m.won === false ? 'l' : '') : ''}`.trim();
        if (zelleIstLink) return `<span class="${klasse}">${inhalt}</span>`;
        return mitStand(m)
          ? `<a class="${klasse}" href="${h(spielLink(m))}" title="${h(label(m))}" aria-label="${h(label(m))}">${inhalt}</a>`
          : `<span class="${klasse}" title="${h(label(m))}" aria-label="${h(label(m))}" role="img">${inhalt}</span>`;
      }).join('');
      const klasseTag = `tag${iso === heute ? ' heute' : ''}${spiele.length > 0 ? ' mit' : ''}`;
      zellen.push(zelleIstLink
        ? `<a class="${klasseTag}" href="${h(spielLink(spiele[0]!))}" title="${h(label(spiele[0]!))}" aria-label="${h(label(spiele[0]!))}"><span class="n" aria-hidden="true">${t}</span>${chips}</a>`
        : `<div class="${klasseTag}"><span class="n">${t}</span>${chips}</div>`);
    }
    return `<div class="monat" data-monat="${mon}"${mon === aktuell ? ' data-aktuell' : ''} hidden>
      <div class="monatskopf"><button type="button" data-monat-zurueck aria-label="Vorheriger Monat">‹</button><b>${h(MONAT.format(erster))}</b><button type="button" data-monat-weiter aria-label="Nächster Monat">›</button></div>
      <div class="raster" role="group" aria-label="${h(MONAT.format(erster))}">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(w => `<div class="wt" aria-hidden="true">${w}</div>`).join('')}${zellen.join('')}</div>
    </div>`;
  }).join('');
  return `<div class="kal" data-kalender>${html}</div>`;
}

/**
 * Die Saison unter der Tabelle: Tabellenplatz je Spieltag, Bilanz in Zeilen
 * und die Saisonkarte — zugeklappt als „Saisonverlauf".
 */
function saisonTeilHtml(team: HandballTeamView): string {
  const zeilen = alsKlartext(textSaison(team)).slice(1);
  const hatVerlauf = bildVerlauf(team) !== null;
  const karte = bildSaison(team) !== null;
  if (zeilen.length === 0 && !hatVerlauf && !karte) return '';
  return `<details class="more season" id="saison"><summary>Saisonverlauf</summary>
  <div class="body">
  ${hatVerlauf ? `<img class="bild" src="./bild/verlauf.png" alt="Tabellenplatz je Spieltag" loading="lazy" width="800">` : ''}
  ${zeilen.length > 0 ? `<ul class="lines">${zeilen.map(z => `<li>${h(z)}</li>`).join('')}</ul>` : ''}
  </div>
  ${karte ? `<img class="bild mt-14" src="./bild/saison.png" alt="Saisonkarte" loading="lazy" width="800" height="450">` : ''}
</details>`;
}

/** Die Saison als eigener Abschnitt — nur, wenn es (noch) keine Tabelle gibt, unter die sie gehört. */
function saisonHtml(team: HandballTeamView): string {
  const zeilen = alsKlartext(textSaison(team)).slice(1);
  const hatVerlauf = bildVerlauf(team) !== null;
  if (zeilen.length === 0 && !hatVerlauf) return '';
  const k = klappe('saison', zeilen[0] ?? 'Tabellenplatz je Spieltag');
  return `<section class="card season s-season" id="saison"${k.attr}>
  <h2>Saison</h2>
  ${k.zeile}
  <div class="body">
  ${hatVerlauf ? `<img class="bild" src="./bild/verlauf.png" alt="Tabellenplatz je Spieltag" loading="lazy" width="800">` : ''}
  ${zeilen.length > 0 ? `<ul class="lines">${zeilen.map(z => `<li>${h(z)}</li>`).join('')}</ul>` : ''}
  </div>
  ${bildSaison(team) ? `<img class="bild mt-14" src="./bild/saison.png" alt="Saisonkarte" loading="lazy" width="800" height="450">` : ''}
</section>`;
}

// Nicht `--p`: die Vereinsfarbe ist dunkel und verschwindet auf der dunklen Karte.
const TOR_FARBEN = ['var(--ad)', '#e0891a', '#8a63d2', '#c9403a', '#1f9d55'];

/**
 * Die Tore der besten Torschützen über die Saison — je Spieler eine
 * Linie mit der Summe nach jedem gespielten Spiel (die Legende nennt die
 * Namen); null unter zwei Spielen oder ohne Tore.
 */
export function torverlaufHtml(team: HandballTeamView): string | null {
  const top = playerStats(team.team_id).filter(p => p.goals > 0).slice(0, 5);
  const spiele = gespielt(team);
  if (top.length === 0 || spiele.length < 2) return null;
  const reihen = top.map(p => {
    const je = new Map(playerMatchLog(team.team_id, p.playerId).map(l => [l.matchId, l.goals]));
    let summe = 0;
    return { p, werte: spiele.map(m => (summe += je.get(m.match_id) ?? 0)) };
  });
  const maximum = Math.max(...reihen.map(r => r.werte[r.werte.length - 1]), 1);
  const W = 600, H = 180, L = 30, R = 14, T = 12, B = 24;
  const x = (i: number) => L + (i / (spiele.length - 1)) * (W - L - R);
  const y = (v: number) => T + ((maximum - v) / maximum) * (H - T - B);
  const linien = reihen.map((r, i) => `<path d="${r.werte.map((v, k) => `${k === 0 ? 'M' : 'L'} ${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')}" fill="none" stroke="${TOR_FARBEN[i]}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  const achse = [0, Math.round(maximum / 2), maximum].map(v => `<line x1="${L}" y1="${y(v).toFixed(1)}" x2="${W - R}" y2="${y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${v}</text>`).join('');
  const marken = spiele.map((_, i) => (i === 0 || i === spiele.length - 1 || (i + 1) % 5 === 0)
    ? `<text x="${x(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="11" fill="var(--muted)">${i + 1}</text>` : '').join('');
  const legende = reihen.map((r, i) => `<li><i class="tf${i}"></i>${h(r.p.name)} <b>${r.p.goals}</b></li>`).join('');
  return `<div class="verlauf"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Tore der besten Torschützen je Spiel, aufsummiert">${achse}${linien}${marken}</svg></div>
  <ul class="legende">${legende}</ul>
  <p class="muted small abs-1">Summe der Tore nach dem n-ten Spiel</p>`;
}

/**
 * Ob ein Foto der Vereinsseite gezeigt werden darf — `gruppe` oder die
 * Kontakt-ID eines Porträts. In der Vorschau: alles, was der Abruf vorhält —
 * Jugendbilder holt er ohnehin nur mit Freigabe (`clubdeskHolen`).
 * Öffentlich: nur, was die Einstellungsseite je Mannschaft freigegeben hat
 * (`SITE_PHOTOS`) — auch bei der Jugend.
 */
export function fotoFreigegeben(team: HandballTeamView, wer: string, vorschau: boolean): boolean {
  const portraet = wer !== 'gruppe';
  if (portraet && !portraits(team.team_id).some(p => p.contactId === wer)) return false;
  if (vorschau) return true;
  const frei = sitePhotos().get(team.team_id);
  return !!frei && (portraet ? frei.spieler : frei.gruppe);
}

/**
 * „Team": wer spielt — Gruppenbild, Kadergrafik und
 * die Porträts der Vereinsseite. Fotos in der Vorschau alle, öffentlich nach
 * Freigabe. Leer, wenn nichts davon da ist.
 */
function teamHtml(team: HandballTeamView, anhang: string, vorschau: boolean): string {
  const gruppe = hatGruppenbild(team.team_id) && fotoFreigegeben(team, 'gruppe', vorschau);
  const personen = portraits(team.team_id).filter(p => fotoFreigegeben(team, p.contactId, vorschau));
  const kader = bildKader(team) !== null;
  if (!gruppe && !kader && personen.length === 0) return '';
  const abschnitte = new Map<string, typeof personen>();
  for (const p of personen) abschnitte.set(p.section, [...(abschnitte.get(p.section) ?? []), p]);
  const teile = [gruppe ? 'Mannschaftsfoto' : '', kader ? 'Kader' : '', personen.length > 0 ? `${personen.length} Porträt${personen.length === 1 ? '' : 's'}` : ''].filter(Boolean);
  const k = klappe('team', teile.length > 1 ? `${teile.slice(0, -1).join(', ')} und ${teile[teile.length - 1]}` : teile[0]!);
  const fotos = gruppe || personen.length > 0;
  return `<section class="card s-team" id="team"${k.attr}>
  <h2>Team${vorschau && fotos ? ' <span class="badge">Vorschau</span>' : ''}</h2>
  ${k.zeile}
  ${gruppe ? `<img class="bild" src="./foto/gruppe.jpg${h(anhang)}" alt="${h(`Gruppenbild ${vereinsName(team.name)} ${team.label}`)}" loading="lazy" width="1600">` : ''}
  ${kader ? `<img class="bild${gruppe ? ' mt-14' : ''}" src="./bild/kader.png" alt="Kader" loading="lazy" width="800" height="450">` : ''}
  ${[...abschnitte].map(([titel, leute]) => `<h3 class="unter">${h(titel)}</h3>
  <ul class="portraets">${leute.map(p => `<li><img src="./foto/${h(p.contactId)}.jpg${h(anhang)}" alt="" loading="lazy" width="400" height="500"><b>${h(p.name)}</b>${p.position ? `<span>${h(p.position)}</span>` : ''}</li>`).join('')}</ul>`).join('')}
  ${fotos ? '<p class="muted small abs-25">Fotos: Vereinsseite der Wölfe Voreifel (ClubDesk).</p>' : ''}
</section>`;
}

/** „Statistiken": Torverlauf und Torjäger der Saison. */
function statistikenHtml(team: HandballTeamView): string {
  const stats = playerStats(team.team_id);
  const bester = stats.filter(p => p.goals > 0)[0];
  if (!bester) return '';
  const verlauf = torverlaufHtml(team);
  const k = klappe('statistiken', `${stats.length} Spieler · Torjäger ${bester.name} mit ${bester.goals} Toren`);
  return `<section class="card s-stats" id="statistiken"${k.attr}>
  <h2>Statistiken</h2>
  ${k.zeile}
  ${verlauf ? `<h3 class="unter">Tore im Saisonverlauf</h3>${verlauf}` : ''}
  <img class="bild" src="./bild/torjaeger.png" alt="Torschützen der Saison" loading="lazy" width="800">
</section>`;
}

/**
 * „Team-Infos nicht verpassen" (Startseite: „Alle Infos nicht verpassen"): die Wege im Kopf der Mannschaftsseite, rechtsbündig als
 * Icons mit der kleinen Überschrift darüber — Browser-Push (öffnet ein Fenster
 * mit dem Formular), Telegram-Bot (wenn er registriert ist), Kalender-Abo und
 * Feed (Adresse kopieren). Das Fenster steht für sich am Ende der Seite
 * (`<dialog>` liegt in der obersten Ebene und wird vom Kopf nicht beschnitten).
 */
export function verpassenHtml(baseUrl: string, pushEnabled: boolean, telegram: { link: string; handle: string } | null, club = false, team: { id: string; label: string } | null = null): { leiste: string; dialog: string } {
  const webcal = baseUrl.replace(/^https?:\/\//, 'webcal://') + 'kalender.ics';
  const appName = club ? SITE_TITEL : team?.label ?? '';
  const installTitel = `${appName} als App installieren`;
  const leiste = `<div class="verpassen" role="group" aria-labelledby="verpassen-titel">
    <span class="titel" id="verpassen-titel">${club ? 'Alle Infos nicht verpassen' : 'Team-Infos nicht verpassen'}</span>
    <span class="icons">
      <button type="button" class="vicon" data-dialog-open="push" title="Benachrichtigungen im Browser" aria-label="Benachrichtigungen im Browser" hidden>${ICON.bell}<span class="punkt" data-aktiv hidden></span></button>
      ${telegram ? `<a class="vicon tg" href="${h(telegram.link)}" target="_blank" rel="noopener noreferrer" title="Telegram-Bot ${h(telegram.handle)}" aria-label="Telegram-Bot ${h(telegram.handle)}">${ICON.send}</a>` : ''}
      ${club ? '' : `<a class="vicon" href="${h(webcal)}" title="Kalender abonnieren" aria-label="Kalender abonnieren">${ICON.calendar}</a>
      <button type="button" class="vicon rss" data-copy="${h(baseUrl + 'feed.xml')}" title="RSS-Feed-Adresse kopieren" aria-label="RSS-Feed-Adresse kopieren">${ICON.rss}</button>`}
      <a class="vicon" href="./?installieren=1" target="_blank" rel="noopener" data-install title="${h(installTitel)}" aria-label="${h(installTitel)}" hidden>${ICON.app}</a>
    </span>
  </div>`;
  const dialog = `<dialog class="popup" id="push" data-push="${pushEnabled ? '1' : '0'}" data-scope="${club ? 'club' : 'team'}" data-team="${h(team?.id ?? '*')}" data-label="${h(club ? 'Alle Heimspiele' : team?.label ?? '')}" aria-labelledby="push-titel">
  <h2 id="push-titel">${club ? 'Alle Heimspiele im Browser' : 'Benachrichtigungen im Browser'}</h2>
  <p class="lead">${club ? 'Eine Anmeldung, ohne eine Mannschaft zu wählen.' : 'Dieses Gerät sagt Bescheid, wenn ein Spiel ansteht und wie es ausgegangen ist.'} Wähle, was ankommen soll.</p>
  <p class="geltung" data-geltung>${club
    ? '<b>Gilt für:</b> alle Heimspiele aller Mannschaften des Vereins. Zusätzlich kannst du auf der Seite einer Mannschaft deren Auswärtsspiele abonnieren, beides geht gleichzeitig.'
    : '<b>Gilt für:</b> Heim- und Auswärtsspiele dieser Mannschaft. Alle Heimspiele des Vereins gibt es zusätzlich über die Glocke auf der <a href="../">Startseite</a>, beides geht gleichzeitig.'}</p>
  <p class="geltung" data-andere hidden></p>
  <p class="status" data-status role="status" aria-live="polite">${pushEnabled ? 'Einen Moment …' : 'Benachrichtigungen sind auf diesem Server nicht eingerichtet — Kalender und Feed gehen trotzdem.'}</p>
  <form data-form hidden>
    <fieldset class="themen">
      <legend>Was soll ankommen?</legend>
      <label class="thema"><input type="checkbox" name="thema" value="upcoming" checked>
        <span><b>Ankündigung</b><small>„Heute 18:00 Uhr: ${club ? 'Wölfe' : 'Spiel'} gegen …“ mit Halle und Gegner</small></span></label>
      <div class="opts einzug" data-lead>
        <label><input type="radio" name="lead" value="1h" checked> 1 Stunde vorher</label>
        <label><input type="radio" name="lead" value="3h"> 3 Stunden vorher</label>
        <label><input type="radio" name="lead" value="abend"> Am Vorabend, 19 Uhr</label>
      </div>
      <label class="thema"><input type="checkbox" name="thema" value="halftime" checked>
        <span><b>Halbzeitstand</b><small>„Halbzeit: 14:12“, sobald er vorliegt</small></span></label>
      <label class="thema"><input type="checkbox" name="thema" value="result" checked>
        <span><b>Endstand</b><small>„Endstand 28:24 — Sieg!“ mit Ergebniskarte und neuem Tabellenplatz</small></span></label>
      <label class="thema"><input type="checkbox" name="thema" value="change" checked>
        <span><b>Verlegungen und Absagen</b><small>„Spiel verlegt auf Sa 16:00 Uhr“</small></span></label>
      ${club ? `<label class="thema"><input type="checkbox" name="thema" value="preview" checked>
        <span><b>Wochenvorschau</b><small>Donnerstagabend: „Dieses Wochenende: 4 Heimspiele“ (ohne Halle, die steht auf der Startseite)</small></span></label>` : ''}
    </fieldset>
    <p class="muted small" data-zusammen aria-live="polite"></p>
    <p class="muted small">Nicht dabei: Aufstellungen, Spielernamen und Spielberichte.</p>
    <div class="row">
      <button class="btn primary" type="submit" data-subscribe>Benachrichtigungen einschalten</button>
      <button class="btn ghost" type="button" data-unsubscribe hidden>Ausschalten</button>
    </div>
  </form>
  <p class="muted small" data-ios hidden>iPhone und iPad: Safari erlaubt Benachrichtigungen nur für Seiten auf dem Home-Bildschirm. Erst „Teilen → Zum Home-Bildschirm", dann von dort öffnen und hier einschalten.</p>
  <form method="dialog" class="schliessen"><button class="btn ghost" type="submit">Schließen</button></form>
</dialog>
<dialog class="popup" id="installieren" aria-labelledby="installieren-titel">
  <h2 id="installieren-titel">${h(installTitel)}</h2>
  <p class="lead">${h(`„${appName}“`)} liegt dann wie eine App auf dem Startbildschirm: ein Tipp, und ${club ? 'alle Mannschaften sind' : 'Spielplan, Ergebnisse und Tabelle dieser Mannschaft sind'} da, in der vollen Ansicht und ohne Netz mit dem zuletzt geladenen Stand.</p>
  <div class="row" data-install-prompt hidden><button class="btn primary" type="button" data-install-go>Jetzt installieren</button></div>
  <div data-install-ios hidden>
    <ol>
      <li>In Safari auf „Teilen“ tippen (das Viereck mit dem Pfeil nach oben).</li>
      <li>„Zum Home-Bildschirm“ wählen.</li>
      <li>Mit „Hinzufügen“ bestätigen.</li>
    </ol>
    <p class="muted small">Aus WhatsApp, Instagram oder einer anderen App geöffnet? Erst „In Safari öffnen“ wählen.</p>
  </div>
  <p data-install-menu hidden>Im Menü des Browsers (⋮) „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen. Am Telefon geht das mit Chrome, Samsung Internet und Safari.</p>
  <p data-install-done hidden>Die App ist auf diesem Gerät schon installiert.</p>
  <form method="dialog" class="schliessen"><button class="btn ghost" type="submit">Schließen</button></form>
</dialog>`;
  return { leiste, dialog };
}

/**
 * Die ganze Seite als HTML. Liest nur, was `handballOverview()` schon
 * geliefert hat; kein Aufruf nach draußen. Ab 960 px zwei Spalten: links
 * das Spiel (nächstes, letztes, Tabelle mit Saisonverlauf, Team, Statistiken), rechts der
 * Spielplan; die Wege, nichts zu verpassen, sitzen als Icons im Kopf; am Telefon eine Spalte in
 * der Reihenfolge, in der man die Seite liest (`order` je Abschnitt).
 */
export function renderSiteHtml(team: HandballTeamView, opts: SiteRenderOptions): string {
  const now = opts.now ?? new Date();
  // In der Vorschau trägt jeder Verweis innerhalb der Seite den Schlüssel weiter.
  const anhang = opts.vorschau ? `?vorab=${encodeURIComponent(opts.vorschau)}` : '';
  const palette = vervollstaendigePalette(readPalette());
  const logo = logoPfad(team.team_id, './');
  const naechstes = team.next_match;
  const letztes = team.last_match;
  const beschreibung = naechstes
    ? `Nächstes Spiel: ${naechstes.is_home ? 'gegen' : 'bei'} ${gegnerVon(naechstes)}, ${DATUM_LANG.format(new Date(naechstes.starts_at))} um ${ZEIT.format(new Date(naechstes.starts_at))} Uhr`
    : letztes && letztes.score_home !== null
      ? `Zuletzt: ${standHeimGast(letztes)} ${letztes.is_home ? 'gegen' : 'bei'} ${gegnerVon(letztes)}`
      : 'Spielplan, Ergebnisse und Tabelle';
  const ogBild = naechstes && !naechstes.is_live
    ? `${opts.baseUrl}bild/spiel.png`
    : letztes && letztes.score_home !== null ? `${opts.baseUrl}bild/endstand.png?match=${encodeURIComponent(letztes.match_id)}` : null;
  const wettbewerb = team.standings[0]?.competition_name ?? aktuellesSpiel(team.matches)?.competition_name ?? '';
  const titel = `${vereinsName(team.name)}${team.championship_name ? ` · ${team.championship_name}` : ''}`;
  const botLink = handballBotLink();
  const botName = getHandballBotUsername();
  const telegram = botLink && botName ? { link: botLink, handle: `@${botName}` } : null;
  const verpassen = verpassenHtml(opts.baseUrl, opts.pushEnabled, telegram, false, { id: team.team_id, label: team.label });
  const abschnitte = {
    naechstes: naechstesSpielHtml(team, now, opts.baseUrl),
    letztes: letztesSpielHtml(team, opts.baseUrl),
    tabelle: tabelleHtml(team, now, saisonTeilHtml(team)),
    saison: '',
    team: teamHtml(team, anhang, !!opts.vorschau),
    statistiken: statistikenHtml(team),
    spielplan: spielplanHtml(team, now),
  };
  // Die Saison steht unter der Tabelle; nur ohne Tabelle (Saisonbeginn, Freundschaftsspiele) für sich.
  if (!abschnitte.tabelle) abschnitte.saison = saisonHtml(team);
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${h(titel)}</title>
<meta name="description" content="${h(beschreibung)}">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="${palette.primary}">
<meta name="color-scheme" content="light dark">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${h(team.label)}">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta property="og:type" content="website">
<meta property="og:title" content="${h(titel)}">
<meta property="og:description" content="${h(beschreibung)}">
<meta property="og:url" content="${h(opts.baseUrl)}">
${ogBild ? `<meta property="og:image" content="${h(ogBild)}">\n<meta property="og:image:width" content="1600">\n<meta property="og:image:height" content="900">\n<meta name="twitter:card" content="summary_large_image">` : ''}
<link rel="manifest" href="./manifest.webmanifest">
<link rel="icon" href="./logo.png" type="image/png">
<link rel="apple-touch-icon" href="./logo.png">
<link rel="alternate" type="application/rss+xml" title="${h(vereinsName(team.name))} — Ergebnisse" href="./feed.xml">
<script src="./theme.js?v=${inhaltsHash(SITE_THEME_JS)}"></script>
<link rel="stylesheet" href="./site.css?v=${siteCssText().hash}">
</head>
<body${istLiveFenster(naechstes, now) ? ' data-live="1"' : ''}>
<a class="skip" href="#inhalt">Zum Inhalt</a>
${opts.vorschau ? '<div class="vorschau-band" role="note">Vorschau — nur über deinen Vorschau-Link erreichbar. Fotos von der Vereinsseite, Rechte noch nicht geklärt.</div>' : ''}
<div class="offline" data-offline role="status" hidden>Du bist offline — gezeigt wird der zuletzt geladene Stand.</div>
${heroHtml(team, logo, now, opts.teams ?? [], anhang, '../', verpassen.leiste)}
${sprungleisteHtml([
  ['naechstes', naechstes?.is_live ? 'Läuft gerade' : 'Nächstes Spiel', abschnitte.naechstes],
  ['letztes', 'Letztes Spiel', abschnitte.letztes],
  ['tabelle', 'Tabelle', abschnitte.tabelle],
  ['spielplan', 'Spielplan', abschnitte.spielplan],
  ['saison', 'Saison', abschnitte.saison],
  ['team', 'Team', abschnitte.team],
  ['statistiken', 'Statistiken', abschnitte.statistiken],
])}
<main class="wrap" id="inhalt">
<div class="col main">
${abschnitte.naechstes}
${abschnitte.letztes}
${abschnitte.tabelle}
${abschnitte.saison}
${abschnitte.team}
${abschnitte.statistiken}
</div>
<div class="col side">
${abschnitte.spielplan}
</div>
</main>
<footer class="wrap">
  <div>Daten von <a href="https://www.handball.net/team/${encodeURIComponent(team.team_id)}" target="_blank" rel="noopener noreferrer">handball.net</a>${wettbewerb ? ` · ${h(wettbewerb)}` : ''}${opts.stand ? ` · Stand ${h(STAND.format(new Date(opts.stand)))} Uhr` : ''}.
  Spielzeiten in deutscher Ortszeit.</div>
  ${betreiberZeile()}
</footer>
${verpassen.dialog}
<script src="./app.js?v=${inhaltsHash(SITE_APP_JS)}" defer></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Manifest, Service Worker, Skript
// ---------------------------------------------------------------------------

export function renderManifest(team: HandballTeamView): Record<string, unknown> {
  const palette = vervollstaendigePalette(readPalette());
  // Jede Mannschaft ist eine eigene App: Der Name trägt die Mannschaft, sonst stünden auf dem
  // Startbildschirm mehrere gleiche Vereinsnamen nebeneinander.
  return {
    name: `${vereinsName(team.name)} ${team.label}`,
    short_name: team.label,
    description: team.championship_name ? `${team.championship_name} · Spielplan, Ergebnisse, Tabelle` : 'Spielplan, Ergebnisse, Tabelle',
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: palette.primary,
    theme_color: palette.primary,
    lang: 'de',
    id: './',
    icons: [
      { src: './logo-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: './logo.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
    shortcuts: [
      { name: 'Nächstes Spiel', url: './#naechstes' },
      { name: 'Tabelle', url: './#tabelle' },
      { name: 'Spielplan', url: './#spielplan' },
    ],
  };
}

/**
 * Das Manifest der Startseite: „Wölfe live" als installierbare App mit
 * der Wurzel als Scope — die Mannschaftsseiten liegen darunter und bleiben
 * in der App. Das Logo kommt von der ersten Mannschaft.
 */
export function renderStartManifest(erste: HandballTeamView): Record<string, unknown> {
  const palette = vervollstaendigePalette(readPalette());
  const logo = `./${encodeURIComponent(erste.team_id)}/`;
  return {
    name: SITE_TITEL,
    short_name: 'Wölfe live',
    description: `${clubName()} · Heimspiele, Spielorte und Ergebnisse aller Mannschaften`,
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: palette.primary,
    theme_color: palette.primary,
    lang: 'de',
    id: './',
    icons: [
      { src: `${logo}logo-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${logo}logo.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
    shortcuts: [
      { name: 'Heimspiele', url: './#heimspiele' },
      { name: 'Tabellenplätze', url: './#stand' },
    ],
  };
}

// ---------------------------------------------------------------------------
// RSS-Feed
// ---------------------------------------------------------------------------

function xml(text: string): string {
  return h(text);
}

/**
 * Der Feed der Mannschaft: Endstände (neueste zuerst), Verlegungen und
 * Absagen, dazu das nächste Spiel als eigener Eintrag, dessen GUID den
 * Termin trägt — ein verlegtes Spiel taucht damit als neuer Eintrag auf.
 * Für Feedreader, die kein Push und kein Telegram brauchen.
 */
export function renderFeedXml(team: HandballTeamView, baseUrl: string, now = new Date()): string {
  const items: Array<{ guid: string; title: string; desc: string; at: Date; link: string }> = [];
  const name = vereinsName(team.name);
  for (const m of gespielt(team)) {
    const start = new Date(m.starts_at);
    const hz = m.halftime_home !== null && m.halftime_away !== null ? ` · Halbzeit ${m.halftime_home}:${m.halftime_away}` : '';
    items.push({
      guid: `result:${m.match_id}`,
      title: `${paarungMitStand(name, m, m.score_home, m.score_away)} · ${ausgangWort(m)}${m.rated ? ' (gewertet)' : ''}`,
      desc: `${DATUM_LANG.format(start)}${hz} · ${m.competition_name}${m.round ? `, ${m.round}. Spieltag` : ''}`,
      at: new Date(Math.min(now.getTime(), start.getTime() + 75 * 60 * 1000)),
      link: m.url,
    });
  }
  for (const c of changesFor(team.team_id)) {
    const m = team.matches.find(x => x.match_id === c.match_id);
    if (!m) continue;
    const paarung = `${name} ${m.is_home ? 'gegen' : 'bei'} ${gegnerVon(m)}`;
    const wann = (iso: string) => `${DATUM_LANG.format(new Date(iso))}, ${ZEIT.format(new Date(iso))} Uhr`;
    const title = c.kind === 'cancelled' ? `Spiel abgesetzt: ${paarung}` : c.kind === 'postponed' ? `Spiel verschoben: ${paarung}` : `Spiel verlegt: ${paarung}`;
    const desc = c.kind === 'rescheduled'
      ? `ursprünglich ${wann(c.old_starts_at)} · jetzt ${wann(c.new_starts_at)}`
      : `war angesetzt für ${wann(c.old_starts_at)}`;
    items.push({ guid: `change:${c.change_id}`, title, desc, at: new Date(c.detected_at), link: m.url });
  }
  const n = team.next_match;
  if (n) {
    const start = new Date(n.starts_at);
    const halle = [n.venue_name, n.venue_address].filter(Boolean).join(', ');
    items.push({
      guid: `fixture:${n.match_id}:${n.starts_at}`,
      title: `Nächstes Spiel: ${name} ${n.is_home ? 'gegen' : 'bei'} ${gegnerVon(n)} — ${DATUM_LANG.format(start)}, ${ZEIT.format(start)} Uhr`,
      desc: `${n.is_home ? 'Heimspiel' : 'Auswärts'}${halle ? ` · ${halle}` : ''} · ${n.competition_name}${n.round ? `, ${n.round}. Spieltag` : ''}`,
      at: new Date(Math.min(now.getTime(), start.getTime() - 7 * 24 * 60 * 60 * 1000)),
      link: n.url,
    });
  }
  items.sort((a, b) => b.at.getTime() - a.at.getTime());
  const rss = items.slice(0, 40).map(i => `    <item>
      <guid isPermaLink="false">${xml(i.guid)}</guid>
      <title>${xml(i.title)}</title>
      <link>${xml(i.link)}</link>
      <description>${xml(i.desc)}</description>
      <pubDate>${i.at.toUTCString()}</pubDate>
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${xml(name)}</title>
    <link>${xml(baseUrl)}</link>
    <atom:link href="${xml(baseUrl)}feed.xml" rel="self" type="application/rss+xml"/>
    <description>${xml(team.championship_name ? `${team.championship_name} — Ergebnisse, Termine, Verlegungen` : 'Ergebnisse, Termine, Verlegungen')}</description>
    <language>de</language>
    <lastBuildDate>${now.toUTCString()}</lastBuildDate>
${rss}
  </channel>
</rss>
`;
}

/** Der Kalender der Seite — dieselbe Datei wie `/kalender` im Bot. */
export function renderSiteIcs(team: HandballTeamView): string {
  return icsKalender(team);
}

/** Die Mannschaft aus der Übersicht, oder null, wenn sie nicht eingetragen ist. */
export function siteTeam(teamId: string): { team: HandballTeamView; stand: string | null } | null {
  const sicht = seitenUebersicht();
  if (!sicht.configured) return null;
  const team = sicht.teams.find(t => t.team_id === teamId);
  return team ? { team, stand: sicht.updated_at } : null;
}
