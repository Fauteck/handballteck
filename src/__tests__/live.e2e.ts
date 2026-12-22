/**
 * Die Seite während eines Spiels und die Push-Anmeldung, im echten Browser.
 *
 * Geprüft wird, was erst beim Gebrauch auffällt: dass der Live-Abruf ein offenes
 * Fenster und den Fokus in Ruhe lässt, dass eine früh geöffnete Seite zum Anwurf
 * umschaltet, und dass „Eingeschaltet“ nur dasteht, wenn der Server die Anmeldung
 * kennt. Die Uhr des Browsers wird gestellt, kein Test wartet 15 Sekunden.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { unlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

const DB_FILE = join(tmpdir(), `handball-live-e2e-${process.pid}.db`);
process.env.DATABASE_PATH = DB_FILE;
process.env.PUBLIC_URL = 'http://127.0.0.1';
process.env.TEAM_IDS = '96254=B-Jugend';
process.env.SITE_ENABLED = 'true';
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.SITE_URL;

const TEAM = '96254';
const MINUTE = 60_000;
const TAG = 24 * 60 * MINUTE;

let fastify: FastifyInstance;
let browser: Browser;
let basis: string;
let db: typeof import('../db')['db'];
let schema: typeof import('../db/schema');
let ctx: BrowserContext;
let page: Page;

function setze(matchId: string, werte: Record<string, unknown>): void {
  db.update(schema.handball_team_match).set(werte as never).where(eq(schema.handball_team_match.match_id, matchId)).run();
}

function laeuft(heim: number, gast: number): void {
  setze('m3', {
    status: 'live', starts_at: new Date(Date.now() - 20 * MINUTE).toISOString(), score_home: heim, score_away: gast,
    live_payload: JSON.stringify({ fetched_at: new Date().toISOString(), home: heim, away: gast, minute: '19:40', block: '1. Halbzeit', halftime: null, items: [{ minute: 19.6, home: heim, away: gast, goal: true, block: '1. Halbzeit' }] }),
  });
}

const tabelle = (tore: number) => JSON.stringify([
  { round: 2, position: 1, teamId: TEAM, teamName: 'HSG Wölfe Voreifel', played: 2, won: 1, drawn: 0, lost: 1, goalsFor: tore, goalsAgainst: 47, goalsDiff: tore - 47, points: 2 },
  { round: 2, position: 2, teamId: '96300', teamName: 'HV Erftstadt', played: 2, won: 1, drawn: 0, lost: 1, goalsFor: 47, goalsAgainst: tore, goalsDiff: 47 - tore, points: 2 },
]);
function setzeTabelle(tore: number): void {
  db.update(schema.handball_standings).set({ payload: tabelle(tore) }).run();
}

type Zaehler = { offen: number; gesamt: number };

/** Zählt in der Seite mit, welche Abrufe unterwegs sind. Der `MessageChannel` lässt ihr Skript zuerst fertig werden; seine Uhr ist nicht gestellt. */
function abrufeZaehlen(): void {
  const w = window as unknown as Zaehler;
  const echt = window.fetch.bind(window);
  w.offen = w.gesamt = 0;
  window.fetch = (...a) => {
    w.offen++; w.gesamt++;
    const antwort = echt(...a);
    void antwort.then(r => r.clone().text()).catch(() => null).finally(() => {
      const k = new MessageChannel();
      k.port1.onmessage = () => { w.offen--; k.port1.close(); };
      k.port2.postMessage(0);
    });
    return antwort;
  };
}

/** Stellt die Uhr der Seite vor und wartet, bis alles durch ist, was das auslöst; sonst liefe die gestellte Uhr den Antworten davon. */
async function vorstellen(ms = 15_000): Promise<number> {
  await page.clock.runFor(ms);
  await expect.poll(() => page.evaluate(() => (window as unknown as Zaehler).offen), { interval: 10, timeout: 5000 }).toBe(0);
  return page.evaluate(() => (window as unknown as Zaehler).gesamt);
}

/** Wie `vorstellen`, verlangt aber, dass dabei ein Abruf dieser Seite beantwortet wurde. */
async function abruf(pfad: string, ms = 15_000): Promise<void> {
  const antwort = page.waitForResponse(r => new URL(r.url()).pathname === pfad);
  await vorstellen(ms);
  await antwort;
}

