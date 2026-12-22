/**
 * Die Handball-Microsite (Wiki „Handball-Verfolgung (handball.net)“ §7): eine öffentliche
 * Mannschaftsseite im CD des Vereins, ohne Anmeldung
 * — zum Weitergeben an Eltern, Spieler und Freunde, auch an die ohne Telegram.
 *
 * **Warum eine gerenderte Seite aus dem Dienst und kein zweiter Frontend-Build:**
 * Alles, was die Seite zeigt, liegt schon in der Datenbank (Spielplan,
 * Tabelle, Bilder des Bots). Ein eigener React-Build hätte eine zweite
 * Auslieferung gebraucht — hier ist es eine Route, die HTML zurückgibt.
 * Kein Bundler: Das CSS steht in `handballSiteAssets.ts`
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
 * `siteBaseUrl`, also aus `SITE_URL` oder `PUBLIC_URL`.
 *
 * **Kein Inline-JavaScript.** Die CSP des Dienstes erlaubt Skripte nur von `'self'`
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

import { sitePhotos, siteImprintUrl, sitePrivacyUrl, clubName } from '../config';
import { vereinsName } from './handballNamen';
import { playerNames, playerStats, playerMatchLog, rosterFor, tendenzReferenz, type HandballPlayerStats } from './handballStatistik';
import { readPalette, opponentFormFor } from './handballTeam';
import { seitenUebersicht, aktuellesSpiel, HANDBALL_GROUPS, NACHLAUF_FEST_MS, type HandballGroup, type HandballTeamView, type HandballMatchView } from './handballSicht';
import { ohneTestspiele } from './handballSaison';
import { vervollstaendigePalette, SCORER_MAX } from './handballTableImage';
import { bildKader, bildVerlauf, bildSaison } from './handballBotImages';
import { textSaison, alsKlartext } from './handballBotTexts';
import { handballBotLink, getHandballBotUsername } from './handballBotBasis';
import type { HandballStandingRow } from './handballNetClient';
import { inhaltsHash, SITE_APP_JS, SITE_THEME_JS } from './handballSiteAssets';
import { hatGruppenbild, portraits } from './clubdesk';
import { SITE_TITEL, LIVE_ABFRAGE_S, bildHtml, logoPfad, h, DATUM_LANG, DATUM_KURZ, ZEIT, STAND, datumKurz, saisonLabel, gegnerVon, punkteText, standHeimGast, statusWort, routenLinks, eigeneZeile, gespielt, sprungleisteHtml, klappe, liveAttribute, ICON, ico, teilenHtml, TAG_ISO, tageBis, inTagen, standHinweisHtml, anAbschnittsanfang, liveHinweisFaellig, vibrationsText } from './handballSiteBasis';
import { siteCssText } from './handballSiteDateien';
import { spielDetailsHtml, liveSpielHtml, vorabKaderHtml, fazitHtml } from './handballSiteLive';

// ---------------------------------------------------------------------------
// Konfiguration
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

/** Impressum und Datenschutzhinweis des Vereins — der Schluss des Footers jeder Seite, auch eingebettet. */
export function rechtlichesHtml(): string {
  const verweis = (url: string, text: string) => `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  return `<div class="rechtliches">${verweis(siteImprintUrl(), 'Impressum')} · ${verweis(sitePrivacyUrl(), 'Datenschutzhinweis')}</div>`;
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
    <div class="kopf">${logo ? `<img src="${logo}" alt="" loading="lazy">` : `<span class="ini" aria-hidden="true">${h(initialen)}</span>`}<div><b>${h(name)}</b><span>${zeile ? `${zeile.position}. Platz · ${zeile.won}-${zeile.drawn}-${zeile.lost} · ${zeile.goalsFor}:${zeile.goalsAgainst} Tore · ${punkteText(zeile)} Punkte` : 'Noch ohne Tabellenzeile'}</span></div></div>
    ${zeilen.join('')}
  </div>`;
}

