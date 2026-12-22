/**
 * PRF-3-101 und ARC-3-101: Ein Telegram, das nicht antwortet, hält weder den nächsten Abruf noch
 * den Push der Seite auf, und niemand verliert dadurch seine Meldung. Der Halbzeitstand kommt aus
 * dem Live-Takt und braucht keinen Bot.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { unlinkSync } from 'fs';

const DB_FILE = `/tmp/handball-versand-${process.pid}.db`;
process.env.DATABASE_PATH = DB_FILE;
process.env.PUBLIC_URL = 'https://todo.test.local';
const TEAM = '96254';
process.env.TEAM_IDS = TEAM;
process.env.SITE_ENABLED = 'true';
delete process.env.TELEGRAM_BOT_TOKEN;

const ORIGINAL_FETCH = global.fetch;
const MINUTE = 60_000;
let db: typeof import('../db')['db'];
let schema: typeof import('../db/schema');
let push: typeof import('../lib/handballBotPush');
let zustellung: typeof import('../lib/handballBotZustellung');
let sitePush: typeof import('../lib/handballSitePush');
let versand: typeof import('../lib/versand');
let telegram: typeof import('../lib/telegramClient');

const netzfehler = () => new telegram.TelegramApiError('sendMessage', null, 'Zeitueberschreitung nach 10000 ms');

function abonniere(...chats: string[]) {
  const now = new Date().toISOString();
  for (const chat_id of chats) db.insert(schema.handball_bot_subscriber).values({ chat_id, name: chat_id, subscribed_at: now, last_seen_at: now }).run();
}

function legeSpiel(over: Record<string, unknown> = {}) {
  const id = String(over.match_id ?? 'm1');
  db.insert(schema.handball_team_match).values({
    id: `${TEAM}:${id}`, team_id: TEAM, match_id: id, season_id: 2627, starts_at: new Date(Date.now() - 90 * MINUTE).toISOString(), status: 'finished', status_name: 'x', round: 4, phase_id: 12800,
    competition_name: 'Kreisoberliga mB', championship_name: 'B-Jugend', home_id: TEAM, home_name: 'HSG Wölfe Voreifel', away_id: '96300', away_name: 'HV Erftstadt',
    score_home: 30, score_away: 22, venue_name: 'Halle', venue_address: 'Weg 1', notified_upcoming: false, notified_result: false, updated_at: new Date().toISOString(), ...over,
  } as never).run();
}

beforeAll(async () => {
  (await import('../db/migrate')).runMigrations();
  ({ db } = await import('../db'));
  schema = await import('../db/schema');
  push = await import('../lib/handballBotPush');
  zustellung = await import('../lib/handballBotZustellung');
  sitePush = await import('../lib/handballSitePush');
  versand = await import('../lib/versand');
  telegram = await import('../lib/telegramClient');
});

afterAll(() => {
  global.fetch = ORIGINAL_FETCH;
  try { unlinkSync(DB_FILE); } catch { /* egal */ }
});

beforeEach(() => {
  zustellung.__resetNachsendungenForTests();
  global.fetch = vi.fn().mockRejectedValue(new Error('Kein Netz im Test')) as unknown as typeof fetch;
  for (const t of [schema.handball_team_match, schema.handball_bot_subscriber, schema.handball_bot_sent, schema.handball_bot_delivery, schema.handball_site_subscription, schema.handball_match_change]) db.delete(t).run();
});
afterEach(() => { vi.useRealTimers(); });

