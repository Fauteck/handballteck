/**
 * Reine Logik der Module, die am 30.11.2026 aus `handballSite.ts`, `handballBot.ts` und
 * `handballTeam.ts` gelöst wurden: Namen, Zeitzonen-Urteil, Feed und Manifest, Zustellung
 * in Stücken, Inline-Modus und die Anzeigedauer des Fazits („bleibt bis Montagabend“).
 *
 * Netzwerk und Bot-API sind durch ein gemocktes `fetch` ersetzt; es geht nichts nach draußen.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { unlinkSync } from 'fs';

const DB_FILE = `/tmp/handball-module-${process.pid}.db`;
process.env.DATABASE_PATH = DB_FILE;
process.env.PUBLIC_URL = 'https://todo.test.local';
process.env.TELEGRAM_BOT_TOKEN = '123:test';
delete process.env.TEAM_IDS; delete process.env.CLUB_TEAM_IDS; delete process.env.CLUB_NAME;
delete process.env.PRIMARY_COLOR; delete process.env.SECONDARY_COLOR; delete process.env.ACCENT_COLOR;
delete process.env.SITE_URL;

const ORIGINAL_FETCH = global.fetch;
const aufrufe: Array<{ method: string; body: Record<string, unknown> }> = [];

type Sicht = typeof import('../lib/handballSicht');
type Spiel = import('../lib/handballSicht').HandballMatchView;
type Mannschaft = import('../lib/handballSicht').HandballTeamView;

let namen: typeof import('../lib/handballNamen');
let zeit: typeof import('../lib/handballZeitzone');
let sicht: Sicht;
let feeds: typeof import('../lib/handballSiteFeeds');
let senden: typeof import('../lib/handballBotSenden');
let inline: typeof import('../lib/handballBotInline');
let basis: typeof import('../lib/handballBotBasis');
let db: typeof import('../db')['db'];
let schema: typeof import('../db/schema');

function spiel(teil: Partial<Spiel> = {}): Spiel {
  return {
    match_id: 'm1', season_id: 2627, starts_at: '2026-11-28T18:30:00.000Z', status: 'finished', status_name: 'beendet',
    is_live: false, live: null, round: 7, competition_name: 'Kreisliga', home_id: '96254', home_name: 'HSG Wölfe Voreifel',
    away_id: '96300', away_name: 'HV Erftstadt', is_home: true, score_home: 30, score_away: 22, won: true, rated: false,
    halftime_home: 15, halftime_away: 11, venue_name: 'Sporthalle', venue_address: 'Hauptstr. 1, 53894 Mechernich',
    venue_lat: null, venue_lon: null, report_url: null, events: null, url: 'https://www.handball.net/spiele/m1',
    ...teil,
  } as Spiel;
}

function mannschaft(teil: Partial<Mannschaft> = {}): Mannschaft {
  return {
    team_id: '96254', name: 'HSG Wölfe Voreifel', label: 'Herren', championship_name: 'Kreisliga Herren', group: 'herren',
    next_match: null, last_match: null, matches: [], standings: [], ...teil,
  } as Mannschaft;
}

beforeAll(async () => {
  const { runMigrations } = await import('../db/migrate');
  runMigrations();
  ({ db } = await import('../db'));
  schema = await import('../db/schema');
  namen = await import('../lib/handballNamen');
  zeit = await import('../lib/handballZeitzone');
  sicht = await import('../lib/handballSicht');
  feeds = await import('../lib/handballSiteFeeds');
  senden = await import('../lib/handballBotSenden');
  inline = await import('../lib/handballBotInline');
  basis = await import('../lib/handballBotBasis');
});

afterAll(() => {
  global.fetch = ORIGINAL_FETCH;
  delete process.env.TELEGRAM_BOT_TOKEN;
  try { unlinkSync(DB_FILE); } catch { /* egal */ }
});

