/**
 * Was jede Seite der Microsite braucht: Adressen und Freigabe (`siteConfig`), das
 * Maskieren von Text für HTML (`h`), Datums- und Zeitformate, die Wochenenden, die
 * Icons und der Teilen-Knopf.
 *
 * Aus `handballSite.ts` gelöst — ohne Abhängigkeit zurück, damit die Teile der Seite
 * (`handballSiteLive.ts`, `handballSiteFeeds.ts`, `handballSiteDateien.ts`) darauf bauen
 * können.
 */
import { siteEnabled, siteUrl, publicUrl as configPublicUrl } from '../config';
import { logoVersion } from './handballLogos';
import { neueSaisonNochLeer } from './handballTeam';
import { type HandballTeamView, type HandballMatchView } from './handballSicht';
import type { HandballStandingRow } from './handballNetClient';

export interface HandballSiteConfig {
  /** Der Schalter `SITE_ENABLED`. */
  enabled: boolean;
  /** Absolute Adresse der Seite mit Schrägstrich am Ende — aus `SITE_URL`, sonst der Pfad unter `PUBLIC_URL`. */
  baseUrl: string;
}

/** Der Name der Startseite — Titel, App-Name und Teilen-Titel. */
export const SITE_TITEL = 'Wölfe live - Handball im Revier';

/**
 * Die Wurzel, unter der die Seiten liegen: `SITE_URL` (eigene Domain vor dem
 * Proxy), sonst `PUBLIC_URL`. Die Mannschaftsseite ist `<Wurzel>/<Team-ID>/`.
 */
export function siteRootUrl(): string {
  return siteUrl() ?? configPublicUrl();
}

export function siteDefaultUrl(teamId: string): string {
  return `${siteRootUrl()}/${encodeURIComponent(teamId)}/`;
}

export function siteConfig(teamId: string): HandballSiteConfig {
  return { enabled: siteEnabled(), baseUrl: siteDefaultUrl(teamId) };
}

/**
 * So oft fragt eine offene Seite während eines Spiels nach. Texte und Rate-Limit der Seiten
 * folgen diesem Wert; in `site-app.js` steht er noch einmal, ein Test hält beide gleich.
 */
export const LIVE_ABFRAGE_S = 15;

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

export function datumKurz(d: Date, now: Date): string {
  return Math.abs(d.getTime() - now.getTime()) > JAHR_AB_MS ? DATUM_MIT_JAHR.format(d) : DATUM_KURZ.format(d);
}

/** Ab so kurz vor dem Anwurf erklären Start- und Mannschaftsseite die Live-Ansicht (UXA-3-212). */
const LIVE_HINWEIS_AB_MS = 24 * 60 * 60 * 1000;
export const liveHinweisFaellig = (startsAt: string, now: Date): boolean => Date.parse(startsAt) - now.getTime() <= LIVE_HINWEIS_AB_MS;

/** Satzteil zur Vibration. Verborgen, bis das Skript weiß, dass das Gerät sie kann (iPhones können es nicht). */
export const vibrationsText = (text: string): string => `<span data-vibration-text hidden>${h(text)}</span>`;

const TAG_LANG = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });

/** Der Termin als Überschrift: „Samstag, 26.12. · 20:30 Uhr“, weit entfernt mit Jahr wie `datumKurz`. */
export function terminTitel(d: Date, now: Date): string {
  const tag = Math.abs(d.getTime() - now.getTime()) > JAHR_AB_MS ? DATUM_LANG.format(d) : TAG_LANG.format(d);
  return `${tag} · ${ZEIT.format(d)} Uhr`;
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

/** Der Weg zur Halle: Google Maps, mit Koordinaten als Ziel, sonst mit der Anschrift als Suche; null ohne beides. */
export function routenLink(m: HandballMatchView): string | null {
  return m.venue_lat !== null && m.venue_lon !== null
    ? `https://www.google.com/maps/dir/?api=1&destination=${m.venue_lat},${m.venue_lon}`
    : m.venue_address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.venue_address)}` : null;
}

/** Der Knopf dazu, in den Knopfzeilen der Seiten — leer ohne Ziel. */
export function mapsKnopf(m: HandballMatchView, klasse: string): string {
  const href = routenLink(m);
  return href ? `<a class="${klasse}" href="${h(href)}" target="_blank" rel="noopener noreferrer">${ico('route')} Google Maps</a>` : '';
}

export function eigeneZeile(team: HandballTeamView): HandballStandingRow | null {
  return team.standings.flatMap(s => s.rows).find(r => r.teamId === team.team_id) ?? null;
}

/** Beendet oder gewertet, mit beiden Toren: ein Spiel mit Ergebnis. */
export function istGewertet(m: HandballMatchView): boolean {
  return (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null;
}

export function gespielt(team: HandballTeamView): HandballMatchView[] {
  return team.matches.filter(istGewertet);
}

/** Die Initialen eines Vereins oder einer Mannschaft für den Kreis ohne Logo. */
export function initialenVon(name: string, ersatz = 'HB'): string {
  return name.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join('').slice(0, 3) || ersatz;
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

export type Wochenende = { fr: string; sa: string; so: string };

/** Das Wochenende (Fr–So), auf dem ein Spiel liegt — null unter der Woche. */
function wochenendeVon(m: HandballMatchView): Wochenende | null {
  const tag = TAG_ISO.format(new Date(m.starts_at));
  const we = naechstesWochenende(new Date(`${tag}T12:00:00Z`));
  return [we.fr, we.sa, we.so].includes(tag) ? we : null;
}

/** Weder abgesetzt noch verlegt. */
export function findetStatt(m: HandballMatchView): boolean {
  return m.status !== 'cancelled' && m.status !== 'postponed';
}

/** Alle Heim- (`heim`) oder Auswärtsspiele, die an einem der Berliner Kalendertage `tage` stattfinden, nach Anwurf sortiert. */
export function spieleAm(teams: readonly HandballTeamView[], tage: readonly string[], heim: boolean): Array<{ t: HandballTeamView; m: HandballMatchView }> {
  return teams.flatMap(t => t.matches
    .filter(m => m.is_home === heim && findetStatt(m) && tage.includes(TAG_ISO.format(new Date(m.starts_at))))
    .map(m => ({ t, m })))
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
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
    .filter(m => istGewertet(m)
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

/**
 * Was der Seite sagt, wann sie sich selbst aktualisiert: `data-live`, solange ein Spiel läuft oder
 * gleich beginnt, und `data-live-ab` mit dem Beginn des nächsten Live-Fensters (leer ohne
 * angesetztes Spiel). Ohne den zweiten Wert blieb eine Seite, die früher geöffnet wurde, beim
 * alten Stand stehen (UXA-2-105).
 */
export function liveAttribute(spiele: ReadonlyArray<HandballMatchView | null | undefined>, now = new Date()): string {
  const kuenftig = spiele
    .filter((m): m is HandballMatchView => !!m && m.status === 'scheduled')
    .map(m => Date.parse(m.starts_at) - LIVE_VORLAUF_MS)
    .filter(ab => ab > now.getTime());
  const ab = kuenftig.length > 0 ? new Date(Math.min(...kuenftig)).toISOString() : '';
  return `${spiele.some(m => istLiveFenster(m, now)) ? ' data-live="1"' : ''} data-live-ab="${ab}"`;
}

/**
 * Ab diesem Alter gilt der Stand einer Mannschaft als veraltet: Der Spielplan kommt täglich, 36
 * Stunden heißen also, dass ein Abruf ausgefallen ist und auch das Nachfassen nichts gebracht hat.
 */
const VERALTET_AB_MS = 36 * 60 * 60 * 1000;

/**
 * Ob eine Mannschaft auf einem veralteten Stand steht. Ohne Spiele gibt es nichts, was veralten kann;
 * hat die Quelle für die neue Saison noch keinen Spielplan, ist auch nichts ausgefallen.
 */
export function istVeraltet(team: HandballTeamView, now: Date): boolean {
  return team.stand !== null && now.getTime() - Date.parse(team.stand) > VERALTET_AB_MS && !neueSaisonNochLeer(team, now, VERALTET_AB_MS);
}

/**
 * UXA-3-209: Der Hinweis über dem nächsten Spiel, wenn lange nichts von handball.net kam — eine
 * Verlegung stünde dann nicht auf der Seite. Er gilt je Mannschaft: Fällt nur eine aus, bleibt der
 * Stand der übrigen frisch. `teams` sind die, um die es auf der Seite geht; auf Seiten mit mehreren
 * nennt er die betroffenen. Leer, wenn alles frisch ist.
 */
export function standHinweisHtml(teams: readonly HandballTeamView[], now: Date): string {
  const alt = teams.filter(t => istVeraltet(t, now));
  if (alt.length === 0) return '';
  const aeltester = alt.map(t => t.stand!).sort()[0]!;
  const namen = alt.map(t => t.label);
  const wer = teams.length === 1 ? ''
    : alt.length === teams.length ? ' für alle Mannschaften'
      : ` für ${namen.length > 4 ? `${namen.slice(0, 3).join(', ')} und ${namen.length - 3} weitere` : namen.length > 1 ? `${namen.slice(0, -1).join(', ')} und ${namen.at(-1)}` : namen[0]}`;
  const quelle = alt.length === 1 ? `https://www.handball.net/team/${encodeURIComponent(alt[0]!.team_id)}` : 'https://www.handball.net';
  const verweis = `<a href="${h(quelle)}" target="_blank" rel="noopener noreferrer">handball.net</a>`;
  const folge = alt.some(t => t.next_match) ? `Eine Verlegung seitdem kann hier fehlen. Bitte vor der Fahrt auf ${verweis} nachsehen.` : `Ob es schon neue Termine gibt, steht auf ${verweis}.`;
  return `<p class="stand-hinweis" role="note"><b>Letzter Stand${h(wer)}: ${h(STAND.format(new Date(aeltester)))} Uhr.</b> ${folge}</p>`;
}