function naechstesSpielHtml(team: HandballTeamView, now: Date, baseUrl: string, pushEnabled: boolean): string {
  const m = team.next_match;
  // Bis Montagabend steht hier das Fazit (`nachlaufEnde`) — außer, das nächste Spiel läuft schon
  // oder ist heute: Dann zählt nach der ersten Stunde wieder die Ankündigung.
  const vorbei = team.matches.filter(x => x.nachlauf).sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
  if (vorbei?.nachlauf && !m?.is_live) {
    const frisch = now.getTime() - Date.parse(vorbei.nachlauf.fetched_at) <= NACHLAUF_FEST_MS;
    const spieltag = !!m && tageBis(new Date(m.starts_at), now) <= 0;
    if (frisch || !spieltag) return fazitHtml(team, vorbei, vorbei.nachlauf, m ?? null);
  }
  if (!m) {
    return `<section class="card dark next s-next" id="naechstes"><h2>Nächstes Spiel</h2>
  <p>Gerade ist Pause: Es ist kein weiteres Spiel angesetzt. Sobald handball.net neue Termine hat, stehen sie hier.</p>
  <div class="row mt-14">
    ${(team.standings[0]?.rows.length ?? 0) > 0 ? '<a class="btn ghost" href="#tabelle">Zur Tabelle</a>' : ''}
    ${pushEnabled ? `<a class="btn ghost" href="./?benachrichtigungen=1">${ico('bell')} Bescheid bekommen</a>` : ''}
    <a class="btn ghost" href="${h(baseUrl.replace(/^https?:\/\//, 'webcal://'))}kalender.ics">${ico('calendar')} Kalender abonnieren</a>
  </div>
</section>`;
  }
  if (m.is_live) return liveSpielHtml(team, m, now);
  const start = new Date(m.starts_at);
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  const routen = routenLinks(m);
  const heute = tageBis(start, now) <= 0;
  return `<section class="card dark next s-next" id="naechstes">
  <h2>Nächstes Spiel <span class="badge" data-countdown="${h(m.starts_at)}">${h(inTagen(start, now))}</span></h2>
  ${bildHtml({ pfad: './bild/spiel', alt: `${m.home_name} gegen ${m.away_name}`, hoehe: 450, sofort: true })}
  <div class="info">
    <b>${m.is_home ? `gegen ${h(gegnerVon(m))}` : `bei ${h(gegnerVon(m))}`}</b>
    <span>${heute ? 'Heute' : h(DATUM_LANG.format(start))}, ${h(ZEIT.format(start))} Uhr · ${m.is_home ? 'Heimspiel' : 'Auswärts'}</span>
    ${halle ? `<span>${ico('pin')} ${h(halle)}</span>` : ''}
    <span class="muted small">${h(m.competition_name)}${m.round ? `, ${m.round}. Spieltag` : ''}</span>
  </div>
  ${liveHinweisFaellig(m.starts_at, now) ? `<p class="livehinweis"><span class="punkt" aria-hidden="true"></span><span><b>Live ab Anwurf:</b> Ab ${h(ZEIT.format(start))} Uhr zeigt diese Seite hier den Spielstand und die Tore. Sie aktualisiert sich alle ${LIVE_ABFRAGE_S} Sekunden${vibrationsText(', meldet Tore mit Vibration')} und schaltet sich 20 Minuten vorher selbst um.</span></p>` : ''}
  ${m.vorab_aufstellung && m.vorab_aufstellung.length > 0 ? vorabKaderHtml(m.vorab_aufstellung, playerNames(team.team_id)) : ''}
  ${gegnerSteckbriefHtml(team, m, now)}
  <div class="row mt-14">
    ${teilenHtml({ url: `${baseUrl}spiel/${encodeURIComponent(m.match_id)}`, titel: `${m.home_name} gegen ${m.away_name}`, text: `${m.home_name} gegen ${m.away_name} · ${DATUM_LANG.format(start)}, ${ZEIT.format(start)} Uhr${halle ? ` · ${halle}` : ''}`, bild: './bild/spiel.png' }).replace('class="btn teilen"', 'class="btn ghost teilen"')}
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
  ${bildHtml({ pfad: './bild/endstand', match: m.match_id, alt: `Endstand ${m.home_name} ${m.score_home}:${m.score_away} ${m.away_name}`, hoehe: 450 })}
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
    referenz ? `▲▼ gegenüber dem Stand nach dem ${referenz[0]!.round}. Spieltag` : null,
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

/** Der Spielplan. Jede Zeile führt auf die eigene Spielseite, auch vor dem Spiel (UXA-2-207); der Weg zu handball.net steht dort. */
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
      <span class="g"><a class="titel" href="${h(`./spiel/${encodeURIComponent(m.match_id)}`)}">${h(gegnerVon(m))}</a><div class="ha">${m.is_home ? 'Heim' : 'Auswärts'}${m.venue_name ? ` · ${h(m.venue_name)}` : ''}${status && mitStand ? ` · ${h(status)}` : ''}</div></span>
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
      // Ein Tag mit genau einem Spiel ist als ganze Zelle der Link: Der Chip allein wäre
      // auf dem Telefon kaum 17 px hoch. Mehrere Spiele an einem Tag haben je einen Chip-Link (44 px, `a.chip`).
      const zelleIstLink = spiele.length === 1;
      const chips = spiele.map(m => {
        // H/A fällt auf dem Telefon weg (die Zelle ist zu schmal); Auswärts zeigt dort der gestrichelte Rand.
        const inhalt = `<span class="hide-sm">${m.is_home ? 'H' : 'A'} </span>${h(mitStand(m) ? `${standHeimGast(m)}` : ZEIT.format(new Date(m.starts_at)))}`;
        const klasse = `chip ${m.is_home ? 'heim' : 'aus'} ${mitStand(m) ? (m.won === true ? 'w' : m.won === false ? 'l' : '') : ''}`.trim();
        if (zelleIstLink) return `<span class="${klasse}">${inhalt}</span>`;
        return `<a class="${klasse}" href="${h(spielLink(m))}" title="${h(label(m))}" aria-label="${h(label(m))}">${inhalt}</a>`;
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
  ${hatVerlauf ? bildHtml({ pfad: './bild/verlauf', alt: 'Tabellenplatz je Spieltag' }) : ''}
  ${zeilen.length > 0 ? `<ul class="lines">${zeilen.map(z => `<li>${h(z)}</li>`).join('')}</ul>` : ''}
  </div>
  ${karte ? bildHtml({ pfad: './bild/saison', alt: 'Saisonkarte', hoehe: 450, klasse: 'mt-14' }) : ''}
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
  ${hatVerlauf ? bildHtml({ pfad: './bild/verlauf', alt: 'Tabellenplatz je Spieltag' }) : ''}
  ${zeilen.length > 0 ? `<ul class="lines">${zeilen.map(z => `<li>${h(z)}</li>`).join('')}</ul>` : ''}
  </div>
  ${bildSaison(team) ? bildHtml({ pfad: './bild/saison', alt: 'Saisonkarte', hoehe: 450, klasse: 'mt-14' }) : ''}
</section>`;
}