beforeEach(() => {
  aufrufe.length = 0;
  let n = 0;
  global.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const method = String(url).split('/').at(-1)!;
    aufrufe.push({ method, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    n++;
    const result = method === 'getMe' ? { id: 1, username: 'wolfe_bot', supports_inline_queries: true } : { message_id: n, chat: { id: 1, type: 'private' } };
    return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
});

describe('Namen', () => {
  it('lässt fremde Namen stehen und nennt eigene Mannschaften nach dem Verein, mit römischer Ziffer', () => {
    expect(namen.anzeigeName('999', 'HV Erftstadt')).toBe('HV Erftstadt');
    expect(namen.vereinsName('HSG Wölfe II')).toBe('HSG Wölfe Voreifel II');
    expect(namen.vereinsName('HSG Wölfe Voreifel')).toBe('HSG Wölfe Voreifel');
  });

  it('hängt keine Ziffer an, die nur Teil eines Wortes ist', () => {
    expect(namen.vereinsName('Wölfe Mix')).toBe('HSG Wölfe Voreifel');
    expect(namen.vereinsName('  HSG Wölfe III  ')).toBe('HSG Wölfe Voreifel III');
  });
});

describe('Zeitzonen-Prüfung', () => {
  const start = '2026-11-28T18:30:00.000Z';
  const min = (n: number) => new Date(Date.parse(start) + n * 60_000).toISOString();

  it('bestätigt, was knapp daneben liegt, und erkennt eine Stunde Versatz in beide Richtungen', () => {
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(10) })).toMatchObject({ urteil: 'confirmed', abweichungMin: 10, grundlage: 'torfolge' });
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(60) }).urteil).toBe('suspect_late');
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(-120) }).urteil).toBe('suspect_early');
  });

  it('lässt Zwischenwerte und die Ränder offen', () => {
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(30) }).urteil).toBe('inconclusive');
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(15) }).urteil).toBe('inconclusive');
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(14) }).urteil).toBe('confirmed');
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(50) }).urteil).toBe('suspect_late');
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(136) }).urteil).toBe('inconclusive');
  });

  it('nimmt den Statuswechsel nur bei engem Fenster und rechnet 70 Minuten zurück', () => {
    // Fenster 20 min: Mitte = Anwurf + 70 + 0 → Abweichung 0.
    const eng = zeit.pruefeZeitzone({ startsAt: start, unfinishedSeenAt: min(60), finishedSeenAt: min(80) });
    expect(eng).toMatchObject({ urteil: 'confirmed', abweichungMin: 0, grundlage: 'statuswechsel' });
    // Eine Stunde später beendet gesehen → Verdacht „zu spät“.
    expect(zeit.pruefeZeitzone({ startsAt: start, unfinishedSeenAt: min(120), finishedSeenAt: min(140) }).urteil).toBe('suspect_late');
    // 41 Minuten Fenster sind zu grob.
    expect(zeit.pruefeZeitzone({ startsAt: start, unfinishedSeenAt: min(60), finishedSeenAt: min(101) })).toEqual({ urteil: 'inconclusive', abweichungMin: null, grundlage: null });
  });

  it('gibt ohne Beobachtung oder bei unlesbarer Zeit kein Urteil ab; die Torfolge geht vor', () => {
    expect(zeit.pruefeZeitzone({ startsAt: start }).urteil).toBe('inconclusive');
    expect(zeit.pruefeZeitzone({ startsAt: 'kaputt', kickoffEstimatedAt: min(0) }).urteil).toBe('inconclusive');
    expect(zeit.pruefeZeitzone({ startsAt: start, kickoffEstimatedAt: min(0), unfinishedSeenAt: min(120), finishedSeenAt: min(140) }).grundlage).toBe('torfolge');
  });

  it('nennt in der Meldung Richtung und Grundlage', () => {
    const spaet = zeit.zeitzonenMeldung({ urteil: 'suspect_late', abweichungMin: 60, grundlage: 'torfolge' });
    expect(spaet).toContain('Die Torfolge liegt 60 min hinter dem gespeicherten Anwurf');
    const frueh = zeit.zeitzonenMeldung({ urteil: 'suspect_early', abweichungMin: -120, grundlage: 'statuswechsel' });
    expect(frueh).toContain('Der Statuswechsel auf beendet liegt 120 min vor dem gespeicherten Anwurf');
  });
});

