/**
 * Die öffentliche Microsite im echten Browser (Chromium über playwright-core).
 *
 * Geprüft wird, was sich nur gerendert messen lässt: kein seitliches Scrollen bei
 * 320 und 390 px, jedes Tap-Ziel außerhalb von Fließtext mindestens 44 px hoch,
 * keine Skriptfehler. Mit `SHOTS=vorher` oder `SHOTS=nachher` legt der Lauf
 * zusätzlich ganzseitige Bilder nach `shots/<SHOTS>/` (gitignored), je Seite
 * in 390×844 und 1440×900, hell und dunkel.
 *
 * Läuft mit `npm run test:e2e`; der Browser kommt aus
 * `npx playwright-core install chromium`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { chromium, type Browser, type Page } from 'playwright-core';

process.env.PUBLIC_URL = 'http://127.0.0.1';
process.env.TEAM_IDS = '96254=B-Jugend';
process.env.SITE_ENABLED = 'true';
process.env.CLUB_NAME = 'HSG Wölfe Voreifel';
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.SITE_URL;

const TEAM = '96254';
const SHOTS = process.env.SHOTS;
const SEITEN = [
  ['start', '/'],
  ['team', `/${TEAM}/`],
  ['spiel', `/${TEAM}/spiel/m1`],
  ['kommend', `/${TEAM}/spiel/m3`],
  ['tafel', '/tafel/'],
] as const;

/** Tap-Ziele unter 44 px, ohne Links im Fließtext (display:inline). */
async function zuKleineZiele(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raus: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('a[href], button, [role=button], summary'))) {
      const st = getComputedStyle(el);
      if (st.display === 'inline' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el.closest('.skip')) continue;
      if (r.height < 43.5) {
        const name = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
        raus.push(`${el.tagName.toLowerCase()}.${el.className || '-'} „${name}“ ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    }
    return [...new Set(raus)];
  });
}

describe('Microsite im Browser', () => {
  let fastify: FastifyInstance;
  let browser: Browser;
  let basis: string;

  beforeAll(async () => {
    const { db } = await import('../db/index');
    const schema = await import('../db/schema');
    const { runMigrations } = await import('../db/migrate');
    const { siteRoutes } = await import('../routes/site');
    runMigrations();
    const now = new Date().toISOString();
    const tag = 24 * 3600 * 1000;
    const spiel = (id: string, startsAt: string, status: string, home: number | null, away: number | null, heim = true) => ({
      id: `${TEAM}:${id}`, team_id: TEAM, match_id: id, season_id: 2627, starts_at: startsAt, status, status_name: status, round: 3, phase_id: 12800,
      competition_name: 'Kreisoberliga mB', championship_name: 'B-Jugend',
      home_id: heim ? TEAM : '96300', home_name: heim ? 'HSG Wölfe Voreifel' : 'HV Erftstadt', away_id: heim ? '96300' : TEAM, away_name: heim ? 'HV Erftstadt' : 'HSG Wölfe Voreifel',
      score_home: home, score_away: away, venue_name: 'Sporthalle Heimerzheim', venue_address: 'Schulstraße 1, 53913 Swisttal',
      notified_upcoming: true, notified_result: true, updated_at: now,
    });
    db.insert(schema.handball_team_match).values([
      spiel('m1', new Date(Date.now() - 7 * tag).toISOString(), 'finished', 30, 22),
      spiel('m2', new Date(Date.now() - 3 * tag).toISOString(), 'finished', 25, 20, false),
      spiel('m3', new Date(Date.now() + 4 * tag).toISOString(), 'scheduled', null, null),
      spiel('m4', new Date(Date.now() + 11 * tag).toISOString(), 'scheduled', null, null, false),
    ] as never).run();
    db.insert(schema.handball_standings).values({
      phase_id: 12800, season_id: 2627, competition_name: 'Kreisoberliga mB', fetched_at: now,
      payload: JSON.stringify([
        { round: 2, position: 1, teamId: TEAM, teamName: 'HSG Wölfe Voreifel', played: 2, won: 1, drawn: 0, lost: 1, goalsFor: 55, goalsAgainst: 47, goalsDiff: 8, points: 2 },
        { round: 2, position: 2, teamId: '96300', teamName: 'HV Erftstadt', played: 2, won: 1, drawn: 0, lost: 1, goalsFor: 47, goalsAgainst: 55, goalsDiff: -8, points: 2 },
      ]),
    }).run();
    // Die CSP des echten Servers, ohne das Hochstufen auf https (der Test läuft über http):
    // Was sie sperrt — ein style-Attribut, ein Stilblock ohne Hash, ein Inline-Skript —, meldet
    // Chromium in der Konsole.
    const { buildServer } = await import('../server');
    const { sendeNichtGefunden } = await import('../lib/fehlerSeite');
    const echt = await buildServer({ logger: false });
    const csp = String((await echt.inject({ method: 'GET', url: '/' })).headers['content-security-policy'])
      .split(';').filter(d => !d.trim().startsWith('upgrade-insecure-requests')).join(';');
    await echt.close();
    fastify = Fastify();
    fastify.addHook('onSend', async (_request, reply) => { reply.header('Content-Security-Policy', csp); });
    fastify.setNotFoundHandler((request, reply) => sendeNichtGefunden(request, reply));
    await fastify.register(siteRoutes);
    basis = await fastify.listen({ port: 0, host: '127.0.0.1' });
    browser = await chromium.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await fastify?.close();
  });

  it('verstößt auf keiner Seite gegen die CSP — auch nicht mit Stilen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const verstoesse: string[] = [];
    const oeffne = async (pfad: string): Promise<Page> => {
      const page = await ctx.newPage();
      page.on('console', m => { if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) verstoesse.push(`${page.url()}: ${m.text().slice(0, 200)}`); });
      const res = await page.goto(`${basis}${pfad}`, { waitUntil: 'networkidle' });
      expect(String(res?.headers()['content-security-policy']), pfad).toMatch(/style-src 'self' 'sha256-[^']+'(;|$)/);
      return page;
    };
    const [fehler] = await Promise.all([oeffne('/gibt/es/nicht'), ...SEITEN.map(([, pfad]) => oeffne(pfad))]);
    // Die Fehlerseite ist gestaltet angekommen: Ihr Stilblock gilt (Hash), der Knopf ist groß genug.
    expect(await fehler!.textContent('h1')).toBe('Diese Seite gibt es nicht');
    expect(await fehler!.evaluate(() => document.querySelector('a')!.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(verstoesse).toEqual([]);
    await ctx.close();
  }, 60_000);

  it.runIf(SHOTS)('legt die Bilder ab, wenn SHOTS gesetzt ist', async () => {
    const ziel = join(process.cwd(), 'shots', SHOTS!);
    mkdirSync(ziel, { recursive: true });
    for (const [breite, hoehe] of [[390, 844], [1440, 900]]) {
      for (const schema of ['light', 'dark'] as const) {
        const ctx = await browser.newContext({ viewport: { width: breite, height: hoehe }, colorScheme: schema, reducedMotion: 'reduce', locale: 'de-DE', timezoneId: 'Europe/Berlin' });
        const page = await ctx.newPage();
        for (const [name, pfad] of SEITEN) {
          await page.goto(basis + pfad, { waitUntil: 'networkidle' });
          await page.screenshot({ path: join(ziel, `${name}-${breite}-${schema}.png`), fullPage: true });
        }
        await ctx.close();
      }
    }
  }, 120_000);

  it('zeigt auf der Tafel am Telefon jedes Spiel in höchstens 170 px und die Bereichskästen (UXA-3-210)', async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    const hoehen = () => page.evaluate(() => Array.from(document.querySelectorAll('table.tafel tbody tr:not(.tag)')).map(r => r.getBoundingClientRect().height));
    await page.goto(`${basis}/tafel/`, { waitUntil: 'networkidle' });
    expect((await hoehen()).length).toBeGreaterThan(0);
    expect(Math.max(...await hoehen())).toBeLessThanOrEqual(170);
    await page.click('.kasten[data-bereich] summary');
    await page.click(`.kasten .liste a[href="../${TEAM}/"]`);
    expect(new URL(page.url()).pathname).toBe(`/${TEAM}/`);
    // Der Hallenmonitor behält Kopf und Zeilen.
    await page.goto(`${basis}/tafel/?monitor=1`, { waitUntil: 'networkidle' });
    expect(await page.locator('.kaesten, .hero .theme').count()).toBe(0);
    expect(await page.isVisible('table.tafel td.geg small')).toBe(true);
    await page.close();
  });

  it('zeigt Symbol und Halle eines kommenden Spiels bei jeder Breite in derselben Zeile (UXA-3-211)', async () => {
    await Promise.all([320, 375, 768, 1440].map(async width => {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await page.goto(`${basis}/${TEAM}/spiel/m3`, { waitUntil: 'networkidle' });
      const [symbol, text] = await page.evaluate(() => {
        const bereich = document.createRange();
        bereich.selectNodeContents(document.querySelector('#spiel .ort-text')!);
        const zeile = bereich.getClientRects()[0]!, svg = document.querySelector('#spiel .ort svg')!.getBoundingClientRect();
        return [(svg.top + svg.bottom) / 2, [zeile.top, zeile.bottom]] as const;
      });
      expect(symbol, `${width} px`).toBeGreaterThan(text[0]!);
      expect(symbol, `${width} px`).toBeLessThan(text[1]!);
      await page.close();
    }));
  });

  for (const breite of [320, 390]) {
    it(`passt bei ${breite} px ohne seitliches Scrollen, mit 44-px-Zielen und ohne Skriptfehler`, async () => {
      const ctx = await browser.newContext({ viewport: { width: breite, height: 800 }, reducedMotion: 'reduce', locale: 'de-DE' });
      const fehler: string[] = [];
      ctx.on('weberror', e => fehler.push(e.error().message));
      const befunde: string[] = [];
      await Promise.all(SEITEN.map(async ([name, pfad]) => {
        const page = await ctx.newPage();
        const res = await page.goto(basis + pfad, { waitUntil: 'networkidle' });
        expect(res?.status(), pfad).toBe(200);
        const breiter = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (breiter > 0) befunde.push(`${name}: ${breiter} px zu breit`);
        for (const z of await zuKleineZiele(page)) befunde.push(`${name}: ${z}`);
        await page.close();
      }));
      // Der Monatskalender ist erst nach Aufklappen und Umschalten zu sehen.
      const page = await ctx.newPage();
      await page.goto(`${basis}/${TEAM}/`, { waitUntil: 'networkidle' });
      if (await page.isVisible('#spielplan .klappe')) await page.click('#spielplan .klappe');
      await page.click('#spielplan [data-ansicht=kalender]');
      await page.waitForSelector('#spielplan .kal .monat:not([hidden])');
      if (SHOTS) await page.locator('#spielplan').screenshot({ path: join(process.cwd(), 'shots', SHOTS, `kalender-${breite}.png`) });
      for (const z of await zuKleineZiele(page)) befunde.push(`kalender: ${z}`);
      await ctx.close();
      expect(fehler).toEqual([]);
      expect(befunde).toEqual([]);
    });
  }
});