describe('Telegram antwortet nicht', () => {
  it('bricht nach zwei Chats ab, stellt den übrigen später zu und fragt vorher, ob Telegram wieder da ist', async () => {
    abonniere('1', '2', '3', '4');
    legeSpiel();
    let haengt = true;
    const angekommen: string[] = [];
    const send = vi.fn(async (chatId: string) => { if (haengt) throw netzfehler(); angekommen.push(chatId); });
    const erreichbar = vi.fn(async () => !haengt);
    const r = await push.pushHandballBot(new Date(), { send, erreichbar });
    expect(r.abgebrochen).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);

    // Solange nichts geht, kostet der nächste Takt niemanden seine Meldung.
    expect((await push.pushHandballBot(new Date(), { send, erreichbar })).abgebrochen).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);

    haengt = false;
    const danach = await push.pushHandballBot(new Date(), { send, erreichbar });
    expect(danach.abgebrochen).toBeUndefined();
    expect(angekommen).toEqual(['3', '4']);
    // Und nicht ein zweites Mal.
    await push.pushHandballBot(new Date(), { send, erreichbar });
    expect(angekommen).toEqual(['3', '4']);
  });

  it('lässt spätere Meldungen derselben Runde für den nächsten Takt fällig', async () => {
    abonniere('1', '2', '3');
    legeSpiel();
    legeSpiel({ match_id: 'm2', starts_at: new Date(Date.now() - 80 * MINUTE).toISOString(), score_home: 11, score_away: 10 });
    let haengt = true;
    const texte: string[] = [];
    const send = vi.fn(async (chatId: string, text: string) => { if (haengt) throw netzfehler(); texte.push(`${chatId} ${/\d+:\d+/.exec(text)?.[0]}`); });
    await push.pushHandballBot(new Date(), { send });
    haengt = false;
    await push.pushHandballBot(new Date(), { send });
    expect(texte).toEqual(['3 30:22', '1 11:10', '2 11:10', '3 11:10']);
  });

  it('schickt nach einer hängenden Animation den Text und verschont die übrigen Chats damit', async () => {
    abonniere('1', '2', '3');
    legeSpiel();
    const weg: string[] = [];
    await push.pushHandballBot(new Date(), {
      send: async chatId => { weg.push(`${chatId} Text`); },
      sendPhoto: async chatId => { weg.push(`${chatId} Foto`); },
      sendAnimation: async chatId => { weg.push(`${chatId} Animation`); throw netzfehler(); },
    });
    expect(weg).toEqual(['1 Animation', '1 Text', '2 Foto', '3 Foto']);
  });

  it('reicht auch den versuchten Chats nach, was sicher nicht ankam', async () => {
    abonniere('1', '2', '3');
    legeSpiel();
    legeSpiel({ match_id: 'm2', status: 'scheduled', score_home: null, score_away: null, starts_at: new Date(Date.now() + 30 * MINUTE).toISOString() });
    let weg = true;
    const an: string[] = [];
    const send = async (chatId: string, text: string) => {
      if (weg) { const e = netzfehler(); e.nichtZugestellt = true; throw e; }
      an.push(`${chatId} ${text.includes('30:22</b> · Sieg') ? 'Endstand' : 'Ankündigung'}`);
    };
    for (let i = 0; i < 3; i++) await push.pushHandballBot(new Date(), { send });
    weg = false;
    for (let i = 0; i < 2; i++) await push.pushHandballBot(new Date(), { send });
    expect(an.sort()).toEqual(['1 Ankündigung', '1 Endstand', '2 Ankündigung', '2 Endstand', '3 Ankündigung', '3 Endstand']);
  });

  it('schickt ein angekommenes Bild nicht noch einmal, wenn nur der Text danach scheitert', async () => {
    abonniere('1');
    const { Versandrunde } = await import('../lib/handballBotRunde');
    const sendPhoto = vi.fn(async () => 1);
    const send = async () => { const e = netzfehler(); e.nichtZugestellt = true; throw e; };
    await zustellung.rundsendenBild(Buffer.from('x'), 'a\n' + 'b'.repeat(1200), 'x.png', { send, sendPhoto, runde: new Versandrunde() }, null, () => true, 'endstand');
    await zustellung.nachsenden(new Versandrunde());
    expect(sendPhoto).toHaveBeenCalledTimes(1);
  });

  it('endet auch, wenn nur jeder zweite Chat hängt — aber nicht, weil es viele sind', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    abonniere(...Array.from({ length: 60 }, (_, i) => String(i + 10)));
    legeSpiel();
    let n = 0, haengt = true;
    const send = async () => {
      if (!haengt) { vi.setSystemTime(Date.now() + 1000); return; }
      if (n++ % 2 === 0) { vi.setSystemTime(Date.now() + 32_500); throw netzfehler(); }
    };
    const anfang = Date.now();
    const zaeh = await push.pushHandballBot(new Date(), { send });
    expect(zaeh.abgebrochen).toBe(true);
    expect(Date.now() - anfang).toBeLessThan(60_000);
    haengt = false;
    const rest = await push.pushHandballBot(new Date(), { send });
    expect(rest.abgebrochen).toBeUndefined();
    expect(rest.recipients).toBeGreaterThan(50);
  });

  it('erkennt eine nie aufgebaute Verbindung und eine Antwort, die nach den Kopfzeilen stockt', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }) as unknown as typeof fetch;
    const nie = telegram.callTelegram('t', 'sendMessage', {}).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await nie).toMatchObject({ status: null, nichtZugestellt: true });
    global.fetch = vi.fn(async (_u: string, init: RequestInit) => ({ ok: true, status: 200, json: () => new Promise((_ok, nein) => { init.signal!.addEventListener('abort', () => nein(new Error('aborted'))); }) })) as unknown as typeof fetch;
    const stockt = telegram.callTelegram('t', 'sendMessage', {}).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await stockt).toMatchObject({ status: null, nichtZugestellt: false });
  });

  it('hört bei einer Ablehnung nicht auf — die ist eine Antwort', async () => {
    abonniere('1', '2', '3', '4');
    legeSpiel();
    const send = vi.fn(async () => { throw new telegram.TelegramApiError('sendMessage', 500, 'kaputt'); });
    expect((await push.pushHandballBot(new Date(), { send })).abgebrochen).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('beginnt nach einer langen Frist keinen weiteren Versuch', async () => {
    vi.useFakeTimers();
    const f = vi.fn((_u: string, init: RequestInit) => new Promise((_ok, nein) => { init.signal!.addEventListener('abort', () => nein(new Error('aborted'))); }));
    global.fetch = f as unknown as typeof fetch;
    const lang = telegram.callTelegram('t', 'sendAnimation', {}, { timeoutMs: 60_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await lang).toMatchObject({ status: null });
    expect(f).toHaveBeenCalledTimes(1);
    f.mockClear();
    const kurz = telegram.callTelegram('t', 'sendMessage', {}).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(40_000);
    await kurz;
    // Zweimal 15 s, dann ist Schluss: Der dritte Versuch begänne nach mehr als 25 s.
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('Bot und Seite nebeneinander', () => {
  it('lässt den Push der Seite nicht auf den Bot warten', async () => {
    let fertig = () => {};
    const site = vi.fn(async () => ({ messages: 1, recipients: 5 }));
    const lauf = versand.meldungenVersenden(() => new Promise(r => { fertig = () => r({ messages: 0, recipients: 0, fetches: 0 }); }), site);
    await vi.waitFor(() => expect(site).toHaveBeenCalledTimes(1));
    fertig();
    expect((await lauf).site.recipients).toBe(5);
  });

  it('verschickt den Push der Seite auch, wenn der Bot-Lauf wirft — und umgekehrt', async () => {
    const kaputt = async () => { throw new Error('kaputt'); };
    expect((await versand.meldungenVersenden(kaputt, async () => ({ messages: 1, recipients: 2 }))).site.recipients).toBe(2);
    expect((await versand.meldungenVersenden(async () => ({ messages: 1, recipients: 3, fetches: 0 }), kaputt)).bot.recipients).toBe(3);
  });

  it('holt den Halbzeitstand vor beiden, und ein Fehler dabei hält keinen auf', async () => {
    const folge: string[] = [];
    await versand.meldungenVersenden(
      async () => { folge.push('bot'); return { messages: 0, recipients: 0, fetches: 0 }; },
      async () => { folge.push('seite'); return { messages: 0, recipients: 0 }; },
      async () => { folge.push('halbzeit'); throw new Error('Quelle weg'); },
    );
    expect(folge).toEqual(['halbzeit', 'bot', 'seite']);
  });
});

describe('Halbzeitstand aus dem Live-Takt (ARC-3-101)', () => {
  const antwort = (body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json' } });

  it('erreicht den Browser ohne Telegram, und der Bot holt die Torfolge kein zweites Mal', async () => {
    // Feste Uhr: In der Nacht der Zeitumstellung wäre die Ortszeit doppeldeutig.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2027-02-06T15:00:00Z'));
    const start = Date.now() - 40 * MINUTE;
    const zeit = new Date(start);
    const ortszeit = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' }).format(zeit).replace(' ', 'T');
    legeSpiel({ match_id: '577138', starts_at: zeit.toISOString(), status: 'live', score_home: null, score_away: null });
    const events = [
      { block: ' 1. Halbzeit', minute: '24:00', global_minute: 24, event_type: { name: 'Tor', is_goal: true }, score: { local: 15, visitor: 10 } },
      { block: ' 2. Halbzeit', minute: '26:00', global_minute: 26, event_type: { name: 'Tor', is_goal: true }, score: { local: 16, visitor: 10 } },
    ];
    const f = vi.fn(async (url: string) => {
      if (!url.includes('/api/new/')) return antwort('<html><head><meta name="client-token" content="tok"></head></html>');
      if (url.includes('/seasons')) return antwort({ data: [{ id: 2627, name: 'S', is_active: true }] });
      if (url.includes('/events')) return antwort({ data: events });
      if (url.includes('/matches?')) return antwort({ data: [{ id: 577138, round: 4, date: `${ortszeit}+00:00`, status: { id: 3, name: 'En juego', is_live: true, is_finished: false }, phase: { id: 12800, name: 'K', season_id: 2627, competition: { name: 'Kreisoberliga mB', championship: { name: 'B-JUGEND' } } }, local: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, visitor: { id: 96300, name: 'HV ERFTSTADT' }, result: { local: null, visitor: null } }] });
      return antwort({ data: [] });
    });
    global.fetch = f as unknown as typeof fetch;
    await (await import('../lib/handballTeam')).syncHandballTeams();
    const zeile = db.select().from(schema.handball_team_match).all()[0]!;
    expect(zeile).toMatchObject({ halftime_home: 15, halftime_away: 10 });
    // Der Zeitzonen-Selbsttest bekommt seine Schätzung weiter, jetzt von hier.
    expect(zeile.kickoff_estimated_at).toBeTruthy();
    expect(zeile.live_payload).not.toContain('kurz');

    sitePush.saveSiteSubscription(TEAM, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'p', auth: 'a', lead: '1h', mode: 'all', topics: ['halftime'] });
    const gesendet: string[] = [];
    await sitePush.pushHandballSite(new Date(), { send: async (_s: unknown, p: { title: string; body: string }) => { gesendet.push(`${p.title} ${p.body}`); return { status: 'sent' }; } } as never);
    expect(gesendet).toHaveLength(1);
    expect(gesendet[0]).toContain('15:10');

    abonniere('1');
    const vorher = f.mock.calls.filter(c => c[0].includes('/events')).length;
    const texte: string[] = [];
    await push.pushHandballBot(new Date(), { send: async (_c, t) => { texte.push(t); } });
    expect(texte.some(t => t.includes('15:10'))).toBe(true);
    expect(f.mock.calls.filter(c => c[0].includes('/events'))).toHaveLength(vorher);
  });
});
