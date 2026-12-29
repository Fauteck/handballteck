/**
 * Die Unterseiten der Microsite: die Seite eines einzelnen Spiels und die
 * Startseite mit allen Mannschaften. Aus `handballSite.ts` gelöst
 * (ARC-3-001) — dort bleiben Mannschaftsseite, Bilder, Feed und Kalender.
 */

import { vervollstaendigePalette } from './handballTableImage';
import { changesFor } from './handballTeam';
import { vereinsName } from './handballNamen';
import { matchPlayers, playerNames } from './handballStatistik';
import { h, ico, routenLinks, statusWort, DATUM_LANG, teilenHtml, STAND, TAG_ISO, standHeimGast, DATUM_KURZ, SITE_TITEL, LIVE_ABFRAGE_S, punkteText, spielWochenende, naechstesWochenende, ergebnisWochenende, tagMonat, klappe, verschiebeTag, liveAttribute, sprungleisteHtml, logoPfad, inTagen, bildHtml, standHinweisHtml, anAbschnittsanfang, terminTitel, liveHinweisFaellig, vibrationsText } from './handballSiteBasis';
import { ZEIT, gegnerVon, datum } from './handballBotTexts';
import { siteCssText } from './handballSiteDateien';
import { rechtlichesHtml, type SiteTeamLink, type SiteRenderOptions, heroHtml, verpassenHtml, gruppenKaesten } from './handballSite';
import { spielverlaufSvg, spielGeschichteHtml, torfolgeText, VIBRATION_KNOPF, tickerEreignisse, ereignisKlartext, liveSpielHtml, fazitHtml } from './handballSiteLive';
import { inhaltsHash, SITE_THEME_JS, SITE_APP_JS } from './handballSiteAssets';
import { type HandballTeamView, HANDBALL_GROUPS } from './handballSicht';
import { handballBotLink, getHandballBotUsername } from './handballBotBasis';
import { clubName, palette as configPalette } from '../config';

// ---------------------------------------------------------------------------
// Unterseiten: Spielseite und Übersicht aller Mannschaften
// ---------------------------------------------------------------------------

/**
 * Das gemeinsame Gerüst der Unterseiten. Sie liegen eine Ebene tiefer als die
 * Mannschaftsseite (`/<Team-ID>/spiel/<Spiel>`) oder sind die Startseite; ihre
 * Dateien holen sie deshalb über `dateien` (Stil, Skript und Schrift liegen
 * unter der Mannschaft). Kein Manifest und kein eigener Service Worker — der
 * gehört der Mannschaftsseite.
 */