describe('Fazit-Anzeigedauer', () => {
  const ende = (iso: string) => new Date(sicht.nachlaufEnde(Date.parse(iso))).toISOString();

  it('endet am Montagabend, auch über die Zeitumstellung hinweg', () => {
    // Freitagabend im Winter → Dienstag 0 Uhr MEZ.
    expect(ende('2026-12-04T20:00:00Z')).toBe('2026-12-07T23:00:00.000Z');
    // Samstag vor der Zeitumstellung im Herbst (25.10.2026): Dienstag 0 Uhr MEZ, also 23:00 UTC.
    expect(ende('2026-10-24T17:00:00Z')).toBe('2026-10-26T23:00:00.000Z');
    // Samstag vor der Umstellung im Frühjahr (28.03.2027): Dienstag 0 Uhr MESZ, also 22:00 UTC.
    expect(ende('2027-03-27T17:00:00Z')).toBe('2027-03-29T22:00:00.000Z');
  });

  it('rechnet den Wochentag nach Berliner Zeit, nicht nach UTC', () => {
    // Sonntag, 23:30 Uhr MEZ = 22:30 UTC (noch Sonntag) → nächster Dienstag.
    expect(ende('2026-11-29T22:30:00Z')).toBe('2026-11-30T23:00:00.000Z');
    // Montag, 00:30 Uhr MEZ = Sonntag 23:30 UTC: Berlin zählt schon Montag → 24-Stunden-Mindestdauer greift.
    expect(ende('2026-11-29T23:30:00Z')).toBe('2026-11-30T23:30:00.000Z');
  });

  it('steht nie kürzer als 24 Stunden und nie vor dem Abpfiff', () => {
    for (const iso of ['2026-11-28T19:30:00Z', '2026-11-30T22:59:00Z', '2026-12-01T10:00:00Z', '2026-12-06T22:59:00Z']) {
      const t = Date.parse(iso);
      expect(sicht.nachlaufEnde(t)).toBeGreaterThanOrEqual(t + 24 * 3600 * 1000);
    }
  });
});

