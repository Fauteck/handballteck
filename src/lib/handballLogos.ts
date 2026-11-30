/**
 * Die Vereinslogos: holen (über `safeFetch`, nur von den Hosts der Quelle), verkleinern,
 * speichern und ausliefern. Ein Logo, das nicht zu holen war, bleibt eine Weile gesperrt,
 * damit nicht jeder Takt erneut fragt.
 *
 * Aus `handballTeam.ts` gelöst; der Abruf dort ruft `logosNachholen` in jedem Takt.
 */
import { eq, gt, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { db } from '../db';
import { handball_team_match, handball_team_logo } from '../db/schema';
import { safeFetchImage } from './safeFetch';
import { teamIds as configTeamIds, clubTeamIds, clubLogoTeams } from '../config';
import { HANDBALL_LOGO_HOSTS } from './handballNetClient';
import { serviceLog } from './serviceLogger';

/** Das Vereinslogo wird nach dieser Frist erneut geholt — ein Verein wechselt sein Logo selten. */
const LOGO_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Logos je Tageslauf — der erste Lauf holt die eigene Mannschaft und die Gegner in Häppchen. */
const LOGOS_JE_LAUF = 10;

/**
 * Das Vereinslogo nach bestem Bemühen: einmal geholt, dreißig Tage behalten,
 * bei neuer URL erneut. Nur von den Logo-Hosts der Quelle, über `safeFetch`
 * — die URL kommt aus einer fremden Antwort und wäre sonst ein SSRF-Weg.
 */
function logoFehlt(teamId: string, url: string): boolean {
  const vorhanden = db.select().from(handball_team_logo).where(eq(handball_team_logo.team_id, teamId)).get();
  return !vorhanden || vorhanden.source_url !== url || Date.now() - Date.parse(vorhanden.fetched_at) >= LOGO_TTL_MS;
}

/**
 * PRF-1-001: Die Quelle liefert Logos bis 2 MB; gespeichert wurden sie
 * unverändert, und jede Seite trug bis zu 13 davon als Data-URI. Größer als
 * LOGO_MAX_PX wird kein Logo gezeichnet (die Bilder setzen es höchstens so
 * groß, die Seite holt eigene 240-px-Fassungen über `/logo/`). Was sharp
 * nicht lesen kann, bleibt, wie es kam.
 */
const LOGO_MAX_PX = 512;

/** Logos über dieser Größe verkleinert der Takt nachträglich, je Lauf ein paar. */
const LOGO_ALT_BYTES = 96 * 1024;

const LOGOS_VERKLEINERN_JE_LAUF = 20;

export async function logoVerkleinern(buffer: Buffer, mimeType: string): Promise<{ buffer: Buffer; mimeType: string }> {
  try {
    const meta = await sharp(buffer).metadata();
    if ((meta.width ?? 0) <= LOGO_MAX_PX && (meta.height ?? 0) <= LOGO_MAX_PX) return { buffer, mimeType };
    const klein = await sharp(buffer).resize(LOGO_MAX_PX, LOGO_MAX_PX, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    return klein.length < buffer.length ? { buffer: klein, mimeType: 'image/png' } : { buffer, mimeType };
  } catch {
    return { buffer, mimeType };
  }
}

/** Den Altbestand nachziehen: Logos, die vor der Verkleinerung gespeichert wurden. */
export async function alteLogosVerkleinern(): Promise<void> {
  const gross = db.select({ id: handball_team_logo.team_id, mime: handball_team_logo.mime_type, image: handball_team_logo.image })
    .from(handball_team_logo).where(gt(sql`length(${handball_team_logo.image})`, LOGO_ALT_BYTES)).limit(LOGOS_VERKLEINERN_JE_LAUF).all();
  for (const r of gross) {
    const klein = await logoVerkleinern(Buffer.from(r.image), r.mime);
    if (klein.buffer.length < r.image.length) {
      db.update(handball_team_logo).set({ image: klein.buffer, mime_type: klein.mimeType }).where(eq(handball_team_logo.team_id, r.id)).run();
    }
  }
}

/**
 * Die Fassung eines Logos für Verweise (`?v=`): ändert sich, wenn ein neues
 * Logo gespeichert oder das alte verkleinert wird. Null ohne Logo.
 */
export function logoVersion(teamId: string): string | null {
  const quelle = logoQuelle(teamId);
  if (!quelle) return null;
  const row = db.select({ at: handball_team_logo.fetched_at, laenge: sql<number>`length(${handball_team_logo.image})` })
    .from(handball_team_logo).where(eq(handball_team_logo.team_id, quelle)).get();
  // Die Quelle gehört zur Fassung: Wer das Vereinslogo ein- oder ausschaltet, bekommt eine neue Adresse.
  return row ? `${Date.parse(row.at).toString(36)}${Number(row.laenge).toString(36)}${quelle === teamId ? '' : `v${quelle}`}` : null;
}

/**
 * Das Vereinslogo: das Logo der ersten eigenen Mannschaft (Reihenfolge der
 * Einstellungen), die selbst nicht auf das Vereinslogo umgestellt ist und von
 * handball.net eins hat. Null, wenn keine eins hat.
 */
export function vereinsLogoTeam(): string | null {
  const umgestellt = clubLogoTeams();
  const kandidaten = [...configTeamIds(), ...clubTeamIds()].filter(id => !umgestellt.has(id));
  if (kandidaten.length === 0) return null;
  const mitLogo = new Set(db.select({ id: handball_team_logo.team_id }).from(handball_team_logo).all().map(r => r.id));
  return kandidaten.find(id => mitLogo.has(id)) ?? null;
}

/**
 * Wessen gespeichertes Logo für diese Team-ID gilt: das eigene — oder, wenn
 * die Mannschaft auf der Einstellungsseite auf das Vereinslogo umgestellt
 * ist, das des Vereins. Ohne Vereinslogo bleibt es beim eigenen (oder den
 * Initialen).
 */
function logoQuelle(teamId: string): string {
  if (!clubLogoTeams().has(teamId)) return teamId;
  return vereinsLogoTeam() ?? teamId;
}

/**
 * Bildadressen, die zuletzt scheiterten (404, falscher Typ, Leitung), mit dem
 * Zeitpunkt. Ohne diese Sperre fragte jeder Takt (im Live-Betrieb alle 20
 * Sekunden) dieselben fehlenden Logos erneut, schrieb je eine Warnung und
 * verbrauchte die zehn Plätze je Lauf. Nach einem Tag wird wieder gefragt;
 * je Adresse, weil mehrere Mannschaften eines Vereins dieselbe tragen. Ein
 * Neustart leert die Sperre — dann gibt es einen Versuch mehr.
 */
const LOGO_SPERRE_MS = 24 * 60 * 60 * 1000;

export const logoGescheitert = new Map<string, number>();

async function logoHolen(teamId: string, url: string | null): Promise<number> {
  if (!url || !logoFehlt(teamId, url)) return 0;
  const gescheitert = logoGescheitert.get(url);
  if (gescheitert !== undefined && Date.now() - gescheitert < LOGO_SPERRE_MS) return 0;
  try {
    const bild = await safeFetchImage(url, {
      allowHost: u => HANDBALL_LOGO_HOSTS.includes(u.hostname),
      maxBytes: 2 * 1024 * 1024,
    });
    const now = new Date().toISOString();
    const klein = await logoVerkleinern(bild.buffer, bild.mimeType);
    db.insert(handball_team_logo)
      .values({ team_id: teamId, source_url: url, mime_type: klein.mimeType, image: klein.buffer, fetched_at: now })
      .onConflictDoUpdate({ target: handball_team_logo.team_id, set: { source_url: url, mime_type: klein.mimeType, image: klein.buffer, fetched_at: now } })
      .run();
    logoGescheitert.delete(url);
  } catch (err) {
    logoGescheitert.set(url, Date.now());
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, `[handball] Logo für Team ${teamId} nicht abrufbar (nächster Versuch in 24 Stunden)`);
  }
  return 1;
}

/**
 * Die Logos aller Mannschaften im gespeicherten Spielplan — die eigene und
 * jeder Gegner, damit die Endstand-Karte beide zeigt. Läuft in jedem Takt
 * und kostet nichts, solange alles da ist; je Lauf höchstens zehn, damit der
 * erste Tag nach dem Umbau keine Salve wird. Aus der Datenbank statt aus
 * der frischen Antwort, damit es nicht am Tageslauf hängt (der am 27.09.2026
 * vor dem Deploy schon gelaufen war — und `/spieler` bis zum nächsten Tag
 * „noch keine Aufstellung" sagte).
 */
export async function logosNachholen(teamId: string): Promise<number> {
  const urls = new Map<string, string>();
  for (const r of db.select().from(handball_team_match).where(eq(handball_team_match.team_id, teamId)).all()) {
    if (r.home_id && r.home_logo_url && !urls.has(r.home_id)) urls.set(r.home_id, r.home_logo_url);
    if (r.away_id && r.away_logo_url && !urls.has(r.away_id)) urls.set(r.away_id, r.away_logo_url);
  }
  let fetched = 0;
  for (const [id, url] of urls) {
    if (fetched >= LOGOS_JE_LAUF) break;
    fetched += await logoHolen(id, url);
  }
  return fetched;
}

/** Das gespeicherte Logo als Data-URI für die SVG-Bilder — null, wenn keins da ist. */
export function logoDataUri(teamId: string): string | null {
  const row = db.select().from(handball_team_logo).where(eq(handball_team_logo.team_id, logoQuelle(teamId))).get();
  if (!row) return null;
  return `data:${row.mime_type};base64,${Buffer.from(row.image).toString('base64')}`;
}