function unterseiteHtml(o: { refresh?: number; dialog?: string; breit?: boolean; ogLogo?: boolean; app?: { titel: string; manifest: string }; live?: string; titel: string; beschreibung: string; url: string; ogBild: string | null; dateien: string; kopf: string; inhalt: string; fuss: string }): string {
  const palette = vervollstaendigePalette(configPalette());
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${h(o.titel)}</title>
<meta name="description" content="${h(o.beschreibung)}">
<meta name="robots" content="noindex, nofollow">${o.refresh ? `\n<meta http-equiv="refresh" content="${o.refresh}">` : ''}
<meta name="theme-color" content="${palette.primary}">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="website">
<meta property="og:title" content="${h(o.titel)}">
<meta property="og:description" content="${h(o.beschreibung)}">
<meta property="og:url" content="${h(o.url)}">
${o.ogBild ? (o.ogLogo
    ? `<meta property="og:image" content="${h(o.ogBild)}">\n<meta property="og:image:width" content="512">\n<meta property="og:image:height" content="512">\n<meta name="twitter:card" content="summary">`
    : `<meta property="og:image" content="${h(o.ogBild)}">\n<meta property="og:image:width" content="1600">\n<meta property="og:image:height" content="900">\n<meta name="twitter:card" content="summary_large_image">`) : ''}
<link rel="icon" href="${o.dateien}logo.png" type="image/png">
${o.app ? `<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="${h(o.app.titel)}">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<link rel="manifest" href="${h(o.app.manifest)}">\n<link rel="apple-touch-icon" href="${o.dateien}logo.png">` : ''}
<script src="${o.dateien}theme.js?v=${inhaltsHash(SITE_THEME_JS)}"></script>
<link rel="stylesheet" href="${o.dateien}site.css?v=${siteCssText().hash}">
</head>
<body${o.live ?? ''}>
<a class="skip" href="#inhalt">Zum Inhalt</a>
<div class="offline" data-offline role="status" hidden>Du bist offline — gezeigt wird der zuletzt geladene Stand.</div>
${o.kopf}
<main class="wrap${o.breit ? ' breit' : ' schmal'}" id="inhalt">
${o.inhalt}
</main>
<footer class="wrap">
  ${o.fuss}
  ${rechtlichesHtml()}
</footer>
${o.dialog ?? ''}
<script src="${o.dateien}app.js?v=${inhaltsHash(SITE_APP_JS)}" defer></script>
</body>
</html>
`;
}

function initialenVon(name: string): string {
  return name.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join('').slice(0, 3) || 'HB';
}

/** Die Mannschaftswahl für Unterseiten, die eine Ebene tiefer liegen als die Mannschaftsseite. */
function teamsEineEbeneTiefer(teams: SiteTeamLink[]): SiteTeamLink[] {
  return teams.map(t => ({ ...t, url: `../${t.url}` }));
}

/**
 * Die Spielseite: ein einzelnes Spiel mit allem, was die Seite dazu weiß —
 * Spielstand und Halbzeit, Endstandbild, Spielverlauf mit Torfolge, Halle samt
 * Route und die Torschützen. Der Spielbericht der Quelle steht
 * nicht auf der Seite, nur der Verweis auf den Bogen (PDF). Läuft das Spiel,
 * steht statt der Paarung die Live-Ansicht der Mannschaftsseite da, und die
 * Seite holt sich den Stand selbst (FEA-3-103): Ein geteilter Link gilt vor,
 * während und nach dem Spiel. Zwischen Abpfiff und gemeldetem Ergebnis steht das Fazit
 * aus dem letzten Live-Stand. Null, wenn die Mannschaft dieses Spiel nicht hat.
 */
export function renderSpielHtml(team: HandballTeamView, matchId: string, opts: SiteRenderOptions): string | null {
  const gefunden = team.matches.find(x => x.match_id === matchId);
  if (!gefunden) return null;
  // Torfolge und Halbzeit kommen erst Minuten nach dem Endstand: Bis dahin gilt, was der Live-Takt zuletzt
  // sah — die Torfolge nur, wenn sie beim gemeldeten Endstand ankommt.
  const letzter = gefunden.nachlauf ?? null;
  const tore = letzter?.items.filter(e => e.goal) ?? [];
  const vollzaehlig = tore.at(-1)?.home === gefunden.score_home && tore.at(-1)?.away === gefunden.score_away;
  const m = letzter && gefunden.events === null
    ? { ...gefunden, events: vollzaehlig ? tore : null, halftime_home: gefunden.halftime_home ?? letzter.halftime?.home ?? null, halftime_away: gefunden.halftime_away ?? letzter.halftime?.away ?? null }
    : gefunden;
  const now = opts.now ?? new Date();
  const start = new Date(m.starts_at);
  const fertig = (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null;
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  const routen = routenLinks(m);
  const wettbewerb = `${m.competition_name}${m.round ? `, ${m.round}. Spieltag` : ''}`;
  const status = statusWort(m);
  const ausgang = !fertig ? null : m.won === true ? 'Sieg' : m.won === false ? 'Niederlage' : 'Unentschieden';
  const hz = fertig && m.halftime_home !== null && m.halftime_away !== null ? `Halbzeit ${m.halftime_home}:${m.halftime_away}` : null;
  const paarung = `${m.home_name} gegen ${m.away_name}`;
  const stand = fertig ? `${m.score_home}:${m.score_away}` : null;
  const titel = `${stand ? `${m.home_name} ${stand} ${m.away_name}` : paarung} · ${vereinsName(team.name)}`;
  const beschreibung = `${DATUM_LANG.format(start)}, ${ZEIT.format(start)} Uhr · ${wettbewerb}${ausgang ? ` · ${ausgang}` : ''}`;
  const logo = logoPfad(team.team_id, '../');
  const verlauf = fertig ? spielverlaufSvg(m) : null;
  const schuetzen = fertig ? matchPlayers(team.team_id, m.match_id).filter(g => g.goals > 0) : [];
  // Abgesetzt oder ohne Ergebnis beendet: nichts, was als Bild stimmt.
  const bildArt = fertig ? 'endstand' : m.status === 'scheduled' || m.is_live ? 'spiel' : null;
  const bild = bildArt ? `bild/${bildArt}.png?match=${encodeURIComponent(m.match_id)}` : null;
  const teilen = teilenHtml({ url: `${opts.baseUrl}spiel/${encodeURIComponent(m.match_id)}`, titel, text: stand ? `Endstand: ${m.home_name} ${stand} ${m.away_name}` : `${paarung} · ${DATUM_LANG.format(start)}, ${ZEIT.format(start)} Uhr`, bild: bild ? `../${bild}` : null });
  const kopf = heroHtml(team, logo, now, teamsEineEbeneTiefer(opts.teams ?? []), '', '../../');
  const teilenLeise = teilen.replace('class="btn teilen"', 'class="btn ghost teilen"');
  const verweise = `${routen.map(r => `<a class="btn ghost" href="${h(r.href)}" target="_blank" rel="noopener noreferrer">${ico('route')} ${h(r.label)}</a>`).join('')}${m.report_url ? `<a class="btn ghost" href="${h(m.report_url)}" target="_blank" rel="noopener noreferrer">Spielberichtsbogen (PDF)</a>` : ''}<a class="btn ghost" href="${h(m.url)}" target="_blank" rel="noopener noreferrer">Auf handball.net</a>`;
  const wannWo = `<p class="muted small abs-3">${h(DATUM_LANG.format(start))}, ${h(ZEIT.format(start))} Uhr${halle ? ` · ${h(halle)}` : ''} · Das Ergebnis der Quelle steht noch aus.</p>`;
  const oben = fertig ? null : m.is_live ? liveSpielHtml(team, m, now, teilenLeise) : letzter ? fazitHtml(team, m, letzter, null, `${wannWo}<div class="row mt-14">${teilenLeise}${verweise}</div>`) : null;
  // Die Kennung am Rückweg: Dahinter setzt der Live-Abruf ein, was neu dazukommt.
  // UXA-3-211: Der nächste Schritt für alle, die über einen geteilten Link kommen. Das Fenster zum Einschalten liegt
  // auf der Mannschaftsseite (dort gilt der Service Worker); ohne Push auf diesem Server bleibt das Kalender-Abo.
  const bescheid = m.status !== 'scheduled' || start.getTime() <= now.getTime() ? ''
    : opts.pushEnabled ? `<a class="btn primary" href="../?benachrichtigungen=1">${ico('bell')} Für dieses Team Bescheid bekommen</a>`
      : `<a class="btn primary" href="${h(`${opts.baseUrl.replace(/^https?:\/\//, 'webcal://')}kalender.ics`)}">${ico('calendar')} Kalender dieses Teams abonnieren</a>`;
  const inhalt = `<p id="zurueck"><a class="zurueck" href="../">← Zur Mannschaftsseite</a></p>
${anAbschnittsanfang(oben ?? `<section class="card" id="spiel">
  <h2>${fertig ? 'Endstand' : h(terminTitel(start, now))}${status && !fertig ? ` <span class="badge">${h(status)}</span>` : ''}</h2>
  <div class="spielstand" aria-label="${fertig ? 'Endstand' : 'Paarung'}">
    <span class="seite">${h(m.home_name)}</span>
    ${stand ? `<b class="tore-gross">${stand}</b>` : '<span class="gegen">gegen</span>'}
    <span class="seite">${h(m.away_name)}</span>
  </div>
  <div class="info">
    <span>${fertig ? `${h(DATUM_LANG.format(start))}, ${h(ZEIT.format(start))} Uhr · ` : ''}${m.is_home ? 'Heimspiel' : 'Auswärts'}</span>
    <span class="muted small">${h(wettbewerb)}${ausgang ? ` · ${ausgang}${m.rated ? ' (gewertet)' : ''}` : ''}${hz ? ` · ${hz}` : ''}</span>
  </div>
  ${halle ? `<p class="ort">${ico('pin')}<span class="ort-text">${h(halle)}</span></p>` : ''}
  ${fertig ? bildHtml({ pfad: '../bild/endstand', match: m.match_id, alt: `Endstand ${m.home_name} ${m.score_home}:${m.score_away} ${m.away_name}`, hoehe: 450, klasse: 'mt-14' }) : ''}
  <div class="row mt-14">
    ${bescheid}${teilen}
    ${routen.map(r => `<a class="btn" href="${h(r.href)}" target="_blank" rel="noopener noreferrer">${ico('route')} ${h(r.label)}</a>`).join('')}
    ${m.report_url ? `<a class="btn" href="${h(m.report_url)}" target="_blank" rel="noopener noreferrer">Spielberichtsbogen (PDF)</a>` : ''}
    <a class="btn" href="${h(m.url)}" target="_blank" rel="noopener noreferrer">Auf handball.net</a>
  </div>
</section>`, fertig ? '' : standHinweisHtml([team], now))}
${verlauf ? `<section class="card" id="verlauf">
  <h2>Spielverlauf</h2>
  <div class="verlauf">${verlauf}</div>${spielGeschichteHtml(m)}${torfolgeText(m)}
</section>` : ''}
${schuetzen.length > 0 ? `<section class="card" id="schuetzen">
  <h2>Torschützen</h2>
  <ul class="schuetzen">${schuetzen.map(g => `<li><span>${h(g.name)}</span><b>${g.goals} Tor${g.goals === 1 ? '' : 'e'}${g.sevenMeterGoals > 0 ? ` <span class="muted small">(${g.sevenMeterGoals}× 7m)</span>` : ''}</b></li>`).join('')}</ul>
</section>` : ''}`;
  const fuss = `<div>Daten von <a href="https://www.handball.net/team/${encodeURIComponent(team.team_id)}" target="_blank" rel="noopener noreferrer">handball.net</a>${opts.stand ? ` · Stand ${h(STAND.format(new Date(opts.stand)))} Uhr` : ''}. Spielzeiten in deutscher Ortszeit.</div>`;
  return unterseiteHtml({
    titel, beschreibung, url: `${opts.baseUrl}spiel/${encodeURIComponent(m.match_id)}`,
    ogBild: bild ? `${opts.baseUrl}${bild}` : null, live: liveAttribute([m], now),
    dateien: '../', kopf, inhalt, fuss,
  });
}

/** Die Reihenfolge „Herren, Damen, Jugend" für die Sortierung der Heimspiele; Weitere zuletzt. */
const GRUPPEN_RANG: Record<string, number> = { herren: 0, frauen: 1, jungen: 2, maedchen: 3, kinder: 4 };
const GRUPPEN_NAME: Record<string, string> = Object.fromEntries(HANDBALL_GROUPS.map(g => [g.id, g.label]));

/**
 * Die Startseite (`/`), „Wölfe live - Handball im Revier": der Überblick über alle
 * Mannschaften des Vereins. Oben die fünf Bereiche mit ihren Mannschaften zum
 * Aufklappen; dann, was läuft; dann die Heimspiele des Wochenendes (Fr–So) in
 * einer Tabelle, die sich per Chip nach Datum, Spielort oder Bereich sortieren
 * lässt — mit Halle, Adresse und Routenlink, damit man sieht, wo gespielt
 * wird; darunter jede Mannschaft mit Tabellenplatz, nächstem und letztem
 * Spiel. Liest nur, was die Übersicht schon hat.
 */
export function renderStartHtml(teams: HandballTeamView[], opts: { teams: SiteTeamLink[]; baseUrl: string; stand: string | null; now?: Date; pushEnabled?: boolean }): string {
  const now = opts.now ?? new Date();
  const erste = teams[0];
  const link = (t: HandballTeamView, anker = '') => `./${encodeURIComponent(t.team_id)}/${anker}`;
  const alle = teams.flatMap(t => t.matches.map(m => ({ t, m })));
  const live = alle.filter(x => x.m.is_live);

  const kommendes = naechstesWochenende(now);
  const we = spielWochenende(alle.map(x => x.m), now);
  const tage = [we.fr, we.sa, we.so];
  const heute = TAG_ISO.format(now);
  const laeuft = tage.includes(heute);
  const spaeter = we.fr !== kommendes.fr;
  const heimspiele = alle
    .filter(x => x.m.is_home && x.m.status !== 'cancelled' && x.m.status !== 'postponed'
      && tage.includes(TAG_ISO.format(new Date(x.m.starts_at))))
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));

  // Die ganze Zeile führt zum Live-Ticker der Partie: Der Link im Titel spannt sich per
  // Stil über die Zeile (`#live .plan a.titel::after`), „Tore melden“ liegt darüber.
  const liveHtml = live.length > 0 ? `<section class="card dark live" id="live">
  <h2>Läuft gerade <span class="badge live">Live</span></h2>
  <ul class="plan${live.length > 1 ? ' mehrere' : ''}">${live.map(({ t, m }) => {
    const stand = m.live && m.live.home !== null && m.live.away !== null ? `${m.live.home}:${m.live.away}` : standHeimGast(m) ?? '–:–';
    // Das letzte Ereignis der Partie — wer mehrere Spiele verfolgt, sieht ohne Klick, was zuletzt passiert ist.
    const ereignisse = m.live ? tickerEreignisse(m, m.live.items) : [];
    const letztes = ereignisse[ereignisse.length - 1];
    const letztesText = letztes ? ereignisKlartext(m, letztes, playerNames(t.team_id)) : '';
    return `<li>
      <span class="d">${h(ZEIT.format(new Date(m.starts_at)))} Uhr</span>
      <span class="g"><a class="titel" href="${h(link(t, '#naechstes'))}">${h(t.label)}</a><div class="ha">${m.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(m))}${m.venue_name ? ` · ${h(m.venue_name)}` : ''}</div>${letztesText ? `<div class="letztes-ereignis">${h(letztesText)}</div>` : ''}<button type="button" class="stumm" data-stumm="${h(t.team_id)}" aria-pressed="false" hidden><span data-an>${ico('bell')} Tore melden</span><span data-aus hidden>${ico('bellOff')} Tore stumm</span></button></span>
      <span class="e" data-key="${h(t.team_id)}" data-label="${h(t.label)}" data-heim="${m.is_home ? '1' : '0'}" data-stand="${/^\d+:\d+$/.test(stand) ? stand : ''}">${stand}</span>
    </li>`;
  }).join('')}</ul>
  <div class="row livesteuerung mt-3">${VIBRATION_KNOPF}<span class="muted small" data-stumm-hinweis hidden>Mit „Tore melden“ wählst du, bei welchen Spielen dieses Gerät Tore anzeigt und vibriert.</span></div>
</section>` : '';

  // Ohne laufendes Spiel steht hier, wann es wieder losgeht — sonst sieht man von der Live-Ansicht nichts.
  const naechsteAnwuerfe = alle
    .filter(x => x.m.status === 'scheduled' && Date.parse(x.m.starts_at) > now.getTime())
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
  const naechster = naechsteAnwuerfe[0];
  // Der rote Punkt und die Erklärung zur Live-Ansicht kommen erst am Tag vor dem Anwurf; in der Pause
  // stehen dort die Wege, die dann etwas bringen: Tabellen und Abo (UXA-3-212).
  const botLink = handballBotLink();
  const botName = getHandballBotUsername();
  const anwurfText = naechster
    ? `<b>Nächster Anwurf:</b> ${h(datum(new Date(naechster.m.starts_at), now))}, ${h(ZEIT.format(new Date(naechster.m.starts_at)))} Uhr, ${h(naechster.t.label)} ${naechster.m.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(naechster.m))}.` : '';
  const leerText = !naechster ? `<p>Gerade ist Pause: Für keine Mannschaft ist ein Spiel angesetzt. Sobald handball.net neue Termine hat, stehen sie hier.</p>
  <div class="row mt-14">
    <a class="btn" href="#stand">Zu den Tabellenplätzen</a>
    ${opts.pushEnabled ? `<a class="btn" href="./?benachrichtigungen=1">${ico('bell')} Bescheid bekommen</a>`
      : botLink ? `<a class="btn" href="${h(botLink)}" target="_blank" rel="noopener noreferrer">${ico('send')} Bescheid per Telegram</a>` : ''}
  </div>${opts.pushEnabled || botLink ? '' : '\n  <p class="muted small mt-3">Den Kalender zum Abonnieren gibt es auf der Seite jeder Mannschaft.</p>'}`
    : liveHinweisFaellig(naechster.m.starts_at, now)
      ? `<p class="livehinweis"><span class="punkt" aria-hidden="true"></span><span>${anwurfText} Sobald ein Spiel läuft, steht der Spielstand hier ganz oben. Die Seite aktualisiert sich dann alle ${LIVE_ABFRAGE_S} Sekunden${vibrationsText(' und meldet Tore mit Vibration')}.</span></p>`
      : `<p>${anwurfText}</p>`;
  const liveLeerHtml = live.length === 0 ? `<section class="card live-leer" id="live">
  <h2>Live <span class="badge">Gerade kein Spiel</span></h2>
  ${leerText}
</section>` : '';

  const beschreibung = heimspiele.length > 0
    ? `${heimspiele.length} Heimspiel${heimspiele.length === 1 ? '' : 'e'} am Wochenende ${tagMonat(we.fr)}–${tagMonat(we.so)} — Überblick über alle Mannschaften`
    : 'Überblick über alle Mannschaften: Heimspiele, Spielorte und Ergebnisse';
  const auswaertsspiele = alle
    .filter(x => !x.m.is_home && x.m.status !== 'cancelled' && x.m.status !== 'postponed'
      && tage.includes(TAG_ISO.format(new Date(x.m.starts_at))))
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));

  /** Eine Wochenend-Tabelle: Heim- oder Auswärtsspiele, sortierbar nach Datum, Spielort und Bereich. */
  const wochenendTabelle = (id: string, ueberschrift: string, zusatz: string, spiele: typeof heimspiele, leer: string) => {
    const zeilen = spiele.map(({ t, m }) => {
      const start = new Date(m.starts_at);
      const fertig = (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null;
      const name = m.venue_name?.trim() || '';
      const adresse = m.venue_address?.trim() || '';
      const routen = routenLinks(m);
      const rang = t.group ? GRUPPEN_RANG[t.group] : 9;
      const ergebnis = m.is_live ? ' <span class="badge live">Live</span>'
        : fertig ? ` <b class="erg ${m.won === true ? 'w' : m.won === false ? 'l' : ''}">${standHeimGast(m)}</b>` : '';
      return `<tr data-ts="${h(m.starts_at)}" data-ort="${h(name.toLowerCase())}" data-gr="${rang}">
      <td class="wann" data-label="Datum">${h(DATUM_KURZ.format(start))}<small>${h(ZEIT.format(start))} Uhr</small></td>
      <td class="team" data-label="Mannschaft"><a href="${h(link(t, '#naechstes'))}">${h(t.label)}</a>${t.group ? `<small>${h(GRUPPEN_NAME[t.group])}</small>` : ''}</td>
      <td class="geg" data-label="Gegner">${h(gegnerVon(m))}${ergebnis}<small>${h(m.competition_name)}</small></td>
      <td class="ort" data-label="Spielort">${name || adresse ? `<b>${ico('pin')} ${name ? h(name) : h(adresse)}</b>${name && adresse ? `<small>${h(adresse)}</small>` : ''}${routen.length > 0 ? `<a href="${h(routen[0].href)}" target="_blank" rel="noopener noreferrer">${ico('route')} Route</a>` : ''}` : '<span class="muted">Halle noch nicht bekannt</span>'}</td>
    </tr>`;
    });
    const sortierung = [['datum', 'Datum'], ['ort', 'Spielort'], ['gruppe', 'Herren · Damen · Jugend']] as const;
    const k = id === 'auswaertsspiele'
      ? klappe('auswaerts', spiele.length > 0 ? `${spiele.length} Auswärtsspiel${spiele.length === 1 ? '' : 'e'} von Freitag bis Sonntag` : 'Kein Auswärtsspiel von Freitag bis Sonntag')
      : { attr: '', zeile: '' };
    return `<section class="card" id="${id}"${k.attr}>
  <h2>${ueberschrift} <span class="muted small">${zusatz} · ${tagMonat(we.fr)}–${tagMonat(we.so)}</span>${id === 'heimspiele' ? teilenHtml({ url: opts.baseUrl, titel: SITE_TITEL, text: beschreibung, bild: './bild/wochenende.png' }).replace('class="btn teilen"', 'class="btn teilen klein"') : ''}</h2>
  ${k.zeile}
  ${spiele.length > 0 ? `<div class="sortieren" data-sortbar hidden role="group" aria-label="${ueberschrift} sortieren">
    <span class="muted small">Sortieren nach</span>
    ${sortierung.map(([k, t], i) => `<button type="button" data-sort="${k}" aria-pressed="${i === 0 ? 'true' : 'false'}">${t}</button>`).join('')}
  </div>
  <div class="tabelle-rahmen"><table class="heim" data-sorttable>
    <thead><tr><th scope="col">Datum</th><th scope="col">Mannschaft</th><th scope="col">Gegner</th><th scope="col">Spielort</th></tr></thead>
    <tbody>${zeilen.join('')}</tbody>
  </table></div>`
    : `<p class="muted">${leer}</p>`}
</section>`;
  };
  // Heute: alle Spiele des Tages, Heim und Auswärts — was gerade läuft steht schon im Live-Kasten.
  const heuteSpiele = alle
    .filter(x => !x.m.is_live && x.m.status !== 'cancelled' && x.m.status !== 'postponed' && TAG_ISO.format(new Date(x.m.starts_at)) === heute)
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
  const heuteHtml = heuteSpiele.length > 0 ? `<section class="card dark" id="heute">
  <h2>Heute <span class="muted small">${h(DATUM_KURZ.format(now))}</span></h2>
  <ul class="plan">${heuteSpiele.map(({ t, m }) => {
    const fertig = (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null;
    const stand = fertig ? `<span class="e ${m.won === true ? 'w' : m.won === false ? 'l' : ''}">${standHeimGast(m)}</span>` : `<span class="e">${m.is_home ? 'Heim' : 'Auswärts'}</span>`;
    const ort = m.venue_name?.trim() ? ` · ${h(m.venue_name.trim())}` : '';
    return `<li>
      <span class="d">${h(ZEIT.format(new Date(m.starts_at)))} Uhr</span>
      <span class="g"><a class="titel" href="${h(link(t, fertig ? `spiel/${encodeURIComponent(m.match_id)}` : '#naechstes'))}">${h(t.label)}</a><div class="ha">${m.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(m))}${ort}</div></span>
      ${stand}
    </li>`;
  }).join('')}</ul>
</section>` : '';

  // Ergebnisse aller Mannschaften: ab Freitag die des laufenden Wochenendes, sobald eins steht, sonst die des letzten.
  const lw = ergebnisWochenende(alle.map(x => x.m), now);
  const letzteTage = [lw.fr, lw.sa, lw.so];
  const letzte = alle
    .filter(x => (x.m.status === 'finished' || x.m.rated) && x.m.score_home !== null && x.m.score_away !== null
      && letzteTage.includes(TAG_ISO.format(new Date(x.m.starts_at))))
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
  const siege = letzte.filter(x => x.m.won === true).length;
  const niederlagen = letzte.filter(x => x.m.won === false).length;
  const remis = letzte.length - siege - niederlagen;
  const bilanz = [siege ? `${siege} Sieg${siege === 1 ? '' : 'e'}` : '', remis ? `${remis} Unentschieden` : '', niederlagen ? `${niederlagen} Niederlage${niederlagen === 1 ? '' : 'n'}` : ''].filter(Boolean).join(' · ');
  const kLetzte = klappe('ergebnisse', `${letzte.length} Spiel${letzte.length === 1 ? '' : 'e'}: ${bilanz}`);
  const letzteHtml = letzte.length > 0 ? `<section class="card" id="letztes-wochenende"${kLetzte.attr}>
  <h2>Ergebnisse <span class="muted small">${lw.fr === kommendes.fr ? 'dieses Wochenende' : lw.fr === verschiebeTag(kommendes.fr, -7) ? 'letztes Wochenende' : 'letzter Spieltag'} · ${tagMonat(letzteTage[0]!)}–${tagMonat(letzteTage[2]!)}</span></h2>
  ${kLetzte.zeile}
  <p class="muted small bilanz">${h(bilanz)}</p>
  <ul class="plan">${letzte.map(({ t, m }) => `<li>
      <span class="d">${h(DATUM_KURZ.format(new Date(m.starts_at)))}</span>
      <span class="g"><a class="titel" href="${h(link(t, `spiel/${encodeURIComponent(m.match_id)}`))}">${h(t.label)}</a><div class="ha">${m.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(m))}</div></span>
      <span class="e ${m.won === true ? 'w' : m.won === false ? 'l' : ''}">${standHeimGast(m)}</span>
    </li>`).join('')}</ul>
</section>` : '';

  // Die Wochenend-Tabellen kennen nur Freitag bis Sonntag: Ein Pokal- oder Nachholspiel am
  // Mittwoch stand bis zum Spieltag nirgends. Die Tafel zeigt die nächsten Anwürfe ohne Lücke.
  const vorher = naechsteAnwuerfe.filter(x => { const tag = TAG_ISO.format(new Date(x.m.starts_at)); return tag !== heute && tag < we.fr; }).length;
  const tafelHtml = !naechster && live.length === 0 ? '' : `<p class="tafellink"><a class="btn" href="./tafel/">${vorher > 0 ? `Unter der Woche: ${vorher} Spiel${vorher === 1 ? '' : 'e'} vor dem Wochenende` : 'Alle nächsten Anwürfe'} →</a></p>`;

  const wann = laeuft ? 'dieses Wochenende' : spaeter ? 'nächster Spieltag' : 'nächstes Wochenende';
  const weHtml = wochenendTabelle('heimspiele', 'Heimspiele', wann, heimspiele, `Von Freitag bis Sonntag (${tagMonat(we.fr)}–${tagMonat(we.so)}) ist kein Heimspiel angesetzt.`);
  const ausHtml = wochenendTabelle('auswaertsspiele', 'Auswärtsspiele', wann, auswaertsspiele, `Von Freitag bis Sonntag (${tagMonat(we.fr)}–${tagMonat(we.so)}) ist kein Auswärtsspiel angesetzt.`);

  // Der Stand: je Mannschaft Platz, Punkte und das letzte Ergebnis — eine Zeile, kein Spielplan; nach Bereich gruppiert wie die Kästen im Kopf.
  const standZeile = (t: HandballTeamView) => {
    const tabelle = t.standings.find(s => s.rows.some(r => r.teamId === t.team_id));
    const zeile = tabelle?.rows.find(r => r.teamId === t.team_id);
    const l = t.last_match;
    const zuletzt = l && l.score_home !== null && l.score_away !== null
      ? `<span class="erg ${l.won === true ? 'w' : l.won === false ? 'l' : ''}">${standHeimGast(l)}</span> ${l.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(l))}` : '<span class="muted">noch kein Spiel</span>';
    return `<tr>
      <td class="team" data-label="Mannschaft"><a href="${h(link(t))}">${h(t.label)}</a>${tabelle ? `<small>${h(tabelle.competition_name)}</small>` : ''}</td>
      <td data-label="Platz">${zeile ? `<b>${zeile.position}.</b><small>von ${tabelle!.rows.length}</small>` : '<span class="muted">–</span>'}</td>
      <td data-label="Punkte">${zeile ? `<b>${punkteText(zeile)}</b><small>${zeile.played} Sp.</small>` : '<span class="muted">–</span>'}</td>
      <td data-label="Zuletzt">${zuletzt}</td>
    </tr>`;
  };
  const kStand = klappe('stand', teams.length === 1 ? 'Platz, Punkte und letztes Ergebnis der Mannschaft' : `Platz, Punkte und letztes Ergebnis aller ${teams.length} Mannschaften`);
  const standHtml = `<section class="card" id="stand"${kStand.attr}>
  <h2>Tabellenplätze</h2>
  ${kStand.zeile}
  <div class="tabelle-rahmen"><table class="heim stand">
    <thead><tr><th scope="col">Mannschaft</th><th scope="col">Platz</th><th scope="col">Punkte</th><th scope="col">Zuletzt</th></tr></thead>
    ${[...HANDBALL_GROUPS.map(g => ({ label: g.label, teams: teams.filter(t => t.group === g.id) })), { label: 'Weitere', teams: teams.filter(t => t.group === null) }]
      .filter(g => g.teams.length > 0)
      .map(g => `<tbody><tr class="bereich"><th scope="rowgroup" colspan="4">${h(g.label)}</th></tr>${g.teams.map(standZeile).join('')}</tbody>`).join('')}
  </table></div>
</section>`;

  const titel = SITE_TITEL;
  const logo = logoPfad(erste.team_id, `./${encodeURIComponent(erste.team_id)}/`);
  const verpassen = verpassenHtml(opts.baseUrl, opts.pushEnabled === true, botLink && botName ? { link: botLink, handle: `@${botName}` } : null, true);
  const kopf = `<header class="hero start"><div class="wrap">
  <button type="button" class="theme" data-theme-toggle hidden aria-label="Farbschema: automatisch" title="Farbschema: automatisch">◐</button>
  ${verpassen.leiste}
  <a class="heim" href="./" aria-label="Zur Startseite">${logo ? `<img class="logo" src="${logo}" alt="">` : `<div class="initialen" aria-hidden="true">${h(initialenVon(erste.name))}</div>`}</a>
  <div class="verein"><a class="heim titel" href="./"><span class="kicker">${h(clubName())}</span></a></div>
  ${gruppenKaesten(teams.map(t => ({ id: t.team_id, label: t.label, group: t.group, url: link(t) })), null, '', true)}
  <div class="teaminfo">
    <h1>${h(titel)}</h1>
    <div class="sub">Heimspiele, Spielorte und Ergebnisse aller Mannschaften</div>
  </div>
</div></header>`;
  const fuss = `<div>Daten von <a href="https://www.handball.net" target="_blank" rel="noopener noreferrer">handball.net</a>${opts.stand ? ` · Stand ${h(STAND.format(new Date(opts.stand)))} Uhr` : ''}. Spielzeiten in deutscher Ortszeit.</div>`;
  // Geteilt zeigt die Startseite die Heimspiele, ohne welche das Logo (UXA-3-208). Der Freitag in der
  // Adresse gibt jedem Wochenende eine eigene: Messenger merken sich Vorschaubilder je Adresse.
  const ogBild = heimspiele.length > 0 ? `${opts.baseUrl}bild/wochenende-vorschau.png?ab=${we.fr}` : `${opts.baseUrl}${encodeURIComponent(erste.team_id)}/logo.png`;
  const liveAbschnitt = anAbschnittsanfang(liveHtml || liveLeerHtml, standHinweisHtml(teams, now));
  return unterseiteHtml({
    titel, beschreibung, url: opts.baseUrl, ogBild, ogLogo: heimspiele.length === 0,
    dateien: `./${encodeURIComponent(erste.team_id)}/`,
    kopf: kopf + sprungleisteHtml([
      ['live', liveHtml ? 'Läuft gerade' : 'Live', liveAbschnitt],
      ['heute', 'Heute', heuteHtml],
      ['heimspiele', 'Heimspiele', weHtml],
      ['auswaertsspiele', 'Auswärtsspiele', ausHtml],
      ['letztes-wochenende', 'Ergebnisse', letzteHtml],
      ['stand', 'Tabellenplätze', standHtml],
    ]), inhalt: `${liveAbschnitt}\n${tafelHtml}\n${heuteHtml}\n${weHtml}\n${ausHtml}\n${letzteHtml}\n${standHtml}`, fuss, breit: true, dialog: verpassen.dialog,
    app: { titel: 'Wölfe live', manifest: './manifest.webmanifest' }, live: liveAttribute(alle.map(x => x.m), now),
  });
}