// Nicht `--p`: die Vereinsfarbe ist dunkel und verschwindet auf der dunklen Karte.
// Die Werte stehen als Tokens `--tf1`–`--tf4` in `FEST` (`handballSiteAssets.ts`).
const TOR_FARBEN = ['var(--lk)', 'var(--tf1)', 'var(--tf2)', 'var(--tf3)', 'var(--tf4)'];

/**
 * Die Tore der besten Torschützen über die Saison — je Spieler eine
 * Linie mit der Summe nach jedem gespielten Spiel (die Legende nennt die
 * Namen); null unter zwei Spielen oder ohne Tore. Testspiele zählen wie in
 * `playerStats` nicht mit, sonst stünden sie als Spiele ohne Tore da.
 */
export function torverlaufHtml(team: HandballTeamView): string | null {
  const top = playerStats(team.team_id).filter(p => p.goals > 0).slice(0, 5);
  const spiele = ohneTestspiele(gespielt(team));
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
 * UXA-2-205: Der Kader als Text — dieselben Namen und Nummern, die `bildKader` zeichnet (dieselbe
 * Quelle, `rosterFor`), damit man sie am Telefon ohne Vergrößern liest und ein Screenreader sie nennt.
 */
function kaderListeHtml(teamId: string): string {
  const kader = rosterFor(teamId);
  const spieler = kader.filter(r => r.role === 'player');
  const stab = kader.filter(r => r.role === 'staff');
  const zeilen = spieler.map(p => {
    const rolle = [p.goalkeeper ? 'Tor' : '', p.captain ? 'Kapitän' : ''].filter(Boolean).join(', ');
    return `<li><span class="nr">${p.number === null ? '<span aria-hidden="true">–</span><span class="sr-only">ohne Nummer</span>' : `${p.number}${p.numberSource === 'lineup' ? '*' : ''}`}</span><span>${h(p.name)}${rolle ? ` <span class="muted small">${rolle}</span>` : ''}</span></li>`;
  }).join('');
  return `<ul class="kaderliste" aria-label="Kader mit Rückennummern">${zeilen}</ul>
  ${spieler.some(p => p.numberSource === 'lineup') ? '<p class="muted small abs-1">* Nummer aus der letzten Aufstellung</p>' : ''}
  ${stab.length > 0 ? `<p class="abs-25"><b>${stab.length === 1 ? 'Trainer' : 'Trainer und Betreuer'}:</b> ${stab.map(s => h(s.name)).join(', ')}</p>` : ''}`;
}

/** Die Torschützen als Text: dieselben Zeilen wie im Bild (`renderScorersSvg`), also höchstens `SCORER_MAX`. */
function torschuetzenListeHtml(stats: readonly HandballPlayerStats[]): string {
  return `<ol class="schuetzen">${stats.filter(p => p.goals > 0).slice(0, SCORER_MAX).map(p => `<li><span class="wer"><span class="nr">${p.number}</span><span>${h(p.name)}</span></span><b>${p.goals} Tor${p.goals === 1 ? '' : 'e'} <span class="muted small">${p.sevenMeterGoals > 0 ? `${p.sevenMeterGoals}× 7m · ` : ''}${p.games} Sp.</span></b></li>`).join('')}</ol>`;
}

/**
 * „Team": wer spielt — Gruppenbild, Kader als Grafik (zum Teilen) und als Liste und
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
  ${kader ? `${bildHtml({ pfad: './bild/kader', alt: 'Kader als Bild, alle Namen stehen darunter', hoehe: 450, klasse: gruppe ? 'mt-14' : '' })}
  ${kaderListeHtml(team.team_id)}` : ''}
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
  ${bildHtml({ pfad: './bild/torjaeger', alt: 'Torschützen der Saison als Bild, die Zahlen stehen darunter' })}
  ${torschuetzenListeHtml(stats)}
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
  // Die Mannschaft zuerst: Tabs und Link-Vorschauen kürzen hinten (UXA-3-208). Trägt das Label den Verein schon, reicht es.
  const titel = team.label.includes(clubName()) ? team.label : `${team.label} · ${vereinsName(team.name)}`;
  const botLink = handballBotLink();
  const botName = getHandballBotUsername();
  const telegram = botLink && botName ? { link: botLink, handle: `@${botName}` } : null;
  const verpassen = verpassenHtml(opts.baseUrl, opts.pushEnabled, telegram, false, { id: team.team_id, label: team.label });
  const abschnitte = {
    naechstes: anAbschnittsanfang(naechstesSpielHtml(team, now, opts.baseUrl, opts.pushEnabled === true), standHinweisHtml([team], now)),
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
<body${liveAttribute(team.matches, now)}>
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
  ${rechtlichesHtml()}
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

/** Die Mannschaft aus der Übersicht samt ihrem eigenen Stand, oder null, wenn sie nicht eingetragen ist. */
export function siteTeam(teamId: string): { team: HandballTeamView; stand: string | null } | null {
  const sicht = seitenUebersicht();
  if (!sicht.configured) return null;
  const team = sicht.teams.find(t => t.team_id === teamId);
  return team ? { team, stand: team.stand } : null;
}
