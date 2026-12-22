/**
 * Die Microsite — die öffentliche Mannschaftsseite im Vereins-CD samt allem,
 * was sie zum Leben braucht: Skript, Service Worker, Manifest, Logo,
 * Schriften, Bilder, Kalender, Feed und die Web-Push-Anmeldung. Alles unter
 * `/<Team-ID>/…`, alles **ohne Anmeldung** — es ist die Seite für alle, auch
 * für Leute ohne Telegram.
 *
 * Was den offenen Zugang vertretbar macht:
 * - Die Seite antwortet nur mit `SITE_ENABLED`; sonst 404 für alles, ohne zu
 *   unterscheiden, ob es die Mannschaft gibt.
 * - Die Daten sind die, die handball.net jedem zeigt; Spielernamen aus dem
 *   Kader stehen dort ebenso (Freigabe des Vereins vom 2026-10-23).
 * - Die Bilder kommen aus einem Cache, die Routen sind gedrosselt — sonst
 *   wäre der Bild-Generator eine offene Rechenlast.
 * - Die Push-Anmeldung speichert, was der Versand braucht: den Endpoint des
 *   Browsers mit seinen zwei Schlüsseln, Mannschaft, Vorlauf und Themen, dazu
 *   Fehlerzähler und Zeitpunkte. Keinen Namen, keine IP-Adresse, keine
 *   Browserkennung. Wer den Endpoint kennt, kann ihn auch wieder austragen.
 *
 * Alle Verweise in der Seite sind relativ, deshalb liegt sie unter einer
 * Adresse mit Schrägstrich am Ende; die Route ohne leitet dorthin um. Die
 * Wurzel `/` ist die Startseite mit allen Mannschaften und den Heimspielen
 * des nächsten Wochenendes; die Schaltflächen im Kopf führen zu den
 * Mannschaften (`../<Team-ID>/`).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { siteConfig, siteRootUrl, istLiveFenster, LIVE_ABFRAGE_S } from '../lib/handballSiteBasis';
import { siteTeam, renderSiteHtml, fotoFreigegeben, type SiteTeamLink } from '../lib/handballSite';
import { renderStartManifest, renderFeedXml, renderSiteIcs, renderManifest } from '../lib/handballSiteFeeds';
import { siteImagePng, siteImageWebp, siteImageFehlt, bildBreite, wochenendePng, wochenendeVorschauPng, siteLogoPng, siteFontPath, istBildArt, siteCssText } from '../lib/handballSiteDateien';
import { SITE_SW_JS, SITE_APP_JS, SITE_THEME_JS, inhaltsHash } from '../lib/handballSiteAssets';
import { renderSpielHtml, renderStartHtml, renderTafelHtml } from '../lib/handballSitePages';
import { fotoJpeg } from '../lib/clubdesk';
import { timingSafeEqual } from 'node:crypto';
import {
  sitePushConfig, saveSiteSubscription, deleteSiteSubscription, siteSubscriptionExists, countSiteSubscribers, sendSiteWelcome, istLead, istMode, bereinigeThemen, CLUB, type SiteSubscriber,
} from '../lib/handballSitePush';
import { readPalette, readTeamIds } from '../lib/handballTeam';
import { logoDataUri, logoVersion } from '../lib/handballLogos';
import { offeneBilder, zwischengespeichert } from '../lib/bildCache';
import sharp from 'sharp';
import { handballOverview, seitenUebersicht } from '../lib/handballSicht';
import { vervollstaendigePalette } from '../lib/handballTableImage';
import { serviceLog } from '../lib/serviceLogger';
import { sendeNichtGefunden } from '../lib/fehlerSeite';
import { isPushServiceUrl } from '../lib/ssrf';
import { sitePushMax, sitePreviewToken } from '../config';

const APP_JS_HASH = inhaltsHash(SITE_APP_JS);
const THEME_JS_HASH = inhaltsHash(SITE_THEME_JS);

/**
 * Der Vorschau-Schlüssel aus `?vorab=` — zurückgegeben nur, wenn er zu
 * `SITE_PREVIEW_TOKEN` passt (Vergleich in konstanter Zeit). Sonst null, und
 * die Seite ist die öffentliche.
 */