beforeAll(async () => {
  ({ db } = await import('../db'));
  schema = await import('../db/schema');
  const { runMigrations } = await import('../db/migrate');
  const { siteRoutes } = await import('../routes/site');
  runMigrations();
  fastify = Fastify();
  await fastify.register(siteRoutes);
  basis = await fastify.listen({ port: 0, host: '127.0.0.1' });
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await fastify?.close();
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) { try { unlinkSync(f); } catch { /* nicht da */ } }
});

beforeEach(async () => {
  const now = new Date().toISOString();
  db.delete(schema.handball_team_match).run();
  db.delete(schema.handball_standings).run();
  const spiel = (id: string, startsAt: number, status: string, home: number | null, away: number | null) => ({
    id: `${TEAM}:${id}`, team_id: TEAM, match_id: id, season_id: 2627, starts_at: new Date(startsAt).toISOString(), status, status_name: status, round: 3, phase_id: 12800,
    competition_name: 'Kreisoberliga mB', championship_name: 'B-Jugend', home_id: TEAM, home_name: 'HSG Wölfe Voreifel', away_id: '96300', away_name: 'HV Erftstadt',
    score_home: home, score_away: away, venue_name: 'Sporthalle Heimerzheim', venue_address: 'Schulstraße 1, 53913 Swisttal',
    notified_upcoming: true, notified_result: true, updated_at: now,
  });
  db.insert(schema.handball_team_match).values([
    spiel('m1', Date.now() - 7 * TAG, 'finished', 30, 22),
    spiel('m3', Date.now() + 180 * MINUTE, 'scheduled', null, null),
    spiel('m4', Date.now() + 8 * TAG, 'scheduled', null, null),
  ] as never).run();
  db.insert(schema.handball_standings).values({ phase_id: 12800, season_id: 2627, competition_name: 'Kreisoberliga mB', fetched_at: now, payload: tabelle(55) }).run();
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', reducedMotion: 'reduce', serviceWorkers: 'block' });
  page = await ctx.newPage();
  await page.addInitScript(abrufeZaehlen);
  page.setDefaultTimeout(5000);
});

afterEach(async () => { await ctx.close(); });

