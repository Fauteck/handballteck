/**
 * Die Dateien neben den Seiten: die Bilder (Spiel, Endstand, Tabelle, Wochenende) aus
 * dem Bild-Zwischenspeicher, das Logo als App-Symbol, die Schriften und der Stil samt
 * seinem Hash.
 *
 * Aus `handballSite.ts` gelöst.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { clubName, palette as configPalette } from '../config';
import { logoDataUri, logoVersion } from './handballLogos';
import { matchPlayers } from './handballStatistik';
import { type HandballTeamView } from './handballSicht';
import { vervollstaendigePalette, renderWeekendSvg, type FullPalette } from './handballTableImage';
import { bildMitKurzweg, bildStand, zwischengespeichert, standVon, type Format } from './bildCache';
import { bildMarke, bildTabelle, bildKader, bildSpiel, bildVerlauf, bildTorjaeger, bildSaison, endstandBild } from './handballBotImages';
import { siteCss, inhaltsHash } from './handballSiteAssets';
import { h, naechstesWochenende, spielWochenende, tagMonat, TAG_ISO, BILD_BREITEN, type BildBreite } from './handballSiteBasis';
import { ZEIT, gegnerVon } from './handballBotTexts';

/** Die Bilder der Seite — mit und ohne Spielernamen. */
export const SITE_IMAGES = ['spiel', 'endstand', 'tabelle', 'verlauf', 'torjaeger', 'kader', 'saison'] as const;

export type SiteImageArt = typeof SITE_IMAGES[number];

export function istBildArt(art: string): art is SiteImageArt {
  return (SITE_IMAGES as readonly string[]).includes(art);
}

// Die Bilder liegen im gemeinsamen Zwischenspeicher (`bildCache.ts`), gedeckelt nach Bytes.
const LOGO_FRIST_MS = 6 * 60 * 60 * 1000;

async function bildSvg(team: HandballTeamView, art: SiteImageArt, matchId: string | null): Promise<string | null> {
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
    default: return null;
  }
}

/**
 * Ein Bild der Seite als PNG — aus dem Zwischenspeicher, solange der Stand
 * dieser Mannschaft derselbe ist (`standVon`); sonst gerendert und abgelegt.
 * `null` heißt: dafür gibt es nichts zu zeichnen.
 */
export async function siteImagePng(team: HandballTeamView, art: SiteImageArt, matchId: string | null): Promise<Buffer | null> {
  return siteImage(team, art, matchId, 'png', 1600);
}

/** Dasselbe Bild als WebP in einer der angebotenen Breiten — was die Seite selbst anzeigt (PRF-3-103). */
export async function siteImageWebp(team: HandballTeamView, art: SiteImageArt, matchId: string | null, breite: BildBreite): Promise<Buffer | null> {
  return siteImage(team, art, matchId, 'webp', breite);
}

/** Die Breite aus `?b=`; ohne Angabe die größte, bei jeder anderen Zahl null — sonst ließe sich je Breite ein Rendering auslösen. */
export function bildBreite(b: unknown): BildBreite | null {
  if (b === undefined) return 1600;
  return BILD_BREITEN.find(x => String(x) === b) ?? null;
}

const kurzweg = (team: HandballTeamView, art: SiteImageArt, matchId: string | null) => `seite:${team.team_id}:${art}:${matchId ?? ''}:${standVon(team)}`;

function siteImage(team: HandballTeamView, art: SiteImageArt, matchId: string | null, format: Format, breite: BildBreite): Promise<Buffer | null> {
  return bildMitKurzweg(kurzweg(team, art, matchId), () => bildSvg(team, art, matchId), format, breite / 800);
}

/** Ob dieses Bild erst gerechnet werden müsste — PNG immer in 1600 px. */
export async function siteImageFehlt(team: HandballTeamView, art: SiteImageArt, matchId: string | null, format: 'png' | 'webp', breite: BildBreite): Promise<boolean> {
  return await bildStand(kurzweg(team, art, matchId), () => bildSvg(team, art, matchId), format, (format === 'png' ? 1600 : breite) / 800) === 'neu';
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

/**
 * UXA-3-208: Dasselbe Wochenende im festen Format der Link-Vorschau (1600×900) — das `og:image` der
 * Startseite. `null` ohne Heimspiel, dann steht dort das Logo.
 */
export async function wochenendeVorschauPng(teams: readonly HandballTeamView[], now = new Date()): Promise<Buffer | null> {
  const erste = teams[0];
  if (!erste) return null;
  const we = spielWochenende(teams.flatMap(t => t.matches), now);
  const dieses = we.fr === naechstesWochenende(now).fr;
  if (heimspieleAm(teams, [we.fr, we.sa, we.so]).length === 0) return null;
  return bildMitKurzweg(`seite:*:wochenende-vorschau:${we.fr}:${dieses}:${standVon(teams)}`, () => wochenendeSvg(teams, erste, we, dieses, now, 450));
}

function heimspieleAm(teams: readonly HandballTeamView[], tage: readonly string[]) {
  return teams.flatMap(t => t.matches
    .filter(m => m.is_home && m.status !== 'cancelled' && m.status !== 'postponed' && tage.includes(TAG_ISO.format(new Date(m.starts_at))))
    .map(m => ({ t, m })));
}

function wochenendeSvg(teams: readonly HandballTeamView[], erste: HandballTeamView, we: ReturnType<typeof spielWochenende>, dieses: boolean, now: Date, height?: number): string {
  const tage: Array<[string, string]> = [['Freitag', we.fr], ['Samstag', we.sa], ['Sonntag', we.so]];
  const days = tage.map(([name, iso]) => ({
    label: `${name}, ${tagMonat(iso)}`,
    games: heimspieleAm(teams, [iso])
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
    height,
    brand: bildMarke(now),
    palette: configPalette(),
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
    // sharp kennt je Kette nur ein resize: auf 448 einpassen, extend macht daraus 512.
    png = await sharp(roh).resize(448, 448, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .extend({ top: 32, bottom: 32, left: 32, right: 32, background: { r: 0, g: 0, b: 0, alpha: 0 } })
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

let cssCache: { schluessel: string; text: string; hash: string } | null = null;

/** Der Stil der Seite samt Hash — nur neu gebaut, wenn sich die Vereinsfarben ändern. */
export function siteCssText(): { text: string; hash: string } {
  const palette = vervollstaendigePalette(configPalette());
  const schluessel = JSON.stringify(palette);
  if (!cssCache || cssCache.schluessel !== schluessel) {
    const text = siteCss(palette);
    cssCache = { schluessel, text, hash: inhaltsHash(text) };
  }
  return cssCache;
}