function vorschauAus(query: unknown): string | null {
  const soll = sitePreviewToken();
  const ist = (query as { vorab?: unknown } | undefined)?.vorab;
  if (!soll || typeof ist !== 'string' || ist.length !== soll.length) return null;
  return timingSafeEqual(Buffer.from(ist), Buffer.from(soll)) ? ist : null;
}

/**
 * SEC-3-004: Die Schlüssel einer echten Anmeldung — p256dh ist ein
 * unkomprimierter P-256-Punkt (65 Bytes, beginnt mit 0x04), auth 16 Bytes,
 * beide base64url. Beliebige Zeichenketten legten Zeilen an, an die nie ein
 * Push ging und die das Kontingent (`SITE_PUSH_MAX`) füllten.
 */
function base64urlBytes(text: string): Buffer | null {
  return /^[A-Za-z0-9_-]+={0,2}$/.test(text) ? Buffer.from(text, 'base64url') : null;
}
const p256dhSchema = z.string().max(128).refine(t => { const b = base64urlBytes(t); return b !== null && b.length === 65 && b[0] === 0x04; }, 'kein P-256-Schlüssel');
const authSchema = z.string().max(64).refine(t => base64urlBytes(t)?.length === 16, 'kein Auth-Geheimnis');

const subscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(1000).refine(isPushServiceUrl, 'kein bekannter Push-Dienst'),
    keys: z.object({ p256dh: p256dhSchema, auth: authSchema }),
  }),
  lead: z.string().optional(),
  mode: z.string().optional(),
  topics: z.array(z.string().max(20)).max(12).optional(),
});

const unsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) });

const TEAM_ID = /^\d{1,12}$/;