describe('Live-Abruf', () => {
  const PFAD = `/${TEAM}/`;

  it('lässt einen offenen Steckbrief über zwei Abrufe stehen, auch wenn ein Tor fällt (UXA-2-103)', async () => {
    laeuft(7, 5);
    await page.clock.install();
    await page.goto(basis + PFAD);
    await page.click('tr[data-sb]');
    expect(await page.locator('dialog.steckbrief[open]').count()).toBe(1);
    laeuft(8, 5);
    setzeTabelle(56);
    await abruf(PFAD);
    laeuft(9, 5);
    await abruf(PFAD);
    expect(await page.locator('dialog.steckbrief[open]').count()).toBe(1);
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
    // Das Tor wird trotzdem gemeldet; der neue Stand steht da, sobald das Fenster zu ist.
    expect(await page.textContent('.toast')).toContain('9:5');
    await page.keyboard.press('Escape');
    await abruf(PFAD);
    expect(await page.getAttribute('#naechstes [data-stand]', 'data-stand')).toBe('9:5');
    expect(await page.textContent('#tabelle')).toContain('56:47');
  });

  it('fragt nach einer 429 seltener nach, sagt von wann der Stand ist und findet zurück (PRF-3-106)', async () => {
    laeuft(7, 5);
    await page.clock.install();
    await page.goto(basis + PFAD);
    await abruf(PFAD);
    let gebremst = true, abrufe = 0;
    await page.route(u => u.pathname === PFAD, route => { abrufe++; return gebremst ? route.fulfill({ status: 429, headers: { 'Retry-After': '20' }, body: '{}' }) : route.continue(); });
    await abruf(PFAD);
    expect(abrufe).toBe(1);
    expect(await page.locator('.stand-alt').count()).toBe(0);
    // Abstand 30 s plus bis zu 15 s Versatz: Der nächste Takt fragt noch nicht.
    await page.clock.runFor(29_000);
    expect(abrufe).toBe(1);
    await abruf(PFAD, 17_000);
    expect(abrufe).toBe(2);
    await page.waitForSelector('#naechstes .stand-alt');
    expect(await page.textContent('.stand-alt')).toMatch(/Stand von \d\d:\d\d Uhr/);
    expect(await page.textContent('#live-ansage')).toContain('Aktualisierung stockt');
    expect(await page.isVisible('#naechstes [data-frisch]')).toBe(false);
    if (process.env.SHOTS) await page.locator('#naechstes').screenshot({ path: `${process.env.SHOTS_DIR}/stand-alt.png` });
    gebremst = false;
    laeuft(8, 5);
    await abruf(PFAD, 76_000);
    await page.waitForSelector('.stand-alt', { state: 'detached' });
    expect(await page.getAttribute('#naechstes [data-stand]', 'data-stand')).toBe('8:5');
    // Nach ein paar guten Antworten gilt wieder der normale Takt. Gezählt wird in der Seite.
    let vorher = 0, danach = 0;
    for (let i = 0; i < 8; i++) vorher = await vorstellen();
    for (let i = 0; i < 4; i++) danach = await vorstellen();
    expect(danach - vorher).toBe(4);
  });

  it('sagt auch ohne Verbindung, von wann der Stand ist', async () => {
    laeuft(7, 5);
    await page.clock.install();
    await page.goto(basis + PFAD);
    await page.route(u => u.pathname === PFAD, route => route.abort());
    for (let i = 0; i < 4; i++) { await page.clock.runFor(15_000); await page.evaluate(() => null); }
    await page.waitForSelector('#naechstes .stand-alt');
    // Noch kein Abruf gelungen: Die Seite könnte aus dem Offline-Speicher stammen, also keine Uhrzeit.
    expect(await page.textContent('.stand-alt')).toContain('kann veraltet sein');
  });

  it('behält den Fokus, auch wenn der Abschnitt darunter getauscht wird', async () => {
    laeuft(7, 5);
    await page.clock.install();
    await page.goto(basis + PFAD);
    await page.focus('tr[data-sb]');
    const vorher = await page.evaluate(() => document.activeElement?.getAttribute('data-sb'));
    expect(vorher).toBeTruthy();
    // Ohne Änderung an der Tabelle bleibt derselbe Knoten stehen.
    await page.evaluate(() => { (document.activeElement as HTMLElement & { probe?: number }).probe = 1; });
    laeuft(8, 5);
    await abruf(PFAD);
    expect(await page.evaluate(() => (document.activeElement as HTMLElement & { probe?: number }).probe)).toBe(1);
    // Mit Änderung ist es ein neuer Knoten an derselben Stelle.
    setzeTabelle(57);
    await abruf(PFAD);
    expect(await page.textContent('#tabelle')).toContain('57:47');
    expect(await page.evaluate(() => (document.activeElement as HTMLElement & { probe?: number }).probe)).toBeUndefined();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-sb'))).toBe(vorher);
  });

  it('lädt das Bild zum Teilen erst beim Tippen und nach einem Tausch neu (PRF-3-103)', async () => {
    let bilder = 0;
    await page.route('**/bild/spiel.png', route => { if (route.request().resourceType() !== 'fetch') return route.continue(); bilder++; return route.fulfill({ contentType: 'image/png', body: `Bild ${bilder}`, headers: { 'cache-control': 'public, max-age=300' } }); });
    await page.clock.install();
    await page.addInitScript(() => {
      const w = window as unknown as { geteilt: unknown[]; namen: string[] };
      w.geteilt = [];
      w.namen = [];
      Object.defineProperty(navigator, 'canShare', { value: () => true });
      Object.defineProperty(navigator, 'share', { value: async (d: ShareData) => { if (d.files) w.namen.push(d.files[0]!.name); w.geteilt.push({ url: d.url, text: d.text, bild: d.files ? await d.files[0]!.text() : null }); } });
    });
    const geteilt = () => page.evaluate(() => (window as unknown as { geteilt: Array<{ url?: string; text: string; bild: string | null }> }).geteilt);
    await page.goto(basis + PFAD, { waitUntil: 'networkidle' });
    expect(bilder).toBe(0);
    await page.click('#naechstes [data-teilen]');
    await expect.poll(async () => (await geteilt()).length).toBe(1);
    expect((await geteilt())[0]!.bild).toBe('Bild 1');
    // Der Dateiname kommt aus dem Spiel, nicht fest aus dem Skript (UXA-4-219).
    expect(await page.evaluate(() => (window as unknown as { namen: string[] }).namen)).toEqual(['b-jugend-gegen-hv-erftstadt.png']);
    expect((await geteilt())[0]!.text).toContain(`/${TEAM}/spiel/m3`);
    // Noch ein Tipp ohne Tausch dazwischen: kein zweiter Abruf.
    await page.click('#naechstes [data-teilen]');
    await expect.poll(async () => (await geteilt()).length).toBe(2);
    expect(bilder).toBe(1);
    setze('m3', { venue_name: 'Andere Halle' });
    await abruf(PFAD, 11 * MINUTE);
    expect(await page.textContent('#naechstes')).toContain('Andere Halle');
    await page.click('#naechstes [data-teilen]');
    await expect.poll(async () => (await geteilt()).length).toBe(3);
    expect((await geteilt())[2]!.bild).toBe('Bild 2');
    expect(await page.isVisible('#naechstes [data-teilen]')).toBe(true);
  });

  it('teilt nur den Link, wenn das Bild nicht rechtzeitig kommt', async () => {
    await page.route('**/bild/spiel.png', route => route.request().resourceType() === 'fetch' ? undefined : route.continue());
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { value: () => true });
      Object.defineProperty(navigator, 'share', { value: async (d: ShareData) => { document.body.setAttribute('data-geteilt', `${d.url}|${d.files ? 'Bild' : 'ohne'}`); } });
    });
    await page.goto(basis + PFAD);
    await page.click('#naechstes [data-teilen]');
    await page.waitForSelector('body[data-geteilt]', { state: 'attached' });
    expect(await page.getAttribute('body', 'data-geteilt')).toMatch(/\/spiel\/m3\|ohne$/);
  });

  it('zeigt auf derselben Spielseite vor, während und nach dem Spiel den passenden Stand (FEA-3-103)', async () => {
    const SPIEL = `/${TEAM}/spiel/m3`;
    await page.clock.install();
    await page.goto(basis + SPIEL);
    expect(await page.textContent('#spiel .spielstand')).toMatch(/gegen/);
    await page.focus('#spiel .teilen');
    laeuft(7, 5);
    await abruf(SPIEL, 165 * MINUTE);
    await page.waitForSelector('#naechstes');
    expect(await page.evaluate(() => document.activeElement?.closest('section')?.id)).toBe('naechstes');
    expect(await page.locator('#spiel').count()).toBe(0);
    // Der Rückweg bleibt oben, die Live-Ansicht folgt darunter.
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('#inhalt > *')).map(e => e.id))).toEqual(['zurueck', 'naechstes']);
    expect(await page.title()).toContain('7:5');
    await page.click('#naechstes label:has-text("Spielinfo")');
    laeuft(8, 5);
    await abruf(SPIEL);
    expect(await page.getAttribute('#naechstes [data-stand]', 'data-stand')).toBe('8:5');
    expect(await page.textContent('.toast')).toContain('8:5');
    expect(await page.isVisible('#naechstes .spielinfo')).toBe(true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS_DIR}/spielseite-live.png`, fullPage: true });
    // Beendet, aber noch ohne Ergebnis: der letzte Live-Stand statt „gegen“.
    setze('m3', { status: 'finished', score_home: null, score_away: null });
    await abruf(SPIEL);
    expect(await page.textContent('#naechstes')).toMatch(/Abpfiff\s*Sieg/);
    expect(await page.textContent('#naechstes .tore-gross')).toBe('8:5');
    expect(await page.locator('#naechstes .teilen').count()).toBe(1);
    expect(await page.textContent('#naechstes')).toMatch(/Heimerzheim[\s\S]*Auf handball\.net/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS_DIR}/spielseite-abpfiff.png`, fullPage: true });
    await page.focus('#naechstes .teilen');
    setze('m3', { status: 'finished', score_home: 28, score_away: 25 });
    await abruf(SPIEL, 11 * MINUTE);
    await page.waitForSelector('#spiel');
    expect(await page.evaluate(() => document.activeElement?.closest('section')?.id)).toBe('spiel');
    expect(await page.textContent('#spiel .tore-gross')).toBe('28:25');
    expect(await page.locator('#naechstes').count()).toBe(0);
    expect(await page.title()).toContain('28:25');
    expect(await page.title()).not.toContain('●');
    expect(await page.evaluate(() => document.body.hasAttribute('data-live'))).toBe(false);
  });

  it('bleibt auf dem Telefon unter 200 KB Bildern und lädt auf der Startseite kein Wochenendbild (PRF-3-103)', async () => {
    const telefon = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, serviceWorkers: 'block' });
    try {
      const p = await telefon.newPage();
      const bilder: Array<{ url: string; bytes: number }> = [];
      p.on('response', async r => { if (/\/bild\//.test(r.url())) bilder.push({ url: r.url(), bytes: (await r.body()).length }); });
      await p.goto(basis + PFAD, { waitUntil: 'networkidle' });
      await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise(r => { setTimeout(r, 40); }); } });
      await p.waitForLoadState('networkidle');
      if (process.env.SHOTS) (await import('node:fs')).writeFileSync(`${process.env.SHOTS_DIR}/groessen.json`, JSON.stringify(bilder, null, 1));
      if (process.env.SHOTS) await p.locator('#naechstes').screenshot({ path: `${process.env.SHOTS_DIR}/bild-telefon.png` });
      expect(bilder.length).toBeGreaterThan(1);
      expect(bilder.every(b => b.url.includes('.webp'))).toBe(true);
      expect(bilder.reduce((n, b) => n + b.bytes, 0)).toBeLessThan(200_000);
      bilder.length = 0;
      await p.goto(`${basis}/`, { waitUntil: 'networkidle' });
      expect(bilder).toEqual([]);
    } finally { await telefon.close(); }
  });

  it('trägt kompakt und farbe auch nach einem Abruf in die Verweise', async () => {
    laeuft(7, 5);
    await page.clock.install();
    await page.goto(`${basis}/?kompakt=1&farbe=dunkel`);
    laeuft(8, 5);
    await abruf('/');
    expect(await page.getAttribute('#live [data-stand]', 'data-stand')).toBe('8:5');
    expect(await page.getAttribute('#live a.titel', 'href')).toContain('kompakt=1&farbe=dunkel');
  });

  for (const pfad of [PFAD, '/', '/tafel/']) {
    it(`schaltet eine Stunden vorher geöffnete Seite zum Anwurf auf Live: ${pfad} (UXA-2-105)`, async () => {
      await page.clock.install();
      await page.goto(basis + pfad);
      expect(await page.evaluate(() => document.body.hasAttribute('data-live'))).toBe(false);
      // Drei Stunden später nach der Uhr des Browsers: Das Spiel läuft.
      laeuft(1, 0);
      await abruf(pfad, 165 * MINUTE);
      await page.waitForFunction(() => document.body.hasAttribute('data-live'));
      const inhalt = { [PFAD]: '#naechstes', '/': '#live', '/tafel/': '#tafel' }[pfad]!;
      expect(await page.textContent(inhalt)).toContain('1:0');
      laeuft(2, 0);
      await abruf(pfad);
      expect(await page.textContent(inhalt)).toContain('2:0');
    });
  }

  it('geht nach dem Abpfiff in Ruhe und wartet auf das nächste Spiel', async () => {
    laeuft(30, 20);
    await page.clock.install();
    await page.goto(basis + PFAD);
    setze('m3', { status: 'finished', live_payload: null });
    await abruf(PFAD);
    await page.waitForFunction(() => !document.body.hasAttribute('data-live'));
    expect(Date.parse((await page.getAttribute('body', 'data-live-ab'))!)).toBeGreaterThan(Date.now() + 7 * TAG);
    let abrufe = 0;
    page.on('request', r => { if (new URL(r.url()).pathname === PFAD) abrufe++; });
    await page.clock.runFor(5 * MINUTE);
    expect(abrufe).toBe(0);
  });
});