// ---------------------------------------------------------------------------
// Abfahrtstafel: die nächsten Anwürfe aller Mannschaften, ohne Wochenend-Raster
// ---------------------------------------------------------------------------

/** So viele Zeilen zeigt die Tafel mindestens — die Spiele von heute stehen immer alle da. */
const TAFEL_ZEILEN = 12;
/** So lange gilt ein neu angesetztes Spiel als „Neuer Termin". */
const NEUER_TERMIN_MS = 14 * 24 * 60 * 60 * 1000;
/** Der Hallenmonitor lädt sich so oft neu (Sekunden) — ohne Skript, damit er auch auf einem alten Fernseher läuft. */
const MONITOR_REFRESH_S = 60;

type TafelZeile = { t: HandballTeamView; m: HandballTeamView['matches'][number] };

/**
 * Was auf der Tafel steht: alles, was gerade läuft, alle Spiele von heute
 * (auch die beendeten, mit Ergebnis) und danach die nächsten Anwürfe, bis
 * die Tafel voll ist — auch verlegte und abgesetzte, damit man es sieht,
 * bevor man losfährt. Chronologisch, ohne Blick auf den Wochentag.
 */
export function tafelZeilen(teams: readonly HandballTeamView[], now: Date, zeilen = TAFEL_ZEILEN): TafelZeile[] {
  const heute = TAG_ISO.format(now);
  const alle: TafelZeile[] = teams.flatMap(t => t.matches.map(m => ({ t, m })));
  const jetzt = alle.filter(x => x.m.is_live || TAG_ISO.format(new Date(x.m.starts_at)) === heute);
  const kommend = alle
    .filter(x => !jetzt.includes(x) && Date.parse(x.m.starts_at) > now.getTime() && x.m.status !== 'finished')
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
  return [...jetzt, ...kommend.slice(0, Math.max(0, zeilen - jetzt.length))].sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
}