/** Setzt `zusatz` an den Anfang eines fertigen Abschnitts. */
export function anAbschnittsanfang(abschnitt: string, zusatz: string): string {
  return zusatz ? abschnitt.replace(/^(\s*<section[^>]*>)/, anfang => `${anfang}\n  ${zusatz}`) : abschnitt;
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

/** Inline-Icons für die Kanäle — `currentColor`, damit sie die Farbe der Kachel nehmen. */
export const ICON: Record<'bell' | 'send' | 'calendar' | 'rss' | 'share' | 'app' | 'pin' | 'route' | 'vibrate' | 'vibrateOff' | 'bellOff', string> = {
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

/** Die Breiten, in denen die Seite ihre Bilder anbietet. */
export const BILD_BREITEN = [800, 1200, 1600] as const;
export type BildBreite = typeof BILD_BREITEN[number];

/**
 * Ein berechnetes Bild zum Ansehen (PRF-3-103): WebP, und der Browser nimmt die Breite, die er
 * braucht. `pfad` ist die Adresse ohne Endung (`./bild/spiel`), `match` das Spiel dazu.
 */
export function bildHtml(o: { pfad: string; match?: string; alt: string; hoehe?: number; klasse?: string; sofort?: boolean }): string {
  const adresse = (b: BildBreite) => `${o.pfad}.webp?${o.match ? `match=${encodeURIComponent(o.match)}&` : ''}b=${b}`;
  return `<img class="bild${o.klasse ? ` ${o.klasse}` : ''}" src="${h(adresse(800))}" srcset="${h(BILD_BREITEN.map(b => `${adresse(b)} ${b}w`).join(', '))}" sizes="(min-width:960px) 690px, calc(100vw - 64px)" width="800"${o.hoehe ? ` height="${o.hoehe}"` : ''} alt="${h(o.alt)}" loading="${o.sofort ? 'eager' : 'lazy'}">`;
}

/** Der Kalendertag in deutscher Ortszeit als Zahl — für „heute", „morgen", „in 6 Tagen". */
export const TAG_ISO = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Berlin' });

export function tageBis(ziel: Date, now: Date): number {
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