/** Ein Browser mit Push: Die Subscription überlebt das Neuladen wie im echten Browser; `ablauf` sagt, was der Server antwortet. */
async function mitPush(antworten: { anmelden: () => { status: number; body: unknown }; bekannt: () => boolean }): Promise<string[]> {
  const anfragen: string[] = [];
  await page.addInitScript(() => {
    const KEY = 'test-subscription';
    const sub = () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/test',
      toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: { p256dh: 'x', auth: 'y' } }),
      unsubscribe: () => { localStorage.removeItem(KEY); return Promise.resolve(true); },
    });
    const reg = { pushManager: {
      getSubscription: () => Promise.resolve(localStorage.getItem(KEY) ? sub() : null),
      subscribe: () => { localStorage.setItem(KEY, '1'); return Promise.resolve(sub()); },
    } };
    Object.defineProperty(navigator, 'serviceWorker', { value: { register: () => Promise.resolve(reg), ready: Promise.resolve(reg), addEventListener: () => undefined } });
    Object.defineProperty(window, 'PushManager', { value: function PushManager() { /* Attrappe */ } });
    Object.defineProperty(window, 'Notification', { value: { permission: 'granted', requestPermission: () => Promise.resolve('granted') } });
  });
  await page.route('**/push', route => {
    const m = route.request().method();
    if (m === 'GET') return route.fulfill({ json: { enabled: true, public_key: 'BA' } });
    anfragen.push(m);
    const a = antworten.anmelden();
    return route.fulfill({ status: a.status, json: a.body });
  });
  await page.route('**/push/status', route => { anfragen.push('STATUS'); return route.fulfill({ json: { known: antworten.bekannt() } }); });
  return anfragen;
}