export async function siteRoutes(fastify: FastifyInstance) {
  /** Die freigegebene Mannschaft — oder null, und dann für alles 404. */
  function freigegeben(teamId: string) {
    if (!TEAM_ID.test(teamId)) return null;
    const cfg = siteConfig(teamId);
    if (!cfg.enabled) return null;
    const t = siteTeam(teamId);
    return t ? { ...t, cfg } : null;
  }

  /**
   * Für Dateien, die nichts von der Mannschaft enthalten (Skript, Stil,
   * Schriften, Service Worker): dieselbe Freigabe, ohne die Übersicht zu
   * bauen (PRF-1-002).
   */
  function freigabeOhneSicht(teamId: string): boolean {
    return TEAM_ID.test(teamId) && siteConfig(teamId).enabled && readTeamIds().includes(teamId);
  }

  /** Ob der Browser diesen Stand schon hat. Ein Proxy, der komprimiert, macht daraus ein schwaches `W/"…"`; mehrere Werte kommen durch Komma getrennt. */
  function schonDa(request: { headers: Record<string, unknown> }, etag: string): boolean {
    const roh = request.headers['if-none-match'];
    return (typeof roh === 'string' ? roh : '').split(',').map(t => t.trim().replace(/^W\//, '')).includes(etag);
  }

  /**
   * PRF-1-002: Das HTML der Seiten je Übersicht. Die Übersicht ist
   * zwischengespeichert und wird neu, sobald die Datenbank geschrieben wird,
   * die Konfiguration sich ändert oder ihre Frist abläuft — dann ist auch das
   * HTML neu, und das alte fällt mit ihr weg. Mit dem ETag antwortet ein
   * Live-Poll ohne neuen Stand mit 304.
   */
  const seitenCache = new WeakMap<object, Map<string, { html: string; etag: string }>>();
  function seite(sicht: object, schluessel: string, bauen: () => string): { html: string; etag: string } {
    let jeSicht = seitenCache.get(sicht);
    if (!jeSicht) { jeSicht = new Map(); seitenCache.set(sicht, jeSicht); }
    let eintrag = jeSicht.get(schluessel);
    if (!eintrag) {
      const html = bauen();
      eintrag = { html, etag: `"${inhaltsHash(html)}"` };
      jeSicht.set(schluessel, eintrag);
    }
    return eintrag;
  }

  /**
   * Feed und Kalender: Feed-Leser und Kalender-Apps fragen im festen Takt nach, meist
   * ohne dass sich etwas geändert hat — mit ETag bekommen sie dann ein 304 statt der
   * ganzen Datei. Zeilen, die nur den Zeitpunkt des Abrufs tragen (`lastBuildDate`,
   * `DTSTAMP`), zählen nicht zum Stand.
   */
  function mitEtag(request: { headers: Record<string, unknown> }, reply: FastifyReply, text: string) {
    const etag = `"${inhaltsHash(text.replace(/^\s*(<lastBuildDate>.*<\/lastBuildDate>|DTSTAMP:.*)\r?$/gm, ''))}"`;
    reply.header('ETag', etag);
    if (schonDa(request, etag)) return reply.code(304).send();
    return reply.send(text);
  }

  /** Ein berechnetes Bild: nach fünf Minuten nachfragen, ohne Änderung ein 304 statt der Bytes (PRF-3-103). */
  function sendeBild(request: { headers: Record<string, unknown> }, reply: FastifyReply, bild: Buffer | null, typ: 'image/png' | 'image/webp') {
    if (!bild) return reply.code(404).header('Cache-Control', 'no-store').send({ error: 'no_image', message: 'Dafür gibt es gerade kein Bild.' });
    const etag = `"${inhaltsHash(bild)}"`;
    reply.header('Content-Type', typ).header('Cache-Control', 'public, max-age=300').header('ETag', etag);
    if (schonDa(request, etag)) return reply.code(304).send();
    return reply.send(bild);
  }

  function nichtDa(reply: FastifyReply) {
    return sendeNichtGefunden(reply.request, reply);
  }

  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

  /**
   * PRF-3-004, PRF-3-106: Die Seiten selbst. In einer Halle stehen viele Zuschauer
   * hinter derselben Adresse (WLAN, NAT); 150 offene Seiten sollen den Live-Modus
   * mitmachen können. Seit dem Zwischenspeicher kostet eine Antwort rund 1 ms oder
   * ist ein 304.
   */
  const SEITEN_LIMIT = 150 * (60 / LIVE_ABFRAGE_S);

  /**
   * PRF-3-104: Dateien, die ein Browser einmal lädt und behält (Stil, Skript, Schriften,
   * Logos, App-Symbol). Gezählt wird je Route; am meisten holt ein neuer Besucher bei den
   * Schriften (fünf). Damit bekommen 100 neue Besucher je Minute aus einem WLAN alles.
   */
  const DATEI_LIMIT = 600;

  /**
   * PRF-3-105: Fertige Bilder kosten fast nichts, ein neues einen Kern rund eine
   * Zehntelsekunde. Deshalb zählen je Adresse beide: Abrufe großzügig, neue Bilder
   * knapp. Und insgesamt warten höchstens BILDER_OFFEN auf ihre Berechnung.
   */
  const BILD_LIMIT = 300;
  const NEUE_BILDER_LIMIT = 40;
  const BILDER_OFFEN = 20;
  const neueBilder = fastify.hasDecorator('createRateLimit') ? fastify.createRateLimit({ max: NEUE_BILDER_LIMIT, timeWindow: '1 minute' }) : null;

  /** Sekunden bis zum nächsten Versuch, wenn gerade kein neues Bild gerechnet werden soll; sonst null. */
  async function bildWartezeit(request: FastifyRequest): Promise<{ code: 429 | 503; sekunden: number } | null> {
    if (offeneBilder() >= BILDER_OFFEN) return { code: 503, sekunden: 5 };
    const stand = await neueBilder?.(request);
    return stand && !stand.isAllowed && stand.isExceeded ? { code: 429, sekunden: Math.max(1, stand.ttlInSeconds) } : null;
  }

  /**
   * Stil und Skript: Der Hash im Namen (`?v=…`) macht sie ein Jahr lang
   * zwischenspeicherbar; ohne oder mit altem Hash gilt eine kurze Frist, und
   * ein ETag erspart die Übertragung, wenn sich nichts geändert hat.
   */
  function festeDatei(request: { query: unknown; headers: Record<string, unknown> }, reply: FastifyReply, text: string, hash: string, contentType: string) {
    const etag = `"${hash}"`;
    const fest = (request.query as { v?: string } | undefined)?.v === hash;
    reply.header('Content-Type', contentType).header('ETag', etag)
      .header('Cache-Control', fest ? 'public, max-age=31536000, immutable' : 'public, max-age=300, must-revalidate');
    if (schonDa(request, etag)) return reply.code(304).send();
    return reply.send(text);
  }

  /** Alle Mannschaften für die Mannschaftswahl im Kopf — relative Ziele, damit die Seite unter jeder Wurzel läuft. */
  function mannschaftswahl(): SiteTeamLink[] {
    const sicht = handballOverview();
    return sicht.configured ? sicht.teams.map(t => ({ id: t.team_id, label: t.label, group: t.group, url: `../${encodeURIComponent(t.team_id)}/` })) : [];
  }

  /**
   * Die Wurzel ist die Startseite: Überblick über alle Mannschaften und die
   * Heimspiele des nächsten Wochenendes samt Halle. Dateien und Mannschaften
   * liegen unter `./<Team-ID>/`, deshalb gilt auch hier die Adresse mit
   * Schrägstrich (die Wurzel hat ihn immer).
   */
  fastify.get('/', limit(SEITEN_LIMIT), async (request, reply) => {
    const sicht = seitenUebersicht();
    const erste = sicht.configured ? sicht.teams[0] : undefined;
    if (!sicht.configured || !erste || !siteConfig(erste.team_id).enabled) return nichtDa(reply);
    const baseUrl = `${siteRootUrl()}/`;
    const pushEnabled = sitePushConfig().enabled;
    const s = seite(sicht, `start|${baseUrl}|${pushEnabled}`, () => renderStartHtml(sicht.teams, { teams: mannschaftswahl(), baseUrl, stand: sicht.updated_at, pushEnabled }));
    const live = sicht.teams.some(t => istLiveFenster(t.next_match));
    reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', live ? 'public, max-age=15' : 'public, max-age=60')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .header('ETag', s.etag);
    if (schonDa(request, s.etag)) return reply.code(304).send();
    return reply.send(s.html);
  });

  /**
   * Die Abfahrtstafel: die nächsten Anwürfe aller Mannschaften, auch unter der
   * Woche. `?monitor=1` ist der Hallenmonitor — er lädt sich jede Minute
   * selbst neu, deshalb dasselbe Limit wie die Seiten im Live-Modus.
   */
  fastify.get('/tafel', limit(120), async (_request, reply) => {
    if (!vereinDa()) return nichtDa(reply);
    return reply.redirect('tafel/', 301);
  });
  fastify.get<{ Querystring: { monitor?: string } }>('/tafel/', limit(SEITEN_LIMIT), async (request, reply) => {
    const sicht = seitenUebersicht();
    if (!sicht.configured || !vereinDa()) return nichtDa(reply);
    const monitor = request.query.monitor === '1';
    const baseUrl = `${siteRootUrl()}/`;
    const s = seite(sicht, `tafel|${baseUrl}|${monitor}`, () => renderTafelHtml(sicht.teams, { baseUrl, stand: sicht.updated_at, monitor }));
    reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'public, max-age=30')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .header('ETag', s.etag);
    if (schonDa(request, s.etag)) return reply.code(304).send();
    return reply.send(s.html);
  });

  // Das Wochenende als Bild zum Weiterschicken — ein Cache-Eintrag je Wochenende, wie die Bilder der Mannschaften.
  fastify.get('/bild/wochenende.png', limit(BILD_LIMIT), async (request, reply) => {
    const sicht = seitenUebersicht();
    const erste = sicht.configured ? sicht.teams[0] : undefined;
    if (!sicht.configured || !erste || !siteConfig(erste.team_id).enabled) return nichtDa(reply);
    return sendeBild(request, reply, await wochenendePng(sicht.teams), 'image/png');
  });

  // Dasselbe Wochenende in 1600×900 für die Vorschau eines geteilten Links (`og:image` der Startseite).
  fastify.get('/bild/wochenende-vorschau.png', limit(BILD_LIMIT), async (request, reply) => {
    const sicht = seitenUebersicht();
    const erste = sicht.configured ? sicht.teams[0] : undefined;
    if (!sicht.configured || !erste || !siteConfig(erste.team_id).enabled) return nichtDa(reply);
    return sendeBild(request, reply, await wochenendeVorschauPng(sicht.teams), 'image/png');
  });

  // Manifest und Service Worker der Startseite — die Wurzel ist der Scope, die Mannschaften liegen darin.
  fastify.get('/manifest.webmanifest', limit(DATEI_LIMIT), async (_request, reply) => {
    const sicht = handballOverview();
    const erste = sicht.configured ? sicht.teams[0] : undefined;
    if (!erste || !siteConfig(erste.team_id).enabled) return nichtDa(reply);
    return reply.header('Content-Type', 'application/manifest+json; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(JSON.stringify(renderStartManifest(erste)));
  });

  fastify.get('/sw.js', limit(DATEI_LIMIT), async (_request, reply) => {
    const sicht = handballOverview();
    const erste = sicht.configured ? sicht.teams[0] : undefined;
    if (!erste || !siteConfig(erste.team_id).enabled) return nichtDa(reply);
    return reply.header('Content-Type', 'application/javascript; charset=utf-8').header('Cache-Control', 'no-cache').send(SITE_SW_JS);
  });

  // Ohne Schrägstrich: umleiten, damit `./bild/…` und der Service-Worker-Scope stimmen.
  fastify.get<{ Params: { teamId: string } }>('/:teamId', limit(120), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    return reply.redirect(`${encodeURIComponent(request.params.teamId)}/`, 301);
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/', limit(SEITEN_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    const vorschau = vorschauAus(request.query);
    const pushEnabled = sitePushConfig().enabled;
    const bauen = () => renderSiteHtml(t.team, {
      baseUrl: t.cfg.baseUrl, pushEnabled, stand: t.stand, teams: mannschaftswahl(), vorschau,
    });
    // Läuft ein Spiel, darf die Seite nur kurz im Zwischenspeicher liegen — sonst zeigt der Live-Modus Altes.
    const live = istLiveFenster(t.team.next_match);
    reply
      .header('Content-Type', 'text/html; charset=utf-8')
      // Die Vorschau darf in keinem Zwischenspeicher landen, auch nicht in dem eines Proxys — und nicht in unserem.
      .header('Cache-Control', vorschau ? 'private, no-store' : live ? 'public, max-age=15' : 'public, max-age=60')
      .header('X-Robots-Tag', 'noindex, nofollow');
    if (vorschau) return reply.send(bauen());
    const s = seite(seitenUebersicht(), `team|${t.team.team_id}|${t.cfg.baseUrl}|${pushEnabled}`, bauen);
    reply.header('ETag', s.etag);
    if (schonDa(request, s.etag)) return reply.code(304).send();
    return reply.send(s.html);
  });

  /** Die Seite zu einem einzelnen Spiel: Spielstand, Verlauf, Torschützen, Halle; währenddessen live wie die Mannschaftsseite. */
  fastify.get<{ Params: { teamId: string; matchId: string } }>('/:teamId/spiel/:matchId', limit(SEITEN_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    const spiel = t?.team.matches.find(m => m.match_id === request.params.matchId);
    if (!t || !spiel) return nichtDa(reply);
    const pushEnabled = sitePushConfig().enabled;
    const s = seite(seitenUebersicht(), `spiel|${t.team.team_id}|${spiel.match_id}|${t.cfg.baseUrl}|${pushEnabled}`, () => renderSpielHtml(t.team, spiel.match_id, {
      baseUrl: t.cfg.baseUrl, pushEnabled, stand: t.stand, teams: mannschaftswahl(),
    }) ?? '');
    reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', istLiveFenster(spiel) ? 'public, max-age=15' : 'public, max-age=60')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .header('ETag', s.etag);
    if (schonDa(request, s.etag)) return reply.code(304).send();
    return reply.send(s.html);
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/app.js', limit(DATEI_LIMIT), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    return festeDatei(request, reply, SITE_APP_JS, APP_JS_HASH, 'application/javascript; charset=utf-8');
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/theme.js', limit(DATEI_LIMIT), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    return festeDatei(request, reply, SITE_THEME_JS, THEME_JS_HASH, 'application/javascript; charset=utf-8');
  });

  /**
   * Fotos der Vereinsseite — nur, was die Seite auch zeigt (`fotoFreigegeben`):
   * mit gültigem Vorschau-Schlüssel die Vorschau-Regeln, sonst die Freigabe je
   * Mannschaft von der Einstellungsseite. Sonst 404 wie für Unbekanntes.
   */
  fastify.get<{ Params: { teamId: string; wer: string } }>('/:teamId/foto/:wer', limit(BILD_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    const wer = /^(gruppe|\d{1,12})\.jpg$/.exec(request.params.wer)?.[1];
    if (!wer) return nichtDa(reply);
    const vorschau = vorschauAus(request.query) !== null;
    if (!fotoFreigegeben(t.team, wer, vorschau)) return nichtDa(reply);
    const jpeg = fotoJpeg(t.team.team_id, wer);
    if (!jpeg) return nichtDa(reply);
    return reply.header('Content-Type', 'image/jpeg').header('Cache-Control', vorschau ? 'private, max-age=3600' : 'public, max-age=3600').header('X-Robots-Tag', 'noindex').send(jpeg);
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/site.css', limit(DATEI_LIMIT), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    const css = siteCssText();
    return festeDatei(request, reply, css.text, css.hash, 'text/css; charset=utf-8');
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/sw.js', limit(DATEI_LIMIT), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    return reply.header('Content-Type', 'application/javascript; charset=utf-8').header('Cache-Control', 'no-cache').send(SITE_SW_JS);
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/manifest.webmanifest', limit(DATEI_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    return reply.header('Content-Type', 'application/manifest+json; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(JSON.stringify(renderManifest(t.team)));
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/logo.png', limit(DATEI_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    const png = await siteLogoPng(t.team, vervollstaendigePalette(readPalette()));
    return reply.header('Content-Type', 'image/png').header('Cache-Control', 'public, max-age=86400').send(png);
  });

  /**
   * PRF-1-001: Die Logos, auf die die Seiten verweisen — das eigene und die der
   * Gegner aus der Tabelle, auf 240 px verkleinert (größer zeigt die Seite
   * keins, auch nicht doppelt aufgelöst). Mit passendem `?v=` dauerhaft
   * zwischenspeicherbar. Nur unter einer freigegebenen Mannschaft, und nur,
   * was der Abruf von handball.net gespeichert hat.
   */
  fastify.get<{ Params: { teamId: string; datei: string }; Querystring: { v?: string } }>('/:teamId/logo/:datei', limit(DATEI_LIMIT), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    const id = /^(\d{1,12})\.png$/.exec(request.params.datei)?.[1];
    const version = id ? logoVersion(id) : null;
    if (!id || !version) return nichtDa(reply);
    const png = await zwischengespeichert(`logo:seite:${id}:${version}`, async () => {
      const uri = logoDataUri(id);
      if (!uri) return null;
      const roh = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
      return sharp(roh).resize(240, 240, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    }, 6 * 60 * 60 * 1000);
    if (!png) return nichtDa(reply);
    const fest = request.query.v === version;
    return reply.header('Content-Type', 'image/png')
      .header('Cache-Control', fest ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')
      .header('X-Robots-Tag', 'noindex').send(png);
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/logo-192.png', limit(DATEI_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    const png = await siteLogoPng(t.team, vervollstaendigePalette(readPalette()), 192);
    return reply.header('Content-Type', 'image/png').header('Cache-Control', 'public, max-age=86400').send(png);
  });

  fastify.get<{ Params: { teamId: string; datei: string } }>('/:teamId/fonts/:datei', limit(DATEI_LIMIT), async (request, reply) => {
    if (!freigabeOhneSicht(request.params.teamId)) return nichtDa(reply);
    const schrift = siteFontPath(request.params.datei);
    if (!schrift) return nichtDa(reply);
    return reply.header('Content-Type', schrift.typ).header('Cache-Control', 'public, max-age=31536000, immutable').send(fs.createReadStream(schrift.pfad));
  });

  /**
   * Die berechneten Bilder: `spiel` und `endstand` (beide mit `?match=…`), `tabelle`, `verlauf`,
   * `torjaeger`, `kader`, `saison`. Als `.webp?b=800|1200|1600` zum Ansehen auf der Seite, als `.png`
   * zum Teilen und für Vorschaubilder.
   */
  fastify.get<{ Params: { teamId: string; datei: string }; Querystring: { match?: string; b?: string } }>('/:teamId/bild/:datei', limit(BILD_LIMIT), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    const [, art = '', endung] = /^([a-z]+)\.(png|webp)$/.exec(request.params.datei) ?? [];
    const breite = bildBreite(request.query.b);
    if (!istBildArt(art) || !breite) return nichtDa(reply);
    const match = typeof request.query.match === 'string' && /^[\w-]{1,64}$/.test(request.query.match) ? request.query.match : null;
    const spiel = art === 'endstand' || art === 'spiel' ? match : null;
    if (await siteImageFehlt(t.team, art, spiel, endung === 'webp' ? 'webp' : 'png', breite)) {
      const warten = await bildWartezeit(request);
      if (warten) {
        return reply.code(warten.code).header('Retry-After', String(warten.sekunden)).header('Cache-Control', 'no-store')
          .send({ error: 'busy', message: 'Gerade werden zu viele Bilder berechnet — bitte gleich noch einmal versuchen.' });
      }
    }
    return endung === 'webp'
      ? sendeBild(request, reply, await siteImageWebp(t.team, art, spiel, breite), 'image/webp')
      : sendeBild(request, reply, await siteImagePng(t.team, art, spiel), 'image/png');
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/feed.xml', limit(60), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    reply.header('Content-Type', 'application/rss+xml; charset=utf-8').header('Cache-Control', 'public, max-age=300');
    return mitEtag(request, reply, renderFeedXml(t.team, t.cfg.baseUrl));
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/kalender.ics', limit(60), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    reply.header('Content-Type', 'text/calendar; charset=utf-8').header('Cache-Control', 'public, max-age=900');
    return mitEtag(request, reply, renderSiteIcs(t.team));
  });

  // --- Web-Push ---

  /**
   * Anmelden — für eine Mannschaft oder, mit `club`, für den ganzen Verein
   * (nur Heimspiele, plus Wochenvorschau). Subscription samt Vorlauf und
   * Themen eintragen (oder erneuern — der Endpoint ist der Schlüssel, ein
   * Gerät hat also eine Anmeldung) und eine Bestätigung schicken, die die
   * gewählten Themen nennt, damit man sieht, was ankommt.
   */
  async function anmelden(request: { body: unknown; headers: Record<string, unknown> }, reply: FastifyReply, scope: string, team: ReturnType<typeof freigegeben> | null) {
    if (!sitePushConfig().enabled) return reply.code(503).send({ error: 'push_disabled', message: 'Benachrichtigungen sind auf diesem Server nicht eingerichtet.' });
    const parsed = subscribeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_body', message: 'Die Anmeldung ist unvollständig.' });
    const { subscription, lead, mode, topics } = parsed.data;
    // Eine neue Anmeldung nur, solange Platz ist; wer schon drin ist, darf seine Wahl ändern.
    const neu = !siteSubscriptionExists(subscription.endpoint);
    if (neu && countSiteSubscribers() >= sitePushMax()) {
      return reply.code(503).header('Retry-After', '3600').send({ error: 'push_full', message: 'Es sind gerade keine weiteren Benachrichtigungen möglich.' });
    }
    const abo: SiteSubscriber = saveSiteSubscription(scope, {
      endpoint: subscription.endpoint, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth,
      lead: istLead(lead) ? lead : '1h', mode: istMode(mode) ? mode : 'all',
      topics: bereinigeThemen(topics, scope === CLUB),
    });
    // SEC-3-004: Eine neue Anmeldung zählt erst, wenn der Push-Dienst die Bestätigung annimmt — sonst
    // war es keine (Schein-Endpoint, unbekannte Domain) und die Zeile geht wieder. Eine bestehende
    // Anmeldung, die nur ihre Wahl ändert, bleibt auch ohne Bestätigung.
    let zugestellt = false;
    try {
      zugestellt = await sendSiteWelcome(abo, team?.team ?? null);
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[site] Bestätigung nicht zustellbar');
    }
    if (neu && !zugestellt) {
      deleteSiteSubscription(subscription.endpoint);
      return reply.code(400).header('Cache-Control', 'no-store').send({ error: 'push_failed', message: 'Der Browser hat die Bestätigung nicht angenommen — bitte noch einmal versuchen.' });
    }
    return reply.header('Cache-Control', 'no-store').send({ ok: true, lead: abo.lead, mode: abo.mode, topics: abo.topics });
  }

  /**
   * UXA-2-106: Ob der Server die Anmeldung dieses Geräts noch kennt. Der Browser behält seine
   * Subscription auch, wenn die Zeile hier fehlt, und zeigte dann „eingeschaltet“. Der Endpoint
   * steht im Rumpf statt in der Adresse, damit er in keinem Zugriffsprotokoll landet; wer ihn
   * nicht kennt, erfährt nichts.
   */
  function anmeldungBekannt(request: { body: unknown }, reply: FastifyReply) {
    const parsed = unsubscribeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_body', message: 'Kein Endpoint angegeben.' });
    return reply.header('Cache-Control', 'no-store').send({ known: siteSubscriptionExists(parsed.data.endpoint) });
  }

  function abmelden(request: { body: unknown }, reply: FastifyReply) {
    const parsed = unsubscribeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_body', message: 'Kein Endpoint angegeben.' });
    const removed = deleteSiteSubscription(parsed.data.endpoint);
    return reply.header('Cache-Control', 'no-store').send({ ok: true, removed });
  }

  /** Die Vereinsanmeldung gibt es, solange die Startseite da ist. */
  function vereinDa(): boolean {
    const sicht = handballOverview();
    const erste = sicht.configured ? sicht.teams[0] : undefined;
    return !!erste && siteConfig(erste.team_id).enabled;
  }

  fastify.get('/push', limit(60), async (_request, reply) => {
    if (!vereinDa()) return nichtDa(reply);
    return reply.header('Cache-Control', 'no-store').send(sitePushConfig());
  });
  fastify.post('/push', limit(20), async (request, reply) => {
    if (!vereinDa()) return nichtDa(reply);
    return anmelden(request, reply, CLUB, null);
  });
  fastify.post('/push/status', limit(60), async (request, reply) => {
    if (!vereinDa()) return nichtDa(reply);
    return anmeldungBekannt(request, reply);
  });
  fastify.delete('/push', limit(20), async (request, reply) => {
    if (!vereinDa()) return nichtDa(reply);
    return abmelden(request, reply);
  });

  fastify.get<{ Params: { teamId: string } }>('/:teamId/push', limit(60), async (request, reply) => {
    if (!freigegeben(request.params.teamId)) return nichtDa(reply);
    return reply.header('Cache-Control', 'no-store').send(sitePushConfig());
  });
  fastify.post<{ Params: { teamId: string } }>('/:teamId/push', limit(20), async (request, reply) => {
    const t = freigegeben(request.params.teamId);
    if (!t) return nichtDa(reply);
    return anmelden(request, reply, t.team.team_id, t);
  });
  fastify.post<{ Params: { teamId: string } }>('/:teamId/push/status', limit(60), async (request, reply) => {
    if (!freigegeben(request.params.teamId)) return nichtDa(reply);
    return anmeldungBekannt(request, reply);
  });
  fastify.delete<{ Params: { teamId: string } }>('/:teamId/push', limit(20), async (request, reply) => {
    if (!freigegeben(request.params.teamId)) return nichtDa(reply);
    return abmelden(request, reply);
  });
}
