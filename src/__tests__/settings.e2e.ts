/**
 * Die Einstellungsseite im echten Browser (Chromium über playwright-core):
 * Anmelden, Ändern, Tab-Wechsel, Zurücksetzen, Dialog, Speichern.
 * Läuft mit `npm run test:e2e`; der Browser kommt aus
 * `npx playwright-core install chromium`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { chromium, type Browser, type Page } from 'playwright-core';

process.env.PUBLIC_URL = 'http://127.0.0.1';
process.env.TEAM_IDS = '96254=B-Jugend';
process.env.ADMIN_USER = 'chef';
process.env.ADMIN_PASSWORD = 'ein-langes-passwort-123';
process.env.CLUB_NAME = 'Aus der Umgebung';
delete process.env.ADMIN_PORT;
delete process.env.TELEGRAM_BOT_TOKEN;

describe('Einstellungsseite im Browser', () => {
  let fastify: FastifyInstance;
  let browser: Browser;
  let page: Page;
  let basis: string;
  const skriptFehler: string[] = [];
  const cspVerstoesse: string[] = [];
  let konfig: typeof import('../config');
  let store: typeof import('../lib/settingsStore');

  beforeAll(async () => {
    const { runMigrations } = await import('../db/migrate');
    runMigrations();
    konfig = await import('../config');
    store = await import('../lib/settingsStore');
    store.ladeEinstellungen();
    const { buildServer } = await import('../server');
    // Wie der eigene Anschluss im LAN: http, ohne Hochstufen auf https.
    fastify = await buildServer({ logger: false, adminOnly: true });
    basis = await fastify.listen({ port: 0, host: '127.0.0.1' });
    browser = await chromium.launch();
    page = await browser.newPage();
    page.on('dialog', d => void d.accept());
    page.on('pageerror', err => skriptFehler.push(err.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) cspVerstoesse.push(m.text()); });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await fastify?.close();
  });

  it('meldet an und zeigt die Tabs barrierearm', async () => {
    await page.goto(`${basis}/settings`);
    await page.fill('#u', 'chef');
    await page.fill('#p', 'ein-langes-passwort-123');
    await page.click('button[type=submit]');
    await page.waitForSelector('[role=tablist]');
    expect(await page.getAttribute('#tab_status', 'aria-selected')).toBe('true');
    // Pfeiltaste wechselt den Tab, die Adresse merkt ihn sich.
    await page.focus('#tab_status');
    await page.keyboard.press('ArrowRight');
    expect(await page.getAttribute('#tab_mannschaften', 'aria-selected')).toBe('true');
    expect(await page.isVisible('#panel_mannschaften')).toBe(true);
    expect(await page.isVisible('#panel_status')).toBe(false);
    expect(new URL(page.url()).hash).toBe('#mannschaften');
  });

  it('behält eine Änderung über den Tab-Wechsel und zählt sie', async () => {
    await page.fill('#f_CLUB_NAME', 'Von der Seite');
    expect(await page.textContent('#tab_mannschaften .zahl')).toBe('1');
    expect(await page.isVisible('.leiste')).toBe(true);
    await page.click('#tab_aussehen');
    await page.click('#tab_mannschaften');
    expect(await page.inputValue('#f_CLUB_NAME')).toBe('Von der Seite');
    // Nichts ist gespeichert, bevor der Dialog bestätigt ist.
    expect(konfig.clubName()).toBe('Aus der Umgebung');
  });

  it('zeigt die Änderungen im Dialog und speichert erst dann', async () => {
    await page.keyboard.press('Control+s');
    await page.waitForSelector('dialog[open]');
    // Ein zweites Strg+S legt keinen zweiten Dialog darüber.
    await page.keyboard.press('Control+s');
    expect(await page.locator('dialog[open]').count()).toBe(1);
    expect(await page.textContent('dialog')).toContain('Vereinsname');
    await page.click('dialog button.primary');
    await page.waitForSelector('.meldung.ok:not([hidden])');
    expect(konfig.clubName()).toBe('Von der Seite');
    expect(await page.isVisible('.leiste')).toBe(false);
    // Nach dem Speichern bleibt der Tab.
    expect(await page.getAttribute('#tab_mannschaften', 'aria-selected')).toBe('true');
  });

  it('merkt das Zurücksetzen vor, ohne andere offene Änderungen zu verlieren', async () => {
    await page.click('#tab_aussehen');
    await page.fill('#f_PRIMARY_COLOR', '#112233');
    await page.click('#tab_mannschaften');
    await page.click('.feld[data-key=CLUB_NAME] >> text=Auf die Umgebung zurücksetzen');
    expect(await page.isDisabled('#f_CLUB_NAME')).toBe(true);
    await page.click('#tab_aussehen');
    expect(await page.inputValue('#f_PRIMARY_COLOR')).toBe('#112233');
    expect(await page.textContent('.leiste')).toContain('2 ungespeicherte Änderungen');
    await page.click('.leiste button.primary');
    await page.click('dialog button.primary');
    await page.waitForSelector('.meldung.ok:not([hidden])');
    expect(konfig.clubName()).toBe('Aus der Umgebung');
    expect(konfig.configOverride('PRIMARY_COLOR')).toBe('#112233');
  });

  it('meldet einen falschen Wert am Feld, bevor gespeichert wird', async () => {
    await page.fill('#f_PRIMARY_COLOR', 'rot');
    await page.waitForSelector('#f_PRIMARY_COLOR[aria-invalid=true]');
    expect(await page.textContent('#f_PRIMARY_COLOR_e')).toContain('#003e51');
    await page.click('.leiste button.primary');
    expect(await page.isVisible('dialog[open]')).toBe(false);
    expect(await page.textContent('.meldung')).toContain('markierten Felder');
  });

  it('holt einen alten Wert aus dem Protokoll zurück', async () => {
    await page.click('.leiste >> text=Verwerfen');
    await page.click('#tab_status');
    await page.click('tr:has-text("Hauptfarbe") >> text=Alten Wert');
    expect(await page.getAttribute('#tab_aussehen', 'aria-selected')).toBe('true');
    expect(await page.isVisible('.leiste')).toBe(true);
  });

  it('macht aus einer eingefügten Gruppenadresse den Verweis und speichert das Häkchen „Vereinslogo“', async () => {
    await page.click('.leiste >> text=Verwerfen');
    await page.click('#tab_mannschaften');
    const seite = page.locator('[aria-label="ClubDesk-Seite, Mannschaft 1"]');
    await seite.fill('https://verein.clubdesk.com/spielbetrieb/kinderhandball?b=1000223&c=GD1000129&s=djEtAbc=');
    await seite.blur();
    expect(await seite.inputValue()).toBe('kinderhandball:1000129');
    await page.check('[aria-label="Vereinslogo statt handball.net-Logo, Mannschaft 1"]');
    await page.click('.leiste button.primary');
    await page.click('dialog button.primary');
    await page.waitForSelector('.meldung.ok:not([hidden])');
    expect(konfig.clubdeskTeams().get('96254')).toBe('kinderhandball:1000129');
    expect([...konfig.clubLogoTeams()]).toEqual(['96254']);
  });

  it('bietet die ClubDesk-Seiten zur Auswahl, schlägt die passende vor und meldet eine Seite ohne Freigabe', async () => {
    // Die Vereinsseite gibt es im Test nicht: Die Auswahl kommt aus dieser Antwort.
    await page.route('**/settings/api/clubdesk', route => route.fulfill({ json: { seiten: [
      { verweis: 'woelfe_b', name: 'B-Jugend (2010/2011)', gruppe: 'Mannschaften' },
      { verweis: 'kinderhandball:1000129', name: 'RTV D-Jugend 1 (2014/2015)', gruppe: 'Kinderhandball' },
      { verweis: 'kinderhandball:1000159', name: 'RTV D-Jugend 2 (2014/2015)', gruppe: 'Kinderhandball' },
      { verweis: 'kinderhandball:1000130', name: 'RTV D-Jugend Mädchen 1 (2014/2015)', gruppe: 'Kinderhandball' },
    ] } }));
    await page.reload();
    await page.waitForSelector('[role=tablist]');
    await page.click('#tab_mannschaften');
    const seite = page.locator('select[aria-label="ClubDesk-Seite, Mannschaft 1"]');
    await seite.waitFor();
    // Der gespeicherte Verweis ist gewählt; ohne Foto-Freigabe steht der Hinweis da.
    expect(await seite.inputValue()).toBe('kinderhandball:1000129');
    expect(await page.textContent('.mrow .minfo .warn')).toContain('kein Foto freigegeben');
    await page.check('[aria-label="Mannschaftsbild öffentlich, Mannschaft 1"]');
    expect(await page.locator('.mrow .minfo .warn').count()).toBe(0);
    // Eine neue Mannschaft bekommt die eine passende, noch freie Seite vorgeschlagen.
    await page.click('text=+ Mannschaft hinzufügen');
    await page.fill('[aria-label="Team-ID, Mannschaft 2"]', '96381');
    await page.fill('[aria-label="Name, Mannschaft 2"]', 'D-Jugend II (RTV)');
    await seite.selectOption('woelfe_b');
    await page.click('button.vorschlag');
    expect(await page.locator('select[aria-label="ClubDesk-Seite, Mannschaft 2"]').inputValue()).toBe('kinderhandball:1000159');
    await page.click('.leiste >> text=Verwerfen');
    await page.unroute('**/settings/api/clubdesk');
  });

  it('zeichnet jeden Schalter 48 × 28 px und lässt daneben nichts umschalten (UXA-3-215)', async () => {
    // Ohne Bot-Token nennt der Server keine Abonnenten: Hier steht einer in der Antwort, damit auch die Auswahl der Admin-Chats gezeichnet wird.
    await page.route('**/settings/api/state', async route => {
      const antwort = await route.fetch();
      await route.fulfill({ response: antwort, json: { ...await antwort.json(), chats: [{ id: '4711', name: 'Erika Muster' }] } });
    });
    await page.reload();
    await page.waitForSelector('[role=tablist]');
    let gesehen = 0;
    for (const breite of [320, 1280]) {
      await page.setViewportSize({ width: breite, height: 800 });
      for (const tab of await page.locator('[role=tab]').all()) {
        await tab.click();
        for (const s of await page.locator('input.schalter:visible').all()) {
          const kasten = await s.boundingBox();
          expect({ w: kasten?.width, h: kasten?.height }).toEqual({ w: 48, h: 28 });
          gesehen++;
        }
      }
    }
    expect(gesehen).toBeGreaterThan(2);
    // Rechts neben Schalter und Beschriftung ist freie Fläche.
    for (const tab of await page.locator('[role=tab]').all()) {
      await tab.click();
      if (await page.locator('input.schalter:visible').count() > 0) break;
    }
    const schalter = page.locator('input.schalter:visible').first();
    const vorher = await schalter.isChecked();
    const feld = await schalter.locator('xpath=ancestor::div[contains(@class,"feld")]').first().boundingBox();
    const y = await schalter.boundingBox();
    const label = await page.locator(`label[for="${await schalter.getAttribute('id')}"]`).boundingBox();
    for (const hoehe of [y!.y + 14, label!.y + label!.height / 2]) await page.mouse.click(feld!.x + feld!.width - 20, hoehe);
    expect(await schalter.isChecked()).toBe(vorher);
    // Die Ankreuzliste der Admin-Chats: Kästchen und Name in einer Zeile.
    const wahl = page.locator('label.wahl').first();
    await page.click('#tab_telegram');
    await page.click('summary:has-text("Aus den Abonnenten wählen")');
    expect((await wahl.boundingBox())!.height).toBe(44);
    expect((await wahl.locator('input').boundingBox())!.width).toBeLessThan(30);
    await page.unroute('**/settings/api/state');
  });

  it('setzt ein verstecktes Mannschaftsfeld aus dem Protokoll auf die Umgebung zurück (UXA-2-300)', async () => {
    process.env.CLUBDESK_TEAMS = '96254=umg_1';
    store.speichere([{ key: 'CLUBDESK_TEAMS', wert: null }], 'test');
    store.speichere([{ key: 'CLUBDESK_TEAMS', wert: '96254=seite_9' }], 'test');
    await page.reload();
    await page.click('#tab_status');
    await page.locator('tr:has-text("96254=seite_9") >> text=Alten Wert').first().click();
    const gesendet = page.waitForRequest(r => r.method() === 'PUT');
    await page.click('.leiste button.primary');
    await page.click('dialog button.primary');
    expect((await gesendet).postData()).toContain('{"key":"CLUBDESK_TEAMS","wert":null}');
    await page.waitForSelector('.meldung.ok:not([hidden])');
    expect(konfig.clubdeskTeams().get('96254')).toBe('umg_1');
    delete process.env.CLUBDESK_TEAMS;
  });

  it('meldet nach dem Laden nichts Ungespeichertes, wenn die Reihenfolge nicht nach Bereichen sortiert ist (UXA-2-301)', async () => {
    store.speichere([
      { key: 'TEAM_IDS', wert: '96254=A,96300=B' },
      { key: 'TEAM_GROUPS', wert: '96254=jungen,96300=frauen' },
      { key: 'CLUBDESK_TEAMS', wert: '96254=woelfe_a,96300=woelfe_b' },
    ], 'test');
    await page.reload();
    await page.waitForSelector('[role=tablist]');
    expect(await page.isVisible('.leiste')).toBe(false);
  });

  it('läuft ohne Skriptfehler und ohne Verstoß gegen die CSP', () => {
    expect(skriptFehler).toEqual([]);
    expect(cspVerstoesse).toEqual([]);
  });
});