describe('Feed und Manifest', () => {
  const jetzt = new Date('2026-11-30T09:00:00Z');

  it('führt Endstand, Verlegung und nächstes Spiel mit stabilen GUIDs, neueste zuerst', () => {
    db.insert(schema.handball_match_change).values({
      team_id: '96254', match_id: 'm2', kind: 'rescheduled',
      old_starts_at: '2026-12-05T17:00:00.000Z', new_starts_at: '2026-12-06T10:00:00.000Z', detected_at: '2026-11-29T08:00:00.000Z',
    }).run();
    const fertig = spiel();
    const naechstes = spiel({ match_id: 'm2', starts_at: '2026-12-06T10:00:00.000Z', status: 'scheduled', score_home: null, score_away: null, won: null, is_home: false, home_name: 'TV Lechenich', home_id: '5', away_name: 'HSG Wölfe Voreifel', away_id: '96254', url: 'https://www.handball.net/spiele/m2' });
    const xml = feeds.renderFeedXml(mannschaft({ matches: [fertig, naechstes], next_match: naechstes, last_match: fertig }), 'https://todo.test.local/96254/', jetzt);
    expect(xml).toContain('<guid isPermaLink="false">result:m1</guid>');
    expect(xml).toContain('HSG Wölfe Voreifel – HV Erftstadt 30:22 · Sieg');
    expect(xml).toContain('Halbzeit 15:11');
    expect(xml).toMatch(/<guid isPermaLink="false">change:\d+<\/guid>/);
    expect(xml).toContain('Spiel verlegt: HSG Wölfe Voreifel bei TV Lechenich');
    expect(xml).toContain(`fixture:m2:${naechstes.starts_at}`);
    expect(xml).toContain('<atom:link href="https://todo.test.local/96254/feed.xml"');
    // Neueste zuerst: Verlegung (29.11.) vor Endstand (28.11., 19:45 UTC).
    expect(xml.indexOf('change:')).toBeLessThan(xml.indexOf('result:m1'));
  });

  it('maskiert XML-Zeichen und lässt unfertige Spiele aus der Ergebnisliste', () => {
    const xml = feeds.renderFeedXml(mannschaft({
      championship_name: 'A & B <Liga>',
      matches: [spiel({ match_id: 'm9', status: 'scheduled', score_home: null, score_away: null })],
    }), 'https://x.test/', jetzt);
    expect(xml).toContain('A &amp; B &lt;Liga&gt; — Ergebnisse, Termine, Verlegungen');
    expect(xml).not.toContain('result:m9');
  });

  it('hängt (gewertet) an und baut Manifeste mit Mannschaftsname bzw. Seitentitel', () => {
    const xml = feeds.renderFeedXml(mannschaft({ matches: [spiel({ match_id: 'm5', rated: true, status: 'scheduled' })] }), 'https://x.test/', jetzt);
    expect(xml).toContain('· Sieg (gewertet)');
    const m = feeds.renderManifest(mannschaft());
    expect(m).toMatchObject({ name: 'HSG Wölfe Voreifel Herren', short_name: 'Herren', start_url: './', display: 'standalone', lang: 'de' });
    expect(feeds.renderManifest(mannschaft({ championship_name: null })).description).toBe('Spielplan, Ergebnisse, Tabelle');
    const start = feeds.renderStartManifest(mannschaft({ team_id: '96/254' }));
    expect((start.icons as Array<{ src: string }>)[0].src).toBe('./96%2F254/logo-192.png');
    expect(start.scope).toBe('./');
  });
});

describe('Zustellung in Stücken', () => {
  it('schneidet lange Texte an Absätzen, ohne etwas zu verlieren', () => {
    const absatz = 'x'.repeat(30);
    const text = Array.from({ length: 10 }, () => absatz).join('\n\n');
    const teile = senden.stuecke(text, 100);
    expect(teile.length).toBeGreaterThan(1);
    expect(teile.every(t => t.length <= 100)).toBe(true);
    expect(teile.join('').replace(/\n/g, '')).toBe(absatz.repeat(10));
    expect(senden.stuecke('kurz', 100)).toEqual(['kurz']);
  });

  it('schneidet hart, wenn weder Absatz noch Zeile da ist', () => {
    expect(senden.stuecke('a'.repeat(250), 100).map(t => t.length)).toEqual([100, 100, 50]);
  });

  it('schickt Knöpfe nur mit dem letzten Teil und den Effekt nur mit dem ersten', async () => {
    const text = `${'a'.repeat(3000)}\n\n${'b'.repeat(3000)}`;
    const id = await senden.DEFAULT_DEPS.send('42', text, { inline_keyboard: [[{ text: 'Ok', callback_data: 'ok' }]] }, { effectId: 'fest' });
    const nachrichten = aufrufe.filter(a => a.method === 'sendMessage');
    expect(nachrichten).toHaveLength(2);
    expect(nachrichten[0].body.message_effect_id).toBe('fest');
    expect(nachrichten[0].body.reply_markup).toBeUndefined();
    expect(nachrichten[1].body.message_effect_id).toBeUndefined();
    expect(nachrichten[1].body.reply_markup).toBeDefined();
    expect(id).toBe(2);
  });

  it('verschluckt Fehler der Aktivitätsanzeige', async () => {
    const wirft = { send: vi.fn(), chatAction: () => { throw new Error('weg'); } };
    const lehnt = { send: vi.fn(), chatAction: () => Promise.reject(new Error('abgelehnt')) };
    expect(() => senden.zeigeAktivitaet('1', 'typing', wirft)).not.toThrow();
    expect(() => senden.zeigeAktivitaet('1', 'typing', lehnt)).not.toThrow();
    await new Promise(r => setTimeout(r, 0));
    expect(() => senden.zeigeAktivitaet('1', 'typing', { send: vi.fn() })).not.toThrow();
  });

  it('erkennt Meldungen über einen verlorenen Chat', () => {
    expect(senden.CHAT_WEG.test('Forbidden: bot was kicked from the group chat')).toBe(true);
    expect(senden.CHAT_WEG.test('Bad Request: wrong file identifier')).toBe(false);
  });
});