/**
 * Die Abfahrtstafel (`/tafel/`): die nächsten Anwürfe aller Mannschaften wie
 * auf einer Anzeigetafel am Bahnhof — Zeit, Mannschaft, Gegner, Halle und der
 * Zustand (läuft, beendet, verlegt, neuer Termin). Am Telefon ist jedes Spiel eine
 * kompakte Zeile; Anschrift und Wettbewerb stehen dann nur auf der Spielseite (UXA-3-210).
 * Mit `monitor` ist sie der Hallenmonitor: große Schrift, nur die Tafel, lädt sich jede Minute neu.
 */
export function renderTafelHtml(teams: readonly HandballTeamView[], opts: { baseUrl: string; stand: string | null; now?: Date; monitor?: boolean }): string {
  const now = opts.now ?? new Date();
  const erste = teams[0];
  const spiele = tafelZeilen(teams, now);
  // Neu angesetzt: eine erkannte Verlegung der letzten zwei Wochen.
  const verlegt = new Set<string>();
  for (const t of teams) {
    for (const c of changesFor(t.team_id)) {
      if (c.kind === 'rescheduled' && now.getTime() - Date.parse(c.detected_at) < NEUER_TERMIN_MS) verlegt.add(`${t.team_id}:${c.match_id}`);
    }
  }
  const beendet = (m: TafelZeile['m']) => (m.status === 'finished' || m.rated) && m.score_home !== null && m.score_away !== null;
  const status = ({ t, m }: TafelZeile): string => {
    if (m.is_live) {
      const stand = m.live && m.live.home !== null && m.live.away !== null ? `${m.live.home}:${m.live.away}` : '';
      return `<span class="badge live">Läuft</span>${stand ? ` <b>${stand}</b>` : ''}`;
    }
    if (beendet(m)) return `<b class="erg ${m.won === true ? 'w' : m.won === false ? 'l' : ''}">${standHeimGast(m)}</b><small>Beendet${m.rated ? ' (gewertet)' : ''}</small>`;
    if (m.status === 'postponed') return '<span class="badge">Verlegt</span><small>Neuer Termin offen</small>';
    if (m.status === 'cancelled') return '<span class="badge">Abgesetzt</span>';
    const wann = h(inTagen(new Date(m.starts_at), now));
    if (verlegt.has(`${t.team_id}:${m.match_id}`)) return `<span class="badge">Neuer Termin</span><small>${wann}</small>`;
    return `<span class="muted">${wann}</span>`;
  };
  let tag = '';
  const zeilen = spiele.map(x => {
    const { t, m } = x;
    const start = new Date(m.starts_at);
    const iso = TAG_ISO.format(start);
    const kopf = iso !== tag ? `<tr class="tag"><th scope="rowgroup" colspan="5">${iso === TAG_ISO.format(now) ? 'Heute · ' : ''}${h(DATUM_KURZ.format(start))}</th></tr>` : '';
    tag = iso;
    const name = m.venue_name?.trim() || '';
    const adresse = m.venue_address?.trim() || '';
    const routen = routenLinks(m);
    const ziel = `../${encodeURIComponent(t.team_id)}/${beendet(m) ? `spiel/${encodeURIComponent(m.match_id)}` : '#naechstes'}`;
    return `${kopf}<tr>
      <td class="wann" data-label="Anwurf">${h(ZEIT.format(start))}<small>Uhr</small></td>
      <td class="team" data-label="Mannschaft"><a href="${h(ziel)}">${h(t.label)}</a></td>
      <td class="geg" data-label="Gegner">${m.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(m))}<small>${h(m.competition_name)}</small></td>
      <td class="ort" data-label="Spielort">${name || adresse ? `<b>${ico('pin')} ${name ? h(name) : h(adresse)}</b>${name && adresse ? `<small>${h(adresse)}</small>` : ''}${routen.length > 0 ? `<a href="${h(routen[0].href)}" target="_blank" rel="noopener noreferrer">${ico('route')} Route</a>` : ''}` : '<span class="muted">Halle noch nicht bekannt</span>'}</td>
      <td class="status" data-label="Stand">${status(x)}</td>
    </tr>`;
  });
  const titel = 'Nächste Anwürfe';
  const beschreibung = spiele.length > 0
    ? `Die nächsten ${spiele.length} Spiele aller Mannschaften, auch unter der Woche`
    : 'Zurzeit ist kein Spiel angesetzt';
  const logo = logoPfad(erste.team_id, `../${encodeURIComponent(erste.team_id)}/`);
  // Im Hallenmonitor bedient niemand etwas: dort ohne Farbschalter und Mannschaftswahl.
  const kopf = `<header class="hero start"><div class="wrap">${opts.monitor ? '' : `
  <button type="button" class="theme" data-theme-toggle hidden aria-label="Farbschema: automatisch" title="Farbschema: automatisch">◐</button>`}
  <a class="heim" href="../" aria-label="Zur Startseite">${logo ? `<img class="logo" src="${logo}" alt="">` : `<div class="initialen" aria-hidden="true">${h(initialenVon(erste.name))}</div>`}</a>
  <div class="verein"><a class="heim titel" href="../"><span class="kicker">${h(clubName())}</span></a></div>${opts.monitor ? '' : `
  ${gruppenKaesten(teams.map(t => ({ id: t.team_id, label: t.label, group: t.group, url: `../${encodeURIComponent(t.team_id)}/` })), null, '', true, '../')}`}
  <div class="teaminfo">
    <h1>${h(titel)}</h1>
    <div class="sub">${h(beschreibung)}</div>
  </div>
</div></header>`;
  const inhalt = `<p class="nur-seite"><a class="zurueck" href="../">← Zur Startseite</a></p>
<section class="card" id="tafel">
  ${opts.monitor ? '' : standHinweisHtml(teams, now)}
  ${spiele.length > 0 ? `<div class="tabelle-rahmen"><table class="heim tafel">
    <thead><tr><th scope="col">Anwurf</th><th scope="col">Mannschaft</th><th scope="col">Gegner</th><th scope="col">Spielort</th><th scope="col">Stand</th></tr></thead>
    <tbody>${zeilen.join('')}</tbody>
  </table></div>` : '<p class="muted">Zurzeit ist kein Spiel angesetzt.</p>'}
  <p class="row nur-seite mt-14"><a class="btn" href="./?monitor=1">Als Hallenmonitor anzeigen</a></p>
</section>`;
  const fuss = `<div>Daten von <a href="https://www.handball.net" target="_blank" rel="noopener noreferrer">handball.net</a>${opts.stand ? ` · Stand ${h(STAND.format(new Date(opts.stand)))} Uhr` : ''}. Spielzeiten in deutscher Ortszeit.</div>`;
  return unterseiteHtml({
    titel: `${titel} · ${clubName()}`, beschreibung, url: `${opts.baseUrl}tafel/`, ogBild: `${opts.baseUrl}${encodeURIComponent(erste.team_id)}/logo.png`, ogLogo: true,
    dateien: `../${encodeURIComponent(erste.team_id)}/`, kopf, inhalt, fuss, breit: true,
    refresh: opts.monitor ? MONITOR_REFRESH_S : undefined,
    live: opts.monitor ? undefined : liveAttribute(spiele.map(x => x.m), now),
  });
}
