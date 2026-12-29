/**
 * Was Programme statt Menschen lesen: das Manifest der App (je Mannschaft und für die
 * Startseite), der RSS-Feed und der Kalender.
 *
 * Aus `handballSite.ts` gelöst.
 */
import { clubName, palette as configPalette } from '../config';
import { vereinsName } from './handballNamen';
import { changesFor } from './handballTeam';
import { type HandballTeamView } from './handballSicht';
import { vervollstaendigePalette } from './handballTableImage';
import { icsKalender, paarungMitStand, ausgangWort, ZEIT, gegnerVon } from './handballBotTexts';
import { SITE_TITEL, h, DATUM_LANG, gespielt } from './handballSiteBasis';

export function renderManifest(team: HandballTeamView): Record<string, unknown> {
  const palette = vervollstaendigePalette(configPalette());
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
  const palette = vervollstaendigePalette(configPalette());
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
  const items: Array<{ guid: string; title: string; desc: string; at: Date | null; link: string }> = [];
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
      // Erst ab einer Woche vorher datiert: Ein an „jetzt“ gebundenes Datum änderte den ETag bei jedem Abruf.
      at: start.getTime() - 7 * 24 * 60 * 60 * 1000 <= now.getTime() ? new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000) : null,
      link: n.url,
    });
  }
  // Ohne Datum (nächstes Spiel noch fern) steht der Eintrag oben.
  items.sort((a, b) => (b.at?.getTime() ?? Number.MAX_SAFE_INTEGER) - (a.at?.getTime() ?? Number.MAX_SAFE_INTEGER));
  const rss = items.slice(0, 40).map(i => `    <item>
      <guid isPermaLink="false">${xml(i.guid)}</guid>
      <title>${xml(i.title)}</title>
      <link>${xml(i.link)}</link>
      <description>${xml(i.desc)}</description>${i.at ? `\n      <pubDate>${i.at.toUTCString()}</pubDate>` : ''}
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