describe('Inline-Modus', () => {
  it('rundet das Ablaufdatum auf die volle Stunde und prüft die Signatur samt Ablauf', () => {
    const jetzt = new Date('2026-11-30T10:17:00Z');
    const url = new URL(inline.inlineBildUrl('tabelle', '96254', jetzt));
    expect(url.pathname).toBe('/inline/tabelle.jpg');
    const exp = url.searchParams.get('exp')!;
    expect(Number(exp) % 3600).toBe(0);
    expect(Number(exp) * 1000).toBe(Date.parse('2026-12-01T11:00:00Z'));
    expect(new URL(inline.inlineBildUrl('tabelle', '96254', jetzt, true)).searchParams.get('vorschau')).toBe('1');
    const t = url.searchParams.get('t')!;
    expect(inline.pruefeInlineSignatur('tabelle', '96254', exp, t, jetzt.getTime())).toBe(true);
    // Andere Art, andere Mannschaft, abgelaufen: alles abgelehnt.
    expect(inline.pruefeInlineSignatur('kader', '96254', exp, t, jetzt.getTime())).toBe(false);
    expect(inline.pruefeInlineSignatur('tabelle', '1', exp, t, jetzt.getTime())).toBe(false);
    expect(inline.pruefeInlineSignatur('tabelle', '96254', exp, t, Number(exp) * 1000 + 1)).toBe(false);
    expect(inline.pruefeInlineSignatur('tabelle', '96254', exp, `${t}x`, jetzt.getTime())).toBe(false);
  });

  it('lehnt ein Ablaufdatum ab, das weiter weg liegt als die Gültigkeit', () => {
    const jetzt = new Date('2026-11-30T10:17:00Z');
    const weit = String(Math.floor(jetzt.getTime() / 1000) + 3 * 24 * 3600);
    expect(inline.pruefeInlineSignatur('tabelle', '96254', weit, inline.inlineSignatur('tabelle', '96254', Number(weit)), jetzt.getTime())).toBe(false);
  });

  it('schickt einem Fremden eine leere Liste mit dem Knopf „Bot starten“ und fragt nicht nach Bildern', async () => {
    const answerInline = vi.fn(async () => undefined);
    await inline.antwortInline({ id: 'q1', from: { id: 777, first_name: 'Fremder' }, query: 'tabelle', offset: '' } as never, { send: vi.fn(), answerInline });
    expect(answerInline).toHaveBeenCalledWith('q1', [], { cacheTime: 300, isPersonal: true, button: { text: 'Bot starten', start_parameter: 'inline' } });
  });

  it('merkt sich, ob der Inline-Modus an ist, und fragt nur einmal', async () => {
    expect(basis.inlineAn).toBeNull();
    await inline.inlineStandErfragen();
    expect(basis.inlineAn).toBe(true);
    await inline.inlineStandErfragen();
    expect(aufrufe.filter(a => a.method === 'getMe')).toHaveLength(1);
  });
});