describe('Push-Anmeldung', () => {
  const status = () => page.locator('#push [data-status]');
  const hatAnmeldung = () => page.evaluate(() => localStorage.getItem('test-subscription') !== null);

  it('zeigt eine gescheiterte Anmeldung auch nach dem Neuladen nicht als eingeschaltet (UXA-2-106)', async () => {
    await mitPush({ anmelden: () => ({ status: 503, body: { error: 'push_full', message: 'Es sind gerade keine weiteren Benachrichtigungen möglich.' } }), bekannt: () => false });
    await page.goto(`${basis}/${TEAM}/?benachrichtigungen=1`);
    await status().filter({ hasText: 'Noch nicht eingeschaltet' }).waitFor({ state: 'attached' });
    await page.click('[data-subscribe]');
    await status().filter({ hasText: 'keine weiteren Benachrichtigungen möglich' }).waitFor({ state: 'attached' });
    expect(await hatAnmeldung()).toBe(false);
    await page.reload();
    await status().filter({ hasText: 'Noch nicht eingeschaltet' }).waitFor({ state: 'attached' });
  });

  it('trägt eine Anmeldung neu ein, die der Server verloren hat, und versucht es nach einem Fehlschlag beim nächsten Besuch wieder', async () => {
    let bekannt = false;
    let klappt = true;
    const anfragen = await mitPush({
      anmelden: () => { bekannt = klappt; return klappt ? { status: 200, body: { ok: true } } : { status: 400, body: { error: 'push_failed', message: 'nicht angenommen' } }; },
      bekannt: () => bekannt,
    });
    await page.goto(`${basis}/${TEAM}/?benachrichtigungen=1`);
    await status().filter({ hasText: 'Noch nicht eingeschaltet' }).waitFor({ state: 'attached' });
    await page.click('[data-subscribe]');
    await status().filter({ hasText: 'Eingeschaltet auf diesem Gerät' }).waitFor({ state: 'attached' });
    // Kennt der Server sie, fragt die Seite nur nach.
    anfragen.length = 0;
    await page.reload();
    await status().filter({ hasText: 'Eingeschaltet auf diesem Gerät' }).waitFor({ state: 'attached' });
    expect(anfragen).toEqual(['STATUS']);
    // Verloren, und die Erneuerung scheitert: ehrlich „nicht eingeschaltet“, die Wahl bleibt.
    bekannt = false; klappt = false;
    await page.reload();
    await status().filter({ hasText: 'Noch nicht eingeschaltet' }).waitFor({ state: 'attached' });
    expect(await hatAnmeldung()).toBe(true);
    klappt = true;
    await page.reload();
    await status().filter({ hasText: 'Eingeschaltet auf diesem Gerät' }).waitFor({ state: 'attached' });
    expect(bekannt).toBe(true);
  });
});
