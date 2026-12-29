/**
 * Handball-Verfolgung (Wiki „Handball-Verfolgung (handball.net)“): der Job und seine
 * zwei Meldungen.
 *
 * Geprüft wird, was in Betrieb peinlich würde: dass ohne Team-ID nichts
 * abgerufen wird, dass der Tageslauf einmal holt und danach ruht, und dass
 * eine leere Antwort als Ausfall an den Betreiber gemeldet wird.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';

process.env.PUBLIC_URL = 'https://todo.test.local';
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_INVITE_CODE;
delete process.env.TELEGRAM_ADMIN_CHAT_IDS;
delete process.env.TEAM_IDS;
delete process.env.PRIMARY_COLOR; delete process.env.SECONDARY_COLOR; delete process.env.ACCENT_COLOR;
delete process.env.SITE_URL; delete process.env.SITE_ENABLED;

// Logos kommen über safeFetchImage (eigene DNS-Prüfung, nicht fetch) — im Test scheitert es immer, gezählt wird.
const logoAbrufe = vi.hoisted(() => [] as string[]);
vi.mock('../lib/safeFetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/safeFetch')>()),
  safeFetchImage: async (url: string) => { logoAbrufe.push(url); throw new Error('HTTP 404 beim Laden des Bildes'); },
}));

const TEAM = '96254';

let dbRef: typeof import('../db')['db'];
let schemaRef: typeof import('../db/schema');
let mod: typeof import('../lib/handballTeam') & typeof import('../lib/handballStatistik') & typeof import('../lib/handballLogos') & typeof import('../lib/handballZeitzone') & typeof import('../lib/handballNamen') & typeof import('../lib/handballSicht');
let alerts: typeof import('../lib/alerts');
let resetToken: () => void;
const ORIGINAL_FETCH = global.fetch;

const SEITE = '<html><head><meta name="client-token" content="tok.abc"></head></html>';

function antwort(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json' },
  });
}

/** Die Quelle schreibt Ortszeit mit +00:00 — hier also die Berliner Wandzeit erzeugen. */
function quellzeit(ms: number): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).reduce<Record<string, string>>((acc, x) => { acc[x.type] = x.value; return acc; }, {});
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+00:00`;
}

function spiel(over: Record<string, unknown> = {}) {
  return {
    id: 577138,
    round: 4,
    date: quellzeit(Date.now() + 3 * 60 * 60 * 1000),
    status: { id: 2, name: 'Pendiente', is_live: false, is_finished: false },
    phase: { id: 12800, name: 'Kreisoberliga mB', season_id: 2627, competition: { name: 'Kreisoberliga mB', championship: { name: 'B-JUGEND' } } },
    local: { id: 96254, name: 'HSG WÖLFE VOREIFEL' },
    visitor: { id: 96300, name: 'HV ERFTSTADT' },
    result: { local: null, visitor: null },
    field: { name: 'SPORTHALLE HEIMERZHEIM', installation: { address: 'SCHULSTRASSE 1, 53913 SWISTTAL' } },
    ...over,
  };
}

const TABELLE = { data: [
  { position: 1, team: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, played: 3, won: 3, drawn: 0, lost: 0, goals_for: 106, goals_against: 87, goals_diff: 19, points: 6 },
  { position: 2, team: { id: 96300, name: 'HV ERFTSTADT' }, played: 3, won: 2, drawn: 0, lost: 1, goals_for: 80, goals_against: 70, goals_diff: 10, points: 4 },
] };

/** Ein fetch, der Seite, Saison, Spiele und Tabelle bedient und die API-Aufrufe zählt. */
function quelle(spiele: unknown[] = [spiel()]) {
  const f = vi.fn().mockImplementation((url: string) => {
    const u = String(url);
    // Eine zugestellte Meldung: Sonst gälte sie nicht als gemeldet (OBS-2-300).
    if (u.includes('api.telegram.org')) return Promise.resolve(antwort({ ok: true, result: { message_id: 1 } }));
    if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
    if (u.includes('/seasons')) return Promise.resolve(antwort({ data: [{ id: 2627, name: 'Saison 2026/2027', is_active: true }] }));
    if (u.includes('/matches?')) return Promise.resolve(antwort({ data: spiele }));
    if (u.includes('/standings?')) return Promise.resolve(antwort(TABELLE));
    if (u.includes('/roster?')) return Promise.resolve(antwort({ data: [
      { dorsal: '25', rol: { id: 0, name: 'SPIELER' }, user: { id: 'p-lieck', first_name: 'Eskil', last_name: 'Lieck' } },
      { dorsal: null, rol: { id: 1, name: 'TRAINER' }, user: { id: 'p-kalenborn', first_name: 'Frank', last_name: 'Kalenborn' } },
    ] }));
    return Promise.resolve(antwort({ error: 'nope' }, 404));
  });
  global.fetch = f as unknown as typeof fetch;
  return f;
}

function apiAufrufe(f: ReturnType<typeof vi.fn>): number {
  return f.mock.calls.filter(c => String(c[0]).includes('/api/new/')).length;
}

function trageTeamEin(ids = TEAM) {
  process.env.TEAM_IDS = ids;
}

function erlaube(): void {
  process.env.TELEGRAM_BOT_TOKEN = '123:test';
  process.env.TELEGRAM_ADMIN_CHAT_IDS = '4711';
}

function legeSpiel(over: Partial<Record<string, unknown>> = {}) {
  const startsAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  dbRef.insert(schemaRef.handball_team_match).values({
    id: `${TEAM}:m1`, team_id: TEAM, match_id: 'm1', season_id: 2627,
    starts_at: startsAt, status: 'scheduled', status_name: 'Pendiente', round: 4, phase_id: 12800,
    competition_name: 'Kreisoberliga mB', championship_name: 'B-Jugend',
    home_id: TEAM, home_name: 'HSG Wölfe Voreifel', away_id: '96300', away_name: 'HV Erftstadt',
    score_home: null, score_away: null, venue_name: 'Sporthalle Heimerzheim', venue_address: 'Schulstrasse 1',
    notified_upcoming: false, notified_result: false, updated_at: new Date().toISOString(),
    ...over,
  } as never).run();
}

beforeAll(async () => {
  const { runMigrations } = await import('../db/migrate');
  const { db } = await import('../db');
  const schema = await import('../db/schema');
  const { __resetHandballTokenForTests } = await import('../lib/handballNetClient');
  mod = { ...(await import('../lib/handballTeam')), ...(await import('../lib/handballStatistik')), ...(await import('../lib/handballLogos')), ...(await import('../lib/handballZeitzone')), ...(await import('../lib/handballNamen')), ...(await import('../lib/handballSicht')) };
  alerts = await import('../lib/alerts');
  runMigrations();
  dbRef = db;
  schemaRef = schema;
  resetToken = __resetHandballTokenForTests;
});

afterAll(() => {
  global.fetch = ORIGINAL_FETCH;
});

beforeEach(() => {
  resetToken();
  mod.__resetHandballBackoffForTests();
  // Kein echtes Netz im Test: Ein Abruf, den kein Test vorsieht, scheitert sofort statt
  // je nach Umgebung bei handball.net zu landen (in CI langsam bis zum Timeout).
  global.fetch = vi.fn().mockRejectedValue(new Error('Kein Netz im Test')) as unknown as typeof fetch;
  dbRef.delete(schemaRef.handball_team_match).run();
  dbRef.delete(schemaRef.handball_standings).run();
  dbRef.delete(schemaRef.handball_roster).run();
  dbRef.delete(schemaRef.handball_match_player).run();
  dbRef.delete(schemaRef.handball_match_change).run();
  dbRef.delete(schemaRef.handball_team_logo).run();
  delete process.env.TEAM_IDS;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_ADMIN_CHAT_IDS;
  alerts.__resetAlertsForTests();
});

describe('Konfiguration', () => {
  it('liest Team-IDs in jeder üblichen Schreibweise', async () => {
    const { parseTeamIds } = await import('../config');
    expect(parseTeamIds('96254')).toEqual(['96254']);
    expect(parseTeamIds('96254, 96301\n96254')).toEqual(['96254', '96301']);
    expect(parseTeamIds('/team/96254')).toEqual([]);
    expect(parseTeamIds(undefined)).toEqual([]);
  });

  it('ruft ohne Mannschaft gar nichts ab', async () => {
    const f = quelle();
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('not_configured');
    expect(f).not.toHaveBeenCalled();
    expect(mod.handballOverview().configured).toBe(false);
  });
});

describe('Tageslauf', () => {
  it('holt Saison, Spielplan und Tabelle — und danach am selben Tag nichts mehr', async () => {
    trageTeamEin();
    const f = quelle();
    const erster = await mod.syncHandballTeams();
    expect(erster.status).toBe('ok');
    // Saison + Spiele + Tabelle + Kader + Spielplan des nächsten Gegners (§7.5).
    expect(apiAufrufe(f)).toBe(5);
    expect(mod.opponentFormFor('96300')?.matches).toHaveLength(1);
    expect(mod.rosterFor(TEAM).map(r => `${r.number ?? '-'} ${r.name} ${r.role}`)).toEqual(['25 Eskil Lieck player', '- Frank Kalenborn staff']);

    const sicht = mod.handballOverview();
    expect(sicht.configured).toBe(true);
    expect(sicht.teams[0].name).toBe('HSG Wölfe Voreifel');
    expect(sicht.teams[0].next_match?.venue_name).toBe('Sporthalle Heimerzheim');
    expect(sicht.teams[0].standings[0].rows[0].teamName).toBe('HSG Wölfe Voreifel');

    f.mockClear();
    const zweiter = await mod.syncHandballTeams();
    expect(zweiter.status).toBe('ok');
    expect(apiAufrufe(f)).toBe(0);
  });

  it('zählt ics_sequence hoch, wenn sich Halle oder Status ändern — sonst nicht (COM-3-103)', async () => {
    trageTeamEin();
    const date = quellzeit(Date.now() + 72 * 3600_000);
    const nummer = async (over: Record<string, unknown>) => {
      quelle([spiel({ date, ...over })]);
      await mod.syncHandballTeams(true);
      return dbRef.select().from(schemaRef.handball_team_match).all()[0].ics_sequence;
    };
    expect(await nummer({})).toBe(0);
    expect(await nummer({})).toBe(0);
    const halle = { field: { name: 'ANDERE HALLE', installation: { address: 'WEG 2' } } };
    expect(await nummer(halle)).toBe(1);
    expect(await nummer({ ...halle, result: { local: 1, visitor: 0 } })).toBe(1);
  });

  it('holt eine später eingetragene Mannschaft noch am selben Tag', async () => {
    trageTeamEin();
    quelle();
    await mod.syncHandballTeams();

    trageTeamEin(`${TEAM},75796`);
    const f = quelle([spiel({ id: 600001, local: { id: 75796, name: 'HSG WÖLFE VOREIFEL II' } })]);
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('ok');
    const teams = f.mock.calls.map(c => String(c[0])).filter(u => u.includes('/matches?')).map(u => new URL(u).searchParams.get('team_id'));
    // Nur die neue Mannschaft und der Spielplan ihres Gegners — die erste ruht.
    expect(teams).toEqual(['75796', '96300']);
    expect(mod.handballOverview().teams.find(t => t.team_id === '75796')?.next_match).toBeTruthy();
  });

  it('fragt keinen Spielplan für einen Gegner ohne ID ab (Testspiel)', async () => {
    trageTeamEin();
    const f = quelle([spiel({ visitor: { id: 0, name: 'GASTMANNSCHAFT' } })]);
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    expect(f.mock.calls.map(c => String(c[0])).filter(u => u.includes('team_id=0&'))).toEqual([]);
  });

  it('holt die übrigen Mannschaften, wenn eine Team-ID nichts liefert', async () => {
    trageTeamEin(`11111,${TEAM}`);
    const sonst = quelle().getMockImplementation()!;
    const f = vi.fn().mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/matches?') && u.includes('team_id=11111')) return Promise.resolve(antwort({ data: [] }));
      return sonst(url);
    });
    global.fetch = f as unknown as typeof fetch;
    erlaube();
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('ok');
    expect(r.detail).toContain('11111');
    expect(mod.getHandballHealth().lastError).toContain('11111');
    expect(mod.handballOverview().teams.find(t => t.team_id === TEAM)?.next_match).toBeTruthy();
    // ARC-2-102: Die leere Mannschaft ruht, statt in jedem Takt den ganzen Lauf aufzuhalten.
    const abrufe = () => f.mock.calls.filter(c => String(c[0]).includes('team_id=11111')).length;
    const nachErstem = abrufe();
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    expect(abrufe()).toBe(nachErstem);
    // Gemeldet wird sie einmal, auch wenn sie beim nächsten Nachfragen noch leer ist.
    const meldungen = () => f.mock.calls.filter(c => String(c[0]).includes('api.telegram.org')).length;
    await mod.syncHandballTeams(true);
    expect(meldungen()).toBe(1);
    // Eine geänderte Mannschaftsliste fragt sofort wieder.
    mod.abrufsperrenAufheben();
    const vorher = abrufe();
    await mod.syncHandballTeams();
    expect(abrufe()).toBeGreaterThan(vorher);
  });

  it('hält den Live-Takt, während eine andere Mannschaft keinen Spielplan hat (ARC-2-102)', async () => {
    trageTeamEin(`11111,${TEAM}`);
    legeSpiel({ starts_at: new Date(Date.now() - 10 * 60 * 1000).toISOString() });
    const sonst = quelle([spiel({ id: 'm1', date: quellzeit(Date.now() - 10 * 60 * 1000), status: { id: 3, name: 'En juego', is_live: true, is_finished: false }, result: { local: 4, visitor: 3 } })]).getMockImplementation()!;
    global.fetch = vi.fn().mockImplementation((url: string) => (String(url).includes('team_id=11111') ? Promise.resolve(antwort({ data: [] })) : sonst(url))) as unknown as typeof fetch;
    process.env.SYNC_LIVE_INTERVAL_MS = '60000';
    try {
      expect((await mod.syncHandballTeams()).status).toBe('ok');
      expect(mod.naechsterAbstandMs()).toBe(60_000);
      expect(dbRef.select().from(schemaRef.handball_team_match).all().find(z => z.match_id === 'm1')!.score_home).toBe(4);
    } finally {
      delete process.env.SYNC_LIVE_INTERVAL_MS;
    }
  });

  it.each([['eine von zweien', `11111,${TEAM}`], ['die einzige Mannschaft', '11111']])('fasst ein Spiel der alten Saison nach, solange die neue noch leer ist: %s', async (_name, ids) => {
    trageTeamEin(ids);
    const anwurf = Date.now() - 100 * 60 * 1000;
    legeSpiel({ id: '11111:alt', team_id: '11111', match_id: 'alt', season_id: 2526, starts_at: new Date(anwurf).toISOString(), updated_at: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString() });
    let stand = 10;
    const sonst = quelle([spiel()]).getMockImplementation()!;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      const u = String(url);
      if (!u.includes('/matches') || !u.includes('team_id=11111')) return sonst(url);
      return Promise.resolve(antwort({ data: u.includes('2526') ? [spiel({ id: 'alt', phase: { ...spiel().phase, season_id: 2526 }, date: quellzeit(anwurf), status: { id: 3, name: 'En juego', is_live: true, is_finished: false }, result: { local: stand, visitor: 3 } })] : [] }));
    }) as unknown as typeof fetch;
    const tore = () => dbRef.select().from(schemaRef.handball_team_match).all().find(z => z.match_id === 'alt')!.score_home;
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    expect(tore()).toBe(10);
    // Auch im nächsten Takt, während die Pause der leeren neuen Saison läuft.
    stand = 11;
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    expect(tore()).toBe(11);
    // Der Hinweis auf den fehlenden Spielplan bleibt.
    expect(mod.getHandballHealth().lastError).toContain('11111');
  });

  it.each([['eine von zweien', `11111,${TEAM}`], ['alle Mannschaften', '11111']])('nennt den Stand nicht veraltet, solange die neue Saison noch keinen Spielplan hat (UXA-3-209): %s', async (_name, ids) => {
    const { standHinweisHtml } = await import('../lib/handballSiteBasis');
    trageTeamEin(ids);
    const alt = new Date(Date.now() - 48 * 3600_000).toISOString();
    legeSpiel({ id: '11111:alt', team_id: '11111', match_id: 'alt', season_id: 2526, home_id: '11111', status: 'finished', score_home: 20, score_away: 18, starts_at: alt, updated_at: alt });
    const hinweis = (now = new Date()) => standHinweisHtml(mod.handballOverview().teams.filter(t => t.team_id === '11111'), now);
    // Vor der ersten Antwort ist offen, ob ein Abruf ausgefallen ist. Der Text behauptet keine neuen Termine.
    expect(hinweis()).toContain('Letzter Stand:');
    expect(hinweis()).toContain('Ob es schon neue Termine gibt, steht auf');
    const sonst = quelle().getMockImplementation()!;
    global.fetch = vi.fn().mockImplementation((url: string) => (String(url).includes('/matches?') && String(url).includes('team_id=11111') ? Promise.resolve(antwort({ data: [] })) : sonst(url))) as unknown as typeof fetch;
    await mod.syncHandballTeams();
    expect(hinweis()).toBe('');
    // Antwortet die Quelle danach 36 Stunden lang nicht mehr, ist die Auskunft selbst veraltet.
    expect(hinweis(new Date(Date.now() + 37 * 3600_000))).toContain('Letzter Stand:');
    // Ein noch angesetztes Spiel kann verlegt worden sein: Dann bleibt der Hinweis.
    legeSpiel({ id: '11111:nachholspiel', team_id: '11111', match_id: 'nachholspiel', season_id: 2526, home_id: '11111', starts_at: new Date(Date.now() + 72 * 3600_000).toISOString(), updated_at: alt });
    expect(hinweis()).toContain('Eine Verlegung seitdem kann hier fehlen');
  });

  it('nennt den Stand weiter veraltet, wenn die laufende Saison plötzlich leer kommt (UXA-3-209)', async () => {
    const { standHinweisHtml } = await import('../lib/handballSiteBasis');
    trageTeamEin();
    const alt = new Date(Date.now() - 48 * 3600_000).toISOString();
    legeSpiel({ status: 'finished', score_home: 20, score_away: 18, starts_at: alt, updated_at: alt });
    quelle([]);
    await mod.syncHandballTeams();
    expect(standHinweisHtml(mod.handballOverview().teams, new Date())).toContain('Letzter Stand:');
  });

  it('nennt bei geändertem Aufbau die Ursache statt „kein Spielplan“', async () => {
    trageTeamEin(`11111,${TEAM}`);
    const sonst = quelle([spiel()]).getMockImplementation()!;
    global.fetch = vi.fn().mockImplementation((url: string) => (String(url).includes('team_id=11111') ? Promise.resolve(antwort({ data: [{ id: 'x' }] })) : sonst(url))) as unknown as typeof fetch;
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('auth_error');
    expect(r.detail).toContain('nicht den erwarteten Aufbau');
    // Die andere Mannschaft wurde trotzdem geholt.
    expect(mod.handballOverview().teams.find(t => t.team_id === TEAM)?.next_match).toBeTruthy();
  });

  it('nennt den Aufbaufehler auch, wenn die andere Mannschaft gerade leer ist', async () => {
    trageTeamEin(`11111,${TEAM}`);
    const sonst = quelle([]).getMockImplementation()!;
    let kaputt = false;
    const voll = quelle([spiel()]).getMockImplementation()!;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes('team_id=11111')) return Promise.resolve(antwort({ data: kaputt ? [{ id: 'x' }] : [] }));
      return kaputt ? sonst(url) : voll(url);
    }) as unknown as typeof fetch;
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    kaputt = true;
    expect((await mod.syncHandballTeams(true)).detail).toContain('nicht den erwarteten Aufbau');
  });

  it('wertet es als Ausfall, wenn keine einzige Mannschaft Spiele hat', async () => {
    trageTeamEin(`11111,${TEAM}`);
    quelle([]);
    expect((await mod.syncHandballTeams()).status).toBe('auth_error');
    expect(mod.naechsterAbstandMs()).toBeGreaterThan(29 * 60 * 1000);
  });

  it('fasst am Spieltag nach und holt nach dem Abpfiff die Tabelle einmal neu', async () => {
    trageTeamEin();
    // Der Tageslauf gilt als erledigt (Zeile von heute); das Spiel lief vor einer Stunde an.
    legeSpiel({ starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    const f = quelle([spiel({
      id: 'm1',
      date: quellzeit(Date.now() - 60 * 60 * 1000),
      status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true },
      result: { local: 31, visitor: 25 },
    })]);
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('ok');
    // Spiele + Tabelle, keine Saison.
    expect(apiAufrufe(f)).toBe(2);
    const zeile = dbRef.select().from(schemaRef.handball_team_match).all()[0];
    expect(zeile.status).toBe('finished');
    expect(zeile.score_home).toBe(31);
  });

  it('fasst nach einem Saisonwechsel in der Saison des laufenden Spiels nach, nicht in der alten', async () => {
    trageTeamEin();
    // ARC-2-002: Die Zeile der Vorsaison liegt im Index vorn — sie darf die Saison nicht bestimmen.
    legeSpiel({ id: `${TEAM}:alt`, match_id: 'alt', season_id: 2526, starts_at: new Date(Date.now() - 300 * 24 * 3600 * 1000).toISOString(), status: 'finished', status_name: 'Finalizado' });
    legeSpiel({ starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    const f = quelle([spiel({
      id: 'm1',
      date: quellzeit(Date.now() - 60 * 60 * 1000),
      status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true },
      result: { local: 31, visitor: 25 },
    })]);
    await mod.syncHandballTeams();
    const spielplaene = f.mock.calls.map(c => String(c[0])).filter(u => u.includes('/matches?'));
    expect(spielplaene).toHaveLength(1);
    expect(spielplaene[0]).toContain('season_id=2627');
  });

  it('zeigt in der Übersicht nur die laufende Saison — die alte bleibt in der Datenbank (PRF-3-003)', () => {
    trageTeamEin();
    legeSpiel({ id: `${TEAM}:alt`, match_id: 'alt', season_id: 2526, starts_at: new Date(Date.now() - 300 * 24 * 3600 * 1000).toISOString(), status: 'finished', status_name: 'Finalizado', competition_name: 'Kreisliga mB (alt)', phase_id: 11111 });
    legeSpiel();
    const team = mod.handballOverview().teams[0];
    expect(team.matches.map(m => m.match_id)).toEqual(['m1']);
    expect(team.matches.every(m => m.season_id === 2627)).toBe(true);
    expect(dbRef.select().from(schemaRef.handball_team_match).all()).toHaveLength(2);
  });

  it('fragt während des Spiels erst im Live-Takt nach — sonst erst 45 Minuten nach Anwurf', async () => {
    trageTeamEin();
    legeSpiel({ starts_at: new Date(Date.now() - 10 * 60 * 1000).toISOString() });
    const f = quelle([spiel({ id: 'm1', date: quellzeit(Date.now() - 10 * 60 * 1000), status: { id: 3, name: 'En juego', is_live: true, is_finished: false }, result: { local: 4, visitor: 3 } })]);
    process.env.SYNC_LIVE_INTERVAL_MS = '0';
    await mod.syncHandballTeams();
    expect(apiAufrufe(f)).toBe(0);
    process.env.SYNC_LIVE_INTERVAL_MS = '60000';
    try {
      await mod.syncHandballTeams();
      expect(apiAufrufe(f)).toBeGreaterThan(0);
      const zeile = dbRef.select().from(schemaRef.handball_team_match).all()[0];
      expect(zeile.status).toBe('live');
      expect(zeile.score_home).toBe(4);
    } finally {
      delete process.env.SYNC_LIVE_INTERVAL_MS;
    }
  });

  it('fragt nach einem 403 eine halbe Stunde lang nicht nach — außer von Hand (PRF-2-006)', async () => {
    trageTeamEin();
    const f = quelle([]);
    const erster = await mod.syncHandballTeams();
    expect(erster.status).toBe('auth_error');
    const nachErstem = apiAufrufe(f);
    expect(nachErstem).toBeGreaterThan(0);
    // Der nächste Takt — auch im Live-Fenster — geht nicht nach draußen und meldet den Fehler weiter.
    const zweiter = await mod.syncHandballTeams();
    expect(zweiter.status).toBe('auth_error');
    expect(zweiter.detail).toMatch(/^Pause nach Fehler, noch 30 min/);
    expect(apiAufrufe(f)).toBe(nachErstem);
    // Der Takt plant den nächsten Lauf erst nach dem Backoff.
    expect(mod.naechsterAbstandMs()).toBeGreaterThan(29 * 60 * 1000);
    // Ein Lauf von Hand (Knopf der Einstellungsseite) fragt trotzdem.
    await mod.syncHandballTeams(true);
    expect(apiAufrufe(f)).toBeGreaterThan(nachErstem);
  });

  it('staffelt die Pause nach vorübergehenden Fehlern: 1, 2, 5, dann 10 Minuten', async () => {
    trageTeamEin();
    const f = vi.fn().mockImplementation((url: string) => Promise.resolve(String(url).includes('/api/new/') ? antwort({ error: 'kaputt' }, 503) : antwort(SEITE)));
    global.fetch = f as unknown as typeof fetch;
    const minuten: number[] = [];
    for (let i = 0; i < 5; i++) {
      // Von Hand, damit der Lauf trotz Pause nach draußen geht — die Pause selbst wird trotzdem gesetzt.
      const r = await mod.syncHandballTeams(true);
      expect(r.status).toBe('transient_error');
      minuten.push(Math.round(mod.naechsterAbstandMs() / 60_000));
    }
    // Ohne Spiel in Reichweite gilt mindestens der normale Takt (15 min); die Pause steht in `detail`.
    expect(minuten).toEqual([15, 15, 15, 15, 15]);
    const pause = await mod.syncHandballTeams();
    expect(pause.detail).toMatch(/^Pause nach Fehler, noch 10 min/);
    mod.__resetHandballBackoffForTests();
    await mod.syncHandballTeams(true);
    expect((await mod.syncHandballTeams()).detail).toMatch(/^Pause nach Fehler, noch 1 min/);
    await mod.syncHandballTeams(true);
    expect((await mod.syncHandballTeams()).detail).toMatch(/^Pause nach Fehler, noch 2 min/);
  });

  it('holt die übrigen Mannschaften, wenn der Abruf einer scheitert', async () => {
    trageTeamEin(`${TEAM},75796`);
    const f = vi.fn().mockImplementation((url: string) => {
      const u = String(url);
      if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
      if (u.includes('/seasons')) return Promise.resolve(antwort({ data: [{ id: 2627, name: 'Saison 2026/2027', is_active: true }] }));
      // Die erste Mannschaft trifft einen Ausfall, die zweite bekommt ihren Spielplan.
      if (u.includes('/matches?') && u.includes(TEAM)) return Promise.resolve(antwort({ error: 'kaputt' }, 503));
      if (u.includes('/matches?')) return Promise.resolve(antwort({ data: [spiel()] }));
      if (u.includes('/standings?')) return Promise.resolve(antwort(TABELLE));
      return Promise.resolve(antwort({ data: [] }));
    });
    global.fetch = f as unknown as typeof fetch;
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('transient_error');
    const zeilen = dbRef.select().from(schemaRef.handball_team_match).all();
    expect(zeilen.some(z => z.team_id === '75796')).toBe(true);
    expect(zeilen.some(z => z.team_id === TEAM)).toBe(false);
  });

  it('wählt den Live-Takt nur, solange ein Spiel läuft oder gleich beginnt', () => {
    trageTeamEin();
    process.env.SYNC_LIVE_INTERVAL_MS = '0';
    expect(mod.naechsterAbstandMs()).toBe(15 * 60 * 1000);
    process.env.SYNC_LIVE_INTERVAL_MS = '60000';
    try {
      // Kein Spiel in Reichweite: der normale Takt.
      legeSpiel({ starts_at: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString() });
      expect(mod.naechsterAbstandMs()).toBe(15 * 60 * 1000);
      dbRef.delete(schemaRef.handball_team_match).run();
      // In drei Minuten Anwurf: Live-Takt. Und Zehntausend Millisekunden werden auf 20 Sekunden angehoben.
      legeSpiel({ starts_at: new Date(Date.now() + 3 * 60 * 1000).toISOString() });
      expect(mod.naechsterAbstandMs()).toBe(60 * 1000);
      process.env.SYNC_LIVE_INTERVAL_MS = '10000';
      expect(mod.naechsterAbstandMs()).toBe(20 * 1000);
      // Drei Stunden nach Anwurf und noch nicht beendet: zurück zum normalen Takt.
      dbRef.delete(schemaRef.handball_team_match).run();
      legeSpiel({ starts_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString() });
      expect(mod.naechsterAbstandMs()).toBe(15 * 60 * 1000);
    } finally {
      delete process.env.SYNC_LIVE_INTERVAL_MS;
    }
  });

  it('holt die Tabelle einer gemeinsamen Staffel nur einmal', async () => {
    trageTeamEin('96254,96300');
    const f = quelle([spiel()]);
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('ok');
    expect(f.mock.calls.filter(c => String(c[0]).includes('/standings?'))).toHaveLength(1);
    // Beide Mannschaften haben ihre Spiele bekommen.
    expect(new Set(dbRef.select().from(schemaRef.handball_team_match).all().map(z => z.team_id))).toEqual(new Set(['96254', '96300']));
  });

  it('fasst gleichzeitige Abrufe desselben Pfads zu einem zusammen', async () => {
    const f = quelle();
    const client = await import('../lib/handballNetClient');
    const [a, b] = await Promise.all([client.fetchActiveSeason(), client.fetchActiveSeason()]);
    expect(a).toEqual(b);
    expect(f.mock.calls.filter(c => String(c[0]).includes('/seasons'))).toHaveLength(1);
    // Danach ist der Pfad wieder frei: ein neuer Aufruf geht neu raus.
    await client.fetchActiveSeason();
    expect(f.mock.calls.filter(c => String(c[0]).includes('/seasons'))).toHaveLength(2);
  });

  it('meldet null Spiele als Ausfall — nicht als spielfreie Saison', async () => {
    trageTeamEin();
    erlaube();
    const f = quelle([]);
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('auth_error');
    // Die Meldung geht an die Admin-Chats des Bots: ein sendMessage an Telegram.
    const telegram = f.mock.calls.filter(c => String(c[0]).includes('api.telegram.org')).map(c => JSON.parse(String((c[1] as { body: string }).body)) as { chat_id: string; text: string });
    expect(telegram).toHaveLength(1);
    expect(telegram[0].chat_id).toBe('4711');
    expect(telegram[0].text).toContain('Zugangsfehler');
    // Derselbe Fehler noch einmal: keine zweite Meldung.
    await mod.syncHandballTeams(true);
    expect(f.mock.calls.filter(c => String(c[0]).includes('api.telegram.org'))).toHaveLength(1);
  });
});

describe('Meldungen an den Betreiber', () => {
  /** Die an Telegram geschickten Texte; `geht` schaltet den Versand ab und an. */
  function telegram(geht: () => boolean = () => true) {
    const texte: string[] = [];
    let versuche = 0;
    global.fetch = vi.fn().mockImplementation((url: string, init?: { body?: string }) => {
      const u = String(url);
      if (u.includes('api.telegram.org')) {
        versuche++;
        if (!geht()) return Promise.reject(new Error('Netz weg'));
        texte.push((JSON.parse(init!.body!) as { text: string }).text);
        return Promise.resolve(antwort({ ok: true, result: { message_id: 1 } }));
      }
      return Promise.resolve(String(u).includes('/api/new/') ? antwort({ error: 'kaputt' }, 503) : antwort(SEITE));
    }) as unknown as typeof fetch;
    return { texte, versuche: () => versuche };
  }

  it('wiederholt eine Meldung, die niemanden erreicht hat (OBS-2-300)', async () => {
    erlaube();
    let geht = false;
    const t = telegram(() => geht);
    expect(await alerts.meldeBetreiber('k', 'Titel', 'Text')).toBe(false);
    geht = true;
    expect(await alerts.meldeBetreiber('k', 'Titel', 'Text')).toBe(true);
    expect(await alerts.meldeBetreiber('k', 'Titel', 'Text')).toBe(false);
    expect(t.texte).toHaveLength(1);
  });

  it('merkt sich ohne Admin-Chat nichts (OBS-2-300)', async () => {
    const t = telegram();
    expect(await alerts.meldeBetreiber('k', 'Titel', 'Text')).toBe(false);
    erlaube();
    expect(await alerts.meldeBetreiber('k', 'Titel', 'Text')).toBe(true);
    expect(t.texte).toHaveLength(1);
  });

  it('sendet bei gleichzeitigen Aufrufen nur einmal', async () => {
    erlaube();
    const t = telegram();
    await Promise.all([alerts.meldeBetreiber('k', 'Titel', 'Text'), alerts.meldeBetreiber('k', 'Titel', 'Text')]);
    expect(t.versuche()).toBe(1);
  });

  it('meldet einen anhaltenden Ausfall einmal und nach einem Erfolg wieder (OBS-2-301)', async () => {
    trageTeamEin();
    erlaube();
    const t = telegram();
    for (let i = 0; i < 5; i++) expect((await mod.syncHandballTeams(true)).status).toBe('transient_error');
    await vi.waitFor(() => expect(t.texte).toHaveLength(1));
    expect(t.texte[0]).toContain('Vorübergehender Fehler:');
    quelle();
    expect((await mod.syncHandballTeams(true)).status).toBe('ok');
    const danach = telegram();
    for (let i = 0; i < 5; i++) await mod.syncHandballTeams(true);
    await vi.waitFor(() => expect(danach.texte).toHaveLength(1));
  });
});

describe('Unvollständiger Tageslauf (OBS-3-106)', () => {
  /** Wie `quelle`, aber Tabelle und Kader sind schaltbar; zählt die Abrufe je Teil. */
  function schaltbar(stand: { tabelle: number; kader: number; spiele: unknown[]; tabellenBody?: unknown }) {
    const zahl = { tabelle: 0, kader: 0, spiele: 0 };
    global.fetch = vi.fn().mockImplementation((url: string) => {
      const u = String(url);
      if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
      if (u.includes('/seasons')) return Promise.resolve(antwort({ data: [{ id: 2627, name: 'S', is_active: true }] }));
      if (u.includes('/matches?')) { zahl.spiele++; return Promise.resolve(antwort({ data: stand.spiele })); }
      if (u.includes('/standings?')) { zahl.tabelle++; return Promise.resolve(antwort(stand.tabellenBody ?? TABELLE, stand.tabelle)); }
      if (u.includes('/roster?')) { zahl.kader++; return Promise.resolve(antwort({ data: [{ dorsal: '25', rol: { id: 0 }, user: { id: 'p1', first_name: 'A', last_name: 'B' } }] }, stand.kader)); }
      return Promise.resolve(antwort({ data: [] }));
    }) as unknown as typeof fetch;
    return zahl;
  }
  // Mittags, damit kein Sprung über Mitternacht einen neuen Tageslauf auslöst.
  const mittag = new Date(); mittag.setUTCHours(10, 0, 0, 0);
  const uhr = (min: number) => { vi.setSystemTime(mittag.getTime() + min * 60_000); };
  const tabellen = () => dbRef.select().from(schemaRef.handball_standings).all().length;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); uhr(0); });
  afterEach(() => { vi.useRealTimers(); });

  it('holt Tabelle, Kader und Gegner nach, wenn nur die Tabelle scheitert', async () => {
    trageTeamEin();
    const stand = { tabelle: 503, kader: 200, spiele: [spiel({ date: quellzeit(mittag.getTime() + 8 * 3600_000) })] };
    const zahl = schaltbar(stand);
    expect((await mod.syncHandballTeams()).status).toBe('transient_error');
    expect(zahl.kader).toBe(0);
    stand.tabelle = 200;
    uhr(20);
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    expect(tabellen()).toBe(1);
    expect(zahl.kader).toBe(1);
    expect(mod.opponentFormFor('96300')).toBeTruthy();
    const bisher = { ...zahl };
    uhr(40);
    await mod.syncHandballTeams();
    expect(zahl).toEqual(bisher);
  });

  it('versucht auch den Spielplan des Gegners höchstens sechsmal (ARC-3-329)', async () => {
    trageTeamEin();
    const zahl = schaltbar({ tabelle: 200, kader: 200, spiele: [spiel({ date: quellzeit(mittag.getTime() + 30 * 3600_000) })] });
    const davor = vi.mocked(global.fetch).getMockImplementation()!;
    let gegner = 0;
    vi.mocked(global.fetch).mockImplementation((url, init) => {
      if (!String(url).includes('/matches?team_id=96300')) return davor(url, init);
      gegner++;
      return Promise.resolve(antwort({ error: 'weg' }, 503));
    });
    await mod.syncHandballTeams();
    for (let min = 10; min < 600; min += 10) { uhr(min); await mod.syncHandballTeams(); }
    expect(zahl.tabelle).toBe(1);
    expect(gegner).toBe(6);
  });

  it('versucht es höchstens sechsmal und nennt die fehlende Tabelle im Betriebsstand', async () => {
    trageTeamEin();
    const zahl = schaltbar({ tabelle: 503, kader: 200, spiele: [spiel({ date: quellzeit(mittag.getTime() + 30 * 3600_000) })] });
    await mod.syncHandballTeams();
    for (let min = 10; min < 600; min += 10) { uhr(min); expect((await mod.syncHandballTeams()).status).toBe('ok'); }
    expect(zahl.tabelle).toBe(6);
    expect(mod.getHandballHealth().lastError).toContain('Tabelle nicht aktuell');
  });

  it('holt die Tabelle nach dem Endstand, bis das Spiel darin steht', async () => {
    trageTeamEin();
    legeSpiel({ id: `${TEAM}:577138`, match_id: '577138', starts_at: new Date(mittag.getTime() - 60 * 60_000).toISOString(), updated_at: mittag.toISOString() });
    const zeile = (played: number) => ({ data: [{ position: 1, team: { id: 96254, name: 'X' }, played, won: played, drawn: 0, lost: 0, goals_for: 1, goals_against: 0, goals_diff: 1, points: 2 * played }] });
    const stand = { tabelle: 200, kader: 200, tabellenBody: zeile(0) as unknown, spiele: [spiel({ date: quellzeit(mittag.getTime() - 60 * 60_000), status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true }, result: { local: 31, visitor: 25 } })] };
    const zahl = schaltbar(stand);
    await mod.syncHandballTeams();
    expect(zahl.tabelle).toBe(1);
    uhr(2); await mod.syncHandballTeams();
    expect(zahl.tabelle).toBe(1);
    stand.tabellenBody = zeile(1);
    uhr(6); await mod.syncHandballTeams();
    expect(zahl.tabelle).toBe(2);
    uhr(60); await mod.syncHandballTeams();
    expect(zahl.tabelle).toBe(2);
    expect(mod.handballOverview().teams[0].standings[0].rows[0].played).toBe(1);
  });

  it('erkennt eine Tabelle von gestern auch nach einem Neustart', async () => {
    trageTeamEin();
    legeSpiel({ updated_at: mittag.toISOString(), starts_at: new Date(mittag.getTime() + 30 * 3600_000).toISOString() });
    dbRef.insert(schemaRef.handball_standings).values({ phase_id: 12800, season_id: 2627, competition_name: 'K', payload: '[]', fetched_at: new Date(mittag.getTime() - 24 * 3600_000).toISOString() }).run();
    const zahl = schaltbar({ tabelle: 200, kader: 200, spiele: [spiel()] });
    await mod.syncHandballTeams();
    await mod.syncHandballTeams();
    expect(zahl).toEqual({ tabelle: 1, kader: 0, spiele: 0 });
  });
});

describe('Mehrere Staffeln einer Mannschaft (OBS-3-106)', () => {
  const mittag = new Date(); mittag.setUTCHours(10, 0, 0, 0);
  /** Zwei Staffeln; `antworten` liefert je Staffel die Tabellenantwort. */
  function zweiStaffeln(antworten: Record<string, () => Response>) {
    const zahl: Record<string, number> = {};
    const zwei = spiel({ id: 2, date: quellzeit(mittag.getTime() + 60 * 3600_000) }) as Record<string, unknown>;
    const spiele = [spiel({ id: 1, date: quellzeit(mittag.getTime() + 30 * 3600_000) }), JSON.parse(JSON.stringify(zwei).replaceAll('12800', '12801')) as unknown];
    global.fetch = vi.fn().mockImplementation((url: string) => {
      const u = String(url);
      if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
      if (u.includes('/seasons')) return Promise.resolve(antwort({ data: [{ id: 2627, name: 'S', is_active: true }] }));
      if (u.includes('/matches?')) return Promise.resolve(antwort({ data: spiele }));
      const staffel = u.includes('/standings?') ? Object.keys(antworten).find(k => u.includes(k)) : undefined;
      if (staffel) { zahl[staffel] = (zahl[staffel] ?? 0) + 1; return Promise.resolve(antworten[staffel]!()); }
      return Promise.resolve(antwort({ data: [] }));
    }) as unknown as typeof fetch;
    return zahl;
  }
  const uhr = (min: number) => { vi.setSystemTime(mittag.getTime() + min * 60_000); };
  beforeEach(() => { trageTeamEin(); vi.useFakeTimers({ toFake: ['Date'] }); uhr(0); });
  afterEach(() => { vi.useRealTimers(); });

  it('holt die zweite Tabelle auch, wenn die erste scheitert', async () => {
    const zahl = zweiStaffeln({ 12800: () => antwort(TABELLE, 503) as Response, 12801: () => antwort(TABELLE) as Response });
    await mod.syncHandballTeams();
    uhr(20); await mod.syncHandballTeams();
    expect(zahl['12801']).toBe(1);
    expect(dbRef.select().from(schemaRef.handball_standings).all().map(s => s.phase_id)).toEqual([12801]);
  });

  it('lässt eine Staffel mit 404 den Lauf nicht aufhalten, nennt sie aber (ARC-4-107)', async () => {
    const zahl = zweiStaffeln({ 12800: () => antwort({ error: 'weg' }, 404) as Response, 12801: () => antwort(TABELLE) as Response });
    expect((await mod.syncHandballTeams()).status).toBe('ok');
    expect(dbRef.select().from(schemaRef.handball_standings).all().map(s => s.phase_id)).toEqual([12801]);
    expect(mod.getHandballHealth().lastError).toContain('Tabelle nicht aktuell');
    // Heute nicht noch einmal.
    uhr(300); await mod.syncHandballTeams();
    expect(zahl['12800']).toBe(1);
    // Mit der neuen Saison ruft sie niemand mehr ab, dann ist es auch kein Fehler mehr.
    legeSpiel({ id: `${TEAM}:neu`, match_id: 'neu', season_id: 2728, phase_id: 13000, starts_at: new Date(mittag.getTime() + 300 * 24 * 3600_000).toISOString() });
    expect(mod.getHandballHealth().lastError).toBeNull();
  });

  it('fragt nach dem Saisonwechsel nicht mehr nach den Staffeln der Vorsaison (ARC-4-107)', async () => {
    legeSpiel({ id: `${TEAM}:alt`, match_id: 'alt', season_id: 2526, phase_id: 11000, competition_name: 'Alte Liga', starts_at: new Date(mittag.getTime() - 300 * 24 * 3600_000).toISOString(), status: 'finished' });
    const zahl = zweiStaffeln({ 11000: () => antwort(TABELLE, 503) as Response, 12800: () => antwort(TABELLE) as Response, 12801: () => antwort(TABELLE) as Response });
    await mod.syncHandballTeams();
    uhr(24 * 60); await mod.syncHandballTeams();
    expect(zahl).toEqual({ 12800: expect.any(Number), 12801: expect.any(Number) });
    expect(mod.getHandballHealth().lastError).toBeNull();
  });

  it('nennt einen Pokal ohne Tabelle nach einem Aussetzer nicht dauerhaft im Betriebsstand', async () => {
    let kaputt = true;
    zweiStaffeln({ 12800: () => antwort(TABELLE) as Response, 12801: () => antwort(kaputt ? TABELLE : { data: [] }, kaputt ? 503 : 200) as Response });
    await mod.syncHandballTeams();
    uhr(1);
    expect(mod.getHandballHealth().lastError).toBeTruthy();
    kaputt = false;
    uhr(20); await mod.syncHandballTeams();
    expect(mod.getHandballHealth().lastError).toBeNull();
  });
});

describe('Spiele, die nicht mehr im Spielplan stehen (ARC-3-105)', () => {
  const STUNDE = 3600_000;
  const start = Date.now();
  const plan = (nummern: number[]) => nummern.map(n => spiel({ id: n, round: n, date: quellzeit(start + (n * 7 + 3) * 24 * STUNDE) }));
  const zeile = (n: number) => dbRef.select().from(schemaRef.handball_team_match).all().find(r => r.match_id === String(n))!;
  const lauf = async (nummern: number[], stunden: number) => {
    vi.setSystemTime(start + stunden * STUNDE);
    quelle(plan(nummern));
    await mod.syncHandballTeams(true);
  };
  beforeEach(() => { trageTeamEin(); vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('setzt ein verschwundenes Spiel beim zweiten Fehlen ab, meldet es einmal und nimmt es zurück, wenn es wieder auftaucht', async () => {
    await lauf([1, 2, 3, 4], 0);
    await lauf([2, 3, 4], 24);
    expect(zeile(1).status).toBe('scheduled');
    await lauf([2, 3, 4], 25);
    expect(zeile(1).status).toBe('scheduled');
    await lauf([2, 3, 4], 48);
    expect(zeile(1).status).toBe('cancelled');
    expect(mod.handballOverview().teams[0].next_match?.match_id).toBe('2');
    await lauf([2, 3, 4], 72);
    expect(mod.changesFor(TEAM).map(c => [c.match_id, c.kind])).toEqual([['1', 'cancelled']]);
    await lauf([1, 2, 3, 4], 73);
    expect(zeile(1)).toMatchObject({ status: 'scheduled', missing_since: null });
  });

  /** Spiel 1 steht unter Nummer 99 im Plan, um `versatz` Tage verschoben. */
  const umnummeriert = async (versatz: number, stunden: number) => {
    vi.setSystemTime(start + stunden * STUNDE);
    quelle([...plan([2, 3, 4]), spiel({ id: 99, round: 1, date: quellzeit(start + (10 + versatz) * 24 * STUNDE) })]);
    await mod.syncHandballTeams(true);
  };

  it('meldet ein neu nummeriertes Spiel nicht als abgesetzt', async () => {
    await lauf([1, 2, 3, 4], 0);
    for (const h of [24, 48, 72]) await umnummeriert(0, h);
    expect(zeile(1)).toBeUndefined();
    expect(zeile(99).status).toBe('scheduled');
    expect(mod.changesFor(TEAM)).toEqual([]);
  });

  it('nimmt die Merker verschickter Meldungen auf die neue Nummer mit', async () => {
    const { sqlite } = await import('../db');
    await lauf([1, 2, 3, 4], 0);
    sqlite.exec('DELETE FROM handball_bot_sent');
    for (const id of [`${TEAM}:1:upcoming:77`, `${TEAM}:12:upcoming:77`, `site:${TEAM}:1:upcoming:5`]) sqlite.prepare("INSERT INTO handball_bot_sent (id, sent_at) VALUES (?, 'x')").run(id);
    await umnummeriert(0, 24);
    expect((sqlite.prepare('SELECT id FROM handball_bot_sent ORDER BY id').all() as Array<{ id: string }>).map(r => r.id))
      .toEqual([`${TEAM}:12:upcoming:77`, `${TEAM}:99:upcoming:77`, `site:${TEAM}:99:upcoming:5`]);
    sqlite.exec('DELETE FROM handball_bot_sent');
  });

  it('vergisst bei einer Verlegung die Merker für Ankündigung und Spieltagsgruß (ARC-2-309)', async () => {
    const { sqlite } = await import('../db');
    await lauf([1, 2, 3, 4], 0);
    sqlite.exec('DELETE FROM handball_bot_sent');
    for (const id of [`${TEAM}:1:upcoming:77`, `${TEAM}:1:morning:77`, `site:${TEAM}:1:upcoming:5`, `${TEAM}:1:result:77`, `${TEAM}:12:upcoming:77`]) sqlite.prepare("INSERT INTO handball_bot_sent (id, sent_at) VALUES (?, 'x')").run(id);
    // Dasselbe Spiel eine Woche später.
    quelle([...plan([2, 3, 4]), spiel({ id: 1, round: 1, date: quellzeit(start + 17 * 24 * STUNDE) })]);
    await mod.syncHandballTeams(true);
    expect((sqlite.prepare('SELECT id FROM handball_bot_sent ORDER BY id').all() as Array<{ id: string }>).map(r => r.id))
      .toEqual([`${TEAM}:12:upcoming:77`, `${TEAM}:1:result:77`]);
    sqlite.exec('DELETE FROM handball_bot_sent');
  });

  it('meldet auch den Rückweg zur alten Nummer als Verlegung, nicht als Absage', async () => {
    await lauf([1, 2, 3, 4], 0);
    await umnummeriert(2, 24);
    for (const h of [48, 72, 96]) await lauf([1, 2, 3, 4], h);
    expect(mod.changesFor(TEAM).map(c => c.kind)).toEqual(['rescheduled', 'rescheduled']);
    expect(zeile(99)).toBeUndefined();
  });

  it('ordnet bei doppelter Paarung erst nach Termin zu', async () => {
    await lauf([1, 2, 3, 4], 0);
    // Alle Testspiele haben dieselbe Paarung: 1 wird verlegt, 2 behält den Termin, beide bekommen neue Nummern.
    vi.setSystemTime(start + 24 * STUNDE);
    quelle([spiel({ id: 92, round: 2, date: quellzeit(start + 17 * 24 * STUNDE) }), spiel({ id: 91, round: 1, date: quellzeit(start + 60 * 24 * STUNDE) }), ...plan([3, 4])]);
    await mod.syncHandballTeams(true);
    expect(mod.changesFor(TEAM).map(c => [c.match_id, c.kind])).toEqual([['91', 'rescheduled']]);
  });

  it('räumt eine doppelte Zeile aus der Zeit davor still weg', async () => {
    await lauf([1, 2, 3, 4], 0);
    const { id: _id, ...rest } = zeile(1);
    dbRef.insert(schemaRef.handball_team_match).values({ ...rest, id: `${TEAM}:99`, match_id: '99' }).run();
    for (const h of [24, 48]) await umnummeriert(2, h);
    expect(zeile(1)).toBeUndefined();
    expect(mod.changesFor(TEAM).map(c => [c.match_id, c.kind])).toEqual([['99', 'rescheduled']]);
  });

  it('meldet einen neuen Termin unter neuer Nummer als Verlegung', async () => {
    await lauf([1, 2, 3, 4], 0);
    const alterTermin = zeile(1).starts_at;
    for (const h of [24, 48, 72]) await umnummeriert(2, h);
    expect(mod.changesFor(TEAM).map(c => [c.match_id, c.kind, c.old_starts_at, c.new_starts_at])).toEqual([['99', 'rescheduled', alterTermin, zeile(99).starts_at]]);
  });

  it('ändert bei einer halben Antwort nichts und vergisst ein einmaliges Fehlen', async () => {
    await lauf([1, 2, 3, 4, 5, 6, 7, 8], 0);
    for (const h of [24, 48, 72]) await lauf([5, 6, 7, 8], h);
    expect(zeile(1)).toMatchObject({ status: 'scheduled', missing_since: null });
    await lauf([2, 3, 4, 5, 6, 7, 8], 80);
    await lauf([1, 2, 3, 4, 5, 6, 7, 8], 90);
    await lauf([2, 3, 4, 5, 6, 7, 8], 100);
    expect(zeile(1).status).toBe('scheduled');
    expect(mod.changesFor(TEAM)).toEqual([]);
  });
});

describe('Browserkennung (COM-2-101)', () => {
  it('leert die alte Spalte bei jedem Start, auch wenn eine ältere Fassung sie wieder gefüllt hat', async () => {
    const { sqlite } = await import('../db');
    const { runMigrations } = await import('../db/migrate');
    sqlite.exec('DELETE FROM handball_site_subscription');
    const pflicht = (sqlite.prepare("SELECT name, type FROM pragma_table_info('handball_site_subscription') WHERE \"notnull\" = 1 AND dflt_value IS NULL AND name != 'user_agent' AND NOT (pk = 1 AND type = 'INTEGER')").all() as Array<{ name: string; type: string }>);
    sqlite.prepare(`INSERT INTO handball_site_subscription (${pflicht.map(s => s.name).join(', ')}, user_agent) VALUES (${pflicht.map(s => (s.type === 'INTEGER' ? '1' : "'x'")).join(', ')}, 'Mozilla/5.0')`).run();
    expect(runMigrations()).toEqual([]);
    expect(sqlite.prepare('SELECT user_agent FROM handball_site_subscription').all()).toEqual([{ user_agent: null }]);
    sqlite.exec('DELETE FROM handball_site_subscription');
  });
});

describe('Indizes', () => {
  it('liest Verlegungen je Mannschaft und löscht alte Bot-Merker über einen Index (PRF-4-002, PRF-4-001)', async () => {
    const { sqlite } = await import('../db');
    const plan = (sql: string) => (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map(r => r.detail).join(' | ');
    expect(plan("SELECT * FROM handball_match_change WHERE team_id = '1'")).toContain('idx_handball_match_change_team');
    expect(plan("DELETE FROM handball_bot_sent WHERE sent_at < '2025-01-01'")).toContain('idx_handball_bot_sent_at');
  });
});

describe('Verlegungen', () => {
  const jetzt = Date.now();
  const inZwei = new Date(jetzt + 2 * 24 * 60 * 60 * 1000).toISOString();
  const inDrei = new Date(jetzt + 3 * 24 * 60 * 60 * 1000).toISOString();

  it('erkennt neuen Termin, Verschiebung ohne Termin und Absage — und nichts an Beendetem oder Altem', () => {
    expect(mod.erkenneAenderung({ status: 'scheduled', starts_at: inZwei }, { status: 'scheduled', startsAt: inDrei }, jetzt)).toBe('rescheduled');
    expect(mod.erkenneAenderung({ status: 'scheduled', starts_at: inZwei }, { status: 'postponed', startsAt: inZwei }, jetzt)).toBe('postponed');
    expect(mod.erkenneAenderung({ status: 'postponed', starts_at: inZwei }, { status: 'scheduled', startsAt: inDrei }, jetzt)).toBe('rescheduled');
    expect(mod.erkenneAenderung({ status: 'scheduled', starts_at: inZwei }, { status: 'cancelled', startsAt: inZwei }, jetzt)).toBe('cancelled');
    expect(mod.erkenneAenderung({ status: 'scheduled', starts_at: inZwei }, { status: 'scheduled', startsAt: inZwei }, jetzt)).toBeNull();
    expect(mod.erkenneAenderung({ status: 'postponed', starts_at: inZwei }, { status: 'postponed', startsAt: inZwei }, jetzt)).toBeNull();
    expect(mod.erkenneAenderung({ status: 'finished', starts_at: inZwei }, { status: 'finished', startsAt: inDrei }, jetzt)).toBeNull();
    const alt = new Date(jetzt - 5 * 24 * 60 * 60 * 1000).toISOString();
    const nochAelter = new Date(jetzt - 6 * 24 * 60 * 60 * 1000).toISOString();
    expect(mod.erkenneAenderung({ status: 'scheduled', starts_at: alt }, { status: 'scheduled', startsAt: nochAelter }, jetzt)).toBeNull();
  });

  it('schreibt die Verlegung beim Abruf als Verlaufszeile', async () => {
    trageTeamEin();
    legeSpiel({ id: `${TEAM}:577138`, match_id: '577138', starts_at: inZwei, updated_at: '2020-01-01T00:00:00.000Z' });
    quelle([spiel({ date: quellzeit(Date.parse(inDrei)) })]);
    await mod.syncHandballTeams();
    const changes = mod.changesFor(TEAM);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ match_id: '577138', kind: 'rescheduled', old_starts_at: inZwei });
    // Ein zweiter Lauf mit denselben Daten schreibt keine zweite Zeile.
    await mod.syncHandballTeams(true);
    expect(mod.changesFor(TEAM)).toHaveLength(1);
  });
});

describe('Aufstellungen und Bilanz', () => {
  const seite = (players: Array<Partial<{ playerId: string; number: number; goals: number; sevenMeterGoals: number; sevenMeterAttempts: number; twoMinutes: number }>>) => ({
    teamId: TEAM, teamName: 'HSG Wölfe Voreifel', staffCount: 1,
    players: players.map(p => ({ playerId: 'x', number: 0, isGoalkeeper: false, isCaptain: false, goals: 0, sevenMeterGoals: 0, sevenMeterAttempts: 0, twoMinutes: 0, ...p })),
  });

  it('summiert die Saison je Spieler aus den gespeicherten Aufstellungen, Namen aus dem Kader', () => {
    const now = new Date().toISOString();
    dbRef.insert(schemaRef.handball_roster).values({ id: `${TEAM}:p-lieck`, team_id: TEAM, player_id: 'p-lieck', first_name: 'Eskil', last_name: 'Lieck', number: 25, role: 'player', season_id: 2627, updated_at: now }).run();
    legeSpiel({ id: `${TEAM}:m1`, match_id: 'm1', status: 'finished' });
    legeSpiel({ id: `${TEAM}:m2`, match_id: 'm2', status: 'finished' });
    mod.storeLineup(TEAM, 'm1', seite([{ playerId: 'p-lieck', number: 25, goals: 7, sevenMeterGoals: 1, sevenMeterAttempts: 2 }, { playerId: 'p-fremd', number: 22, goals: 2 }]));
    mod.storeLineup(TEAM, 'm2', seite([{ playerId: 'p-lieck', number: 24, goals: 4, twoMinutes: 1 }]));
    // Noch einmal dasselbe Spiel: kein Doppelzählen.
    mod.storeLineup(TEAM, 'm2', seite([{ playerId: 'p-lieck', number: 24, goals: 4, twoMinutes: 1 }]));
    const stats = mod.playerStats(TEAM);
    expect(stats[0]).toMatchObject({ name: 'Eskil Lieck', number: 24, games: 2, goals: 11, sevenMeterGoals: 1, sevenMeterAttempts: 2, twoMinutes: 1 });
    expect(stats[1]).toMatchObject({ name: 'Nr. 22', games: 1, goals: 2 });
    const m2 = dbRef.select().from(schemaRef.handball_team_match).all().find(r => r.match_id === 'm2')!;
    expect(m2.lineup_stored_at).not.toBeNull();
  });

  it('zählt nur die laufende Saison ohne Testspiele (ARC-2-103)', () => {
    const vor = (tage: number) => new Date(Date.now() - tage * 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    const kader = (id: string, name: string, saison: number) => ({ id: `${TEAM}:${id}`, team_id: TEAM, player_id: id, first_name: 'Max', last_name: name, number: 7, role: 'player' as const, season_id: saison, updated_at: now });
    dbRef.insert(schemaRef.handball_roster).values([kader('p-neu', 'Heute', 2627), kader('p-alt', 'Früher', 2526)]).run();
    legeSpiel({ id: `${TEAM}:v`, match_id: 'v', season_id: 2526, status: 'finished', starts_at: vor(300) });
    legeSpiel({ id: `${TEAM}:t`, match_id: 't', status: 'finished', starts_at: vor(60), competition_name: 'Testspiele Senioren m/w' });
    mod.storeLineup(TEAM, 'v', seite([{ playerId: 'p-neu', goals: 50 }, { playerId: 'p-alt', goals: 60 }]));
    mod.storeLineup(TEAM, 't', seite([{ playerId: 'p-neu', goals: 9 }]));
    // In der Vorbereitung gibt es nur Testspiele — dann zählen sie, wie in Bilanz und Rekorden.
    expect(mod.playerStats(TEAM).map(p => [p.name, p.goals, p.games])).toEqual([['Max Heute', 9, 1]]);

    legeSpiel({ id: `${TEAM}:l`, match_id: 'l', status: 'finished', starts_at: vor(5) });
    // Das erste Pflichtspiel ist beendet, seine Aufstellung noch nicht da: Es ist Saison, die Testspieltore zählen nicht mehr.
    expect(mod.playerStats(TEAM)).toEqual([]);
    mod.storeLineup(TEAM, 'l', seite([{ playerId: 'p-neu', goals: 4 }]));
    expect(mod.playerStats(TEAM).map(p => [p.name, p.goals, p.games])).toEqual([['Max Heute', 4, 1]]);
    expect(mod.playerMatchLog(TEAM, 'p-neu').map(g => g.matchId)).toEqual(['l']);
    expect(mod.playerGames(TEAM).map(g => g.matchId)).toEqual(['l']);
    // Die Seite eines einzelnen Spiels nennt weiter dessen Torschützen, auch Ehemalige mit Namen.
    expect(mod.matchPlayers(TEAM, 't')[0]).toMatchObject({ name: 'Max Heute', goals: 9 });
    expect(mod.matchPlayers(TEAM, 'v')[0]).toMatchObject({ name: 'Max Früher', goals: 60 });
    // Der Kader ist der dieser Saison.
    expect(mod.rosterFor(TEAM).map(r => r.name)).toEqual(['Max Heute']);
  });

  it('holt fehlende Aufstellungen auch, wenn der Tageslauf heute schon lief', async () => {
    trageTeamEin();
    // Zeile von heute → der Tageslauf gilt als gelaufen; die Aufstellung fehlt trotzdem.
    legeSpiel({ status: 'finished', score_home: 30, score_away: 22, starts_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString() });
    const f = quelle();
    const davor = f.getMockImplementation()!;
    f.mockImplementation((url: string) => String(url).includes('/lineups')
      ? Promise.resolve(antwort({ data: { local: { team: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, players: [{ player: { id: 'p-lieck' }, number: 25, goals: 5 }], staff: [] }, visitor: { team: { id: 96300, name: 'HV ERFTSTADT' }, players: [], staff: [] } } }))
      : davor(url));
    const r = await mod.syncHandballTeams();
    expect(r.status).toBe('ok');
    expect(f.mock.calls.filter(c => String(c[0]).includes('/seasons'))).toHaveLength(0);
    expect(f.mock.calls.filter(c => String(c[0]).includes('/lineups'))).toHaveLength(1);
    expect(mod.playerStats(TEAM)[0]).toMatchObject({ goals: 5, games: 1 });
  });

  it('holt im Tageslauf die Aufstellungen beendeter Spiele nach — je Spiel einmal', async () => {
    trageTeamEin();
    const logo = (id: number) => `https://handball360.isquad.de/images/afiliacion_clubs/${id}/square_x.jpg`;
    const beendet = () => spiel({ local: { id: 96254, name: 'HSG WÖLFE VOREIFEL', club: { logo: logo(8466) } }, visitor: { id: 96300, name: 'HV ERFTSTADT', club: { logo: logo(1) } }, status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true }, result: { local: 30, visitor: 22 }, date: quellzeit(Date.now() - 3 * 24 * 60 * 60 * 1000) });
    const f = quelle([beendet()]);
    f.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/lineups')) {
        return Promise.resolve(antwort({ data: { local: { team: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, players: [{ player: { id: 'p-lieck' }, number: 25, goals: 5 }], staff: [] }, visitor: { team: { id: 96300, name: 'HV ERFTSTADT' }, players: [], staff: [] } } }));
      }
      if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
      if (u.includes('/seasons')) return Promise.resolve(antwort({ data: [{ id: 2627, name: 'S', is_active: true }] }));
      if (u.includes('/matches?')) return Promise.resolve(antwort({ data: [beendet()] }));
      if (u.includes('/standings?')) return Promise.resolve(antwort(TABELLE));
      return Promise.resolve(antwort({ error: 'nope' }, 404));
    });
    await mod.syncHandballTeams();
    expect(f.mock.calls.filter(c => String(c[0]).includes('/lineups'))).toHaveLength(1);
    expect(mod.playerStats(TEAM)[0]).toMatchObject({ goals: 5, games: 1 });
    await mod.syncHandballTeams(true);
    expect(f.mock.calls.filter(c => String(c[0]).includes('/lineups'))).toHaveLength(1);
    expect(mod.logoDataUri(TEAM)).toBeNull();
    // Ein gespeichertes Logo — auch das eines Gegners — kommt als Data-URI.
    dbRef.insert(schemaRef.handball_team_logo).values({ team_id: '96300', source_url: 'https://handball360.isquad.de/x.jpg', mime_type: 'image/jpeg', image: Buffer.from([1, 2, 3]), fetched_at: new Date().toISOString() }).run();
    expect(mod.logoDataUri('96300')).toBe('data:image/jpeg;base64,AQID');
    // Die Logo-URLs beider Seiten stehen am Spiel.
    const zeile = dbRef.select().from(schemaRef.handball_team_match).all()[0];
    expect(zeile).toMatchObject({ home_logo_url: logo(8466), away_logo_url: logo(1) });
  });
});

describe('Tabellenstand davor', () => {
  it('behält beim Wechsel der Tabelle den Stand davor, bei unverändertem Abruf nicht', async () => {
    trageTeamEin();
    quelle();
    await mod.syncHandballTeams(true);
    let t = dbRef.select().from(schemaRef.handball_standings).all()[0];
    expect(t.previous_payload).toBeNull();
    await mod.syncHandballTeams(true);
    t = dbRef.select().from(schemaRef.handball_standings).all()[0];
    expect(t.previous_payload).toBeNull();
    const f = quelle();
    f.mockImplementation((url: string) => {
      const u = String(url);
      if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
      if (u.includes('/seasons')) return Promise.resolve(antwort({ data: [{ id: 2627, name: 'S', is_active: true }] }));
      if (u.includes('/matches?')) return Promise.resolve(antwort({ data: [spiel()] }));
      if (u.includes('/standings?')) return Promise.resolve(antwort({ data: TABELLE.data.map(r => ({ ...r, round: 4, played: 4 })) }));
      return Promise.resolve(antwort({ error: 'nope' }, 404));
    });
    await mod.syncHandballTeams(true);
    t = dbRef.select().from(schemaRef.handball_standings).all()[0];
    expect(t.previous_payload).not.toBeNull();
    expect(mod.handballOverview().teams[0].standings[0].previous_rows?.[0].played).toBe(3);
    expect(mod.handballOverview().teams[0].standings[0].rows[0].played).toBe(4);
    expect(mod.backlogFor(TEAM)).toEqual({ lineupsMissing: 0, logosMissing: 0 });
  });
});

describe('Torfolge und Gegner-Spielplan für die Microsite', () => {
  const EVENTS = { data: [
    { minute: '02:10', global_minute: 2.2, block: ' 1. Halbzeit', event_type: { id: 1, name: 'Tor', is_goal: true }, score: { local: 1, visitor: 0 } },
    { minute: '05:00', global_minute: 5, block: ' 1. Halbzeit', event_type: { id: 9, name: '2 Minuten', is_goal: false }, score: { local: 1, visitor: 0 } },
    { minute: '07:30', global_minute: 7.5, block: ' 1. Halbzeit', event_type: { id: 1, name: 'Tor', is_goal: true }, score: { local: 1, visitor: 1 } },
  ] };

  it('holt die Torfolge beendeter Spiele in jedem Takt nach, ein 404 wird als leer gespeichert', async () => {
    trageTeamEin();
    const vorGestern = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    legeSpiel({ status: 'finished', score_home: 30, score_away: 22, starts_at: vorGestern, lineup_stored_at: vorGestern });
    legeSpiel({ id: `${TEAM}:m2`, match_id: 'm2', status: 'finished', round: 3, home_id: '96300', home_name: 'HV Erftstadt', away_id: TEAM, away_name: 'HSG Wölfe Voreifel', score_home: 20, score_away: 25, starts_at: vorGestern, lineup_stored_at: vorGestern });
    const f = quelle();
    f.mockImplementation((url: string) => {
      const u = String(url);
      if (!u.includes('/api/new/')) return Promise.resolve(antwort(SEITE));
      if (u.includes('/matches/m1/events')) return Promise.resolve(antwort(EVENTS));
      return Promise.resolve(antwort({ error: 'nope' }, 404));
    });
    await mod.syncHandballTeams();
    const sicht = mod.handballOverview().teams[0];
    const m1 = sicht.matches.find(m => m.match_id === 'm1')!;
    const m2 = sicht.matches.find(m => m.match_id === 'm2')!;
    expect(m1.events?.map(e => [e.minute, e.home, e.away, e.goal])).toEqual([[2.2, 1, 0, true], [5, 1, 0, false], [7.5, 1, 1, true]]);
    // Kein zweiter Abruf für m1, keiner mehr für m2 (404 → `[]`): Beim nächsten Takt kostet die Torfolge nichts.
    expect(m2.events).toEqual([]);
    f.mockClear();
    await mod.syncHandballTeams();
    expect(f.mock.calls.filter(c => String(c[0]).includes('/events')).length).toBe(0);
  });

  it('speichert die Torfolge nicht als leer, wenn schon die Startseite beim Token-Abruf 404 antwortet (ARC-4-462)', async () => {
    trageTeamEin();
    const vorGestern = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    legeSpiel({ status: 'finished', score_home: 30, score_away: 22, starts_at: vorGestern, lineup_stored_at: vorGestern });
    resetToken();
    quelle().mockImplementation(() => Promise.resolve(antwort({ error: 'weg' }, 404)));
    await mod.syncHandballTeams();
    expect(dbRef.select().from(schemaRef.handball_team_match).all()[0].events_payload).toBeNull();
  });

});

describe('Tendenz-Referenz', () => {
  const zeile = (round: number, position: number, teamId: string) => ({
    round, position, teamId, teamName: teamId, played: round, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalsDiff: 0, points: 0,
  });
  const sicht = (rows: ReturnType<typeof zeile>[], history: ReturnType<typeof zeile>[], previous: ReturnType<typeof zeile>[] | null = null) => ({
    phase_id: 1, competition_name: 'K', fetched_at: '', rows, previous_rows: previous, history_rows: history,
  });

  it('misst am Stand nach dem vorigen Spieltag, nicht am letzten geänderten Abruf', () => {
    // 28.09.2026: Die Wölfe spielten Samstag, der Erste erst Sonntag — dazwischen standen sie kurz auf 1.
    // Gegen diesen Zwischenstand (previous_rows) wäre der Sonntag ein ▼; gegen den 2. Spieltag ist es ein Verharren.
    const history = [zeile(1, 1, 'GTV'), zeile(1, 2, 'HSG'), zeile(2, 1, 'GTV'), zeile(2, 2, 'HSG'), zeile(3, 1, 'GTV'), zeile(3, 2, 'HSG')];
    const s = sicht([zeile(3, 1, 'GTV'), zeile(3, 2, 'HSG')], history, [zeile(3, 1, 'HSG'), zeile(3, 2, 'GTV')]);
    const ref = mod.tendenzReferenz(s);
    expect(ref?.map(r => [r.round, r.position, r.teamId])).toEqual([[2, 1, 'GTV'], [2, 2, 'HSG']]);
  });

  it('gibt null ohne vorigen Spieltag und ohne Verlauf', () => {
    expect(mod.tendenzReferenz(sicht([zeile(1, 1, 'A')], [zeile(1, 1, 'A')]))).toBeNull();
    expect(mod.tendenzReferenz(sicht([zeile(3, 1, 'A')], []))).toBeNull();
    // Verlauf da, aber ohne den vorigen Spieltag (Lücke): ebenfalls null statt eines falschen Vergleichs.
    expect(mod.tendenzReferenz(sicht([zeile(3, 1, 'A')], [zeile(1, 1, 'A')]))).toBeNull();
  });

  it('nimmt den vorigen gespielten Spieltag, auch wenn einer ausfiel, und liest den Spieltag aus dem Verlauf (ARC-3-104)', () => {
    const history = [zeile(9, 1, 'A'), zeile(9, 2, 'B'), zeile(11, 1, 'B'), zeile(11, 2, 'A')];
    expect(mod.tendenzReferenz(sicht([zeile(11, 1, 'B'), zeile(11, 2, 'A')], history))?.map(r => r.round)).toEqual([9, 9]);
    // Mit spielfreien Wochen: 8 Spiele am 11. Spieltag.
    const nach11 = [{ ...zeile(11, 1, 'B'), played: 8 }, { ...zeile(11, 2, 'A'), played: 8 }];
    const rows = [{ ...zeile(8, 1, 'B'), played: 8 }, { ...zeile(8, 2, 'A'), played: 8 }];
    expect(mod.spieltagAusVerlauf(rows, nach11).map(r => r.round)).toEqual([11, 11]);
    // Ein Verlauf, dem ganze Spieltage fehlen, gehört nicht zu dieser Tabelle.
    expect(mod.spieltagAusVerlauf(rows.map(r => ({ ...r, played: 10 })), nach11)).toMatchObject([{ round: 8 }, { round: 8 }]);
  });
});

describe('Tabelle im Altbestand', () => {
  it('setzt den Spieltag auf die gespielten Spiele — ein alter Schnappschuss mit round 18 sagt 3', () => {
    const rows = mod.normalisiereTabelle([
      { round: 18, position: 1, teamId: 'a', teamName: 'A', played: 3, won: 3, drawn: 0, lost: 0, goalsFor: 1, goalsAgainst: 0, goalsDiff: 1, points: 6 },
      { round: 18, position: 2, teamId: 'b', teamName: 'B', played: 2, won: 0, drawn: 0, lost: 2, goalsFor: 0, goalsAgainst: 1, goalsDiff: -1, points: 0 },
    ]);
    expect(rows.map(r => r.round)).toEqual([3, 3]);
  });

  it('bringt einen 180-Zeilen-Schnappschuss ohne `round` auf den jüngsten Spieltag', () => {
    const zeile = (position: number, teamId: string, played: number) => ({
      position, teamId, teamName: `Team ${teamId}`, played, won: played, drawn: 0, lost: 0,
      goalsFor: 0, goalsAgainst: 0, goalsDiff: 0, points: played * 2,
    });
    // Drei Spieltage à zwei Mannschaften, wie die Quelle sie liefert — ohne `round`.
    const alt = [
      zeile(1, 'a', 1), zeile(2, 'b', 1),
      zeile(1, 'b', 2), zeile(2, 'a', 2),
      zeile(1, 'a', 3), zeile(2, 'b', 3),
      zeile(1, 'a', 3), zeile(2, 'b', 3),
    ] as never[];
    const rows = mod.normalisiereTabelle(alt);
    expect(rows.map(r => `${r.position}:${r.teamId}:${r.played}`)).toEqual(['1:a:3', '2:b:3']);
  });

  it('nimmt bei neuen Schnappschüssen den höchsten `round`', () => {
    const zeile = (round: number, position: number, teamId: string) => ({
      round, position, teamId, teamName: teamId, played: round, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalsDiff: 0, points: 0,
    });
    const rows = mod.normalisiereTabelle([zeile(2, 1, 'a'), zeile(2, 2, 'b'), zeile(1, 1, 'b'), zeile(1, 2, 'a')]);
    expect(rows.map(r => `${r.round}:${r.position}:${r.teamId}`)).toEqual(['2:1:a', '2:2:b']);
  });
});

describe('Zeitzonen-Selbsttest', () => {
  it('schätzt den Anwurf aus der Spieluhr und behält die früheste Schätzung', () => {
    legeSpiel({ starts_at: new Date(Date.now() - 30 * 60_000).toISOString(), status: 'live' });
    const jetzt = new Date();
    const events = { halftime: null, latest: { home: 5, away: 4 }, latestMinute: '20:00', latestBlock: '1. Halbzeit', latestGlobalMinute: 20, count: 9 };
    mod.merkeAnwurfSchaetzung(TEAM, 'm1', events, jetzt);
    const erste = dbRef.select().from(schemaRef.handball_team_match).all()[0].kickoff_estimated_at!;
    expect(Date.parse(erste)).toBe(jetzt.getTime() - 20 * 60_000);
    // Eine spätere, schlechtere Schätzung überschreibt nicht.
    mod.merkeAnwurfSchaetzung(TEAM, 'm1', { ...events, latestGlobalMinute: 5 }, jetzt);
    expect(dbRef.select().from(schemaRef.handball_team_match).all()[0].kickoff_estimated_at).toBe(erste);
    // Eine leere Torfolge sagt nichts.
    dbRef.update(schemaRef.handball_team_match).set({ kickoff_estimated_at: null }).run();
    mod.merkeAnwurfSchaetzung(TEAM, 'm1', { ...events, count: 0 }, jetzt);
    expect(dbRef.select().from(schemaRef.handball_team_match).all()[0].kickoff_estimated_at).toBeNull();
  });

  it('merkt beim Wechsel auf beendet das Urteil, meldet einen Verdacht einmal an den Betreiber und /status liest ihn', async () => {
    trageTeamEin();
    erlaube();
    const start = Date.now() - 135 * 60_000;
    // Anwurf laut Quelle vor 135 min; zuletzt unbeendet vor 10 min, jetzt beendet → beobachtet vor 75 min: eine Stunde später.
    legeSpiel({ starts_at: new Date(start).toISOString(), status: 'live', unfinished_seen_at: new Date(Date.now() - 10 * 60_000).toISOString() });
    const f = quelle([spiel({ id: 'm1', date: quellzeit(start), status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true }, result: { local: 31, visitor: 25 } })]);
    const telegram = () => f.mock.calls.filter(c => String(c[0]).includes('api.telegram.org')).map(c => JSON.parse(String((c[1] as { body: string }).body)) as { text: string });
    expect(mod.zeitzonenStand().stand).toBe('ungeprüft');
    await mod.syncHandballTeams();
    const zeile = dbRef.select().from(schemaRef.handball_team_match).all()[0];
    expect(zeile.finished_seen_at).not.toBeNull();
    expect(zeile.tz_check).toBe('suspect_late');
    expect(telegram()).toHaveLength(1);
    expect(telegram()[0].text).toContain('Zeitzonen-Lesart vermutlich falsch');
    expect(telegram()[0].text).toContain('min hinter dem gespeicherten Anwurf');
    expect(mod.zeitzonenStand()).toMatchObject({ stand: 'Verdacht' });
    expect(mod.zeitzonenStand().detail).toContain('später als gespeichert');
    // Ein zweiter Lauf urteilt nicht erneut und meldet nichts mehr.
    await mod.syncHandballTeams(true);
    expect(telegram()).toHaveLength(1);
  });

  it('bestätigt ein pünktliches Spiel ohne Meldung', async () => {
    trageTeamEin();
    erlaube();
    const start = Date.now() - 75 * 60_000;
    legeSpiel({ starts_at: new Date(start).toISOString(), status: 'live', unfinished_seen_at: new Date(Date.now() - 12 * 60_000).toISOString() });
    const f = quelle([spiel({ id: 'm1', date: quellzeit(start), status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true }, result: { local: 31, visitor: 25 } })]);
    await mod.syncHandballTeams();
    expect(dbRef.select().from(schemaRef.handball_team_match).all()[0].tz_check).toBe('confirmed');
    expect(f.mock.calls.filter(c => String(c[0]).includes('api.telegram.org'))).toHaveLength(0);
    expect(mod.zeitzonenStand()).toEqual({ stand: 'bestätigt', detail: 'an 1 Spiel' });
  });
});

describe('Abbruch und Wertung', () => {
  const vorTagen = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
  const zeile = (over: Partial<{ match_id: string; status: string; starts_at: string; phase_id: number | null; score_home: number | null; score_away: number | null }>) => ({
    match_id: 'x', status: 'finished', starts_at: vorTagen(7), phase_id: 12800, score_home: 30, score_away: 22, ...over,
  });
  const tabelle = (played: number) => [{ phase_id: 12800, rows: [{ round: played, position: 1, teamId: TEAM, teamName: 'HSG', played, won: played, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalsDiff: 0, points: 2 * played }] }];

  it('erkennt „other" mit Toren als gewertet, ohne Tore nur über die Tabelle', () => {
    const mitToren = [zeile({ match_id: 'a' }), zeile({ match_id: 'b', status: 'other', score_home: 0, score_away: 20 })];
    expect([...mod.gewerteteSpiele(TEAM, mitToren, tabelle(2))]).toEqual(['b']);
    const ohneToren = [zeile({ match_id: 'a' }), zeile({ match_id: 'b', status: 'cancelled', score_home: null, score_away: null, starts_at: vorTagen(3) })];
    expect(mod.gewerteteSpiele(TEAM, ohneToren, tabelle(1)).size).toBe(0);
    expect([...mod.gewerteteSpiele(TEAM, ohneToren, tabelle(2))]).toEqual(['b']);
    // Ein künftiges Spiel ist nie gewertet.
    expect(mod.gewerteteSpiele(TEAM, [zeile({ match_id: 'c', status: 'other', starts_at: new Date(Date.now() + 86_400_000).toISOString() })], []).size).toBe(0);
  });

  it('führt ein gewertetes Spiel in der Sicht als gewertet und gewonnen — die Absage mit Ergebnis nicht als Absage', async () => {
    trageTeamEin();
    legeSpiel({ starts_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), status: 'other', status_name: 'Abgebrochen', score_home: 20, score_away: 0 });
    const sicht = mod.handballOverview().teams[0];
    expect(sicht.matches[0]).toMatchObject({ rated: true, won: true });
    expect(sicht.last_match?.match_id).toBe('m1');
    const inZwei = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(mod.erkenneAenderung({ status: 'scheduled', starts_at: inZwei }, { status: 'cancelled', startsAt: inZwei, scoreHome: 0, scoreAway: 20 }, Date.now())).toBeNull();
  });
});

describe('Saisonende', () => {
  const view = (status: string, tageHer: number, rated = false) => ({ status, starts_at: new Date(Date.now() - tageHer * 86_400_000).toISOString(), rated }) as never;

  it('ist nicht vorbei, solange ein Spiel angesetzt oder verschoben ist', () => {
    expect(mod.saisonVorbei({ matches: [view('finished', 20), view('scheduled', -3)] })).toMatchObject({ vorbei: false, frisch: false });
    expect(mod.saisonVorbei({ matches: [view('finished', 20), view('postponed', 10)] }).vorbei).toBe(false);
    expect(mod.saisonVorbei({ matches: [] }).vorbei).toBe(false);
    // Nur Absagen: keine Saison, die man bilanzieren könnte.
    expect(mod.saisonVorbei({ matches: [view('cancelled', 3)] }).vorbei).toBe(false);
  });

  it('ist vorbei und frisch, wenn alles beendet, gewertet oder abgesetzt ist und das letzte Spiel höchstens sieben Tage her ist', () => {
    expect(mod.saisonVorbei({ matches: [view('finished', 30), view('other', 10, true), view('cancelled', 1), view('finished', 3)] }))
      .toMatchObject({ vorbei: true, frisch: true });
  });

  it('ist vorbei, aber nicht mehr frisch, wenn das letzte Spiel älter als sieben Tage ist', () => {
    expect(mod.saisonVorbei({ matches: [view('finished', 30), view('finished', 8)] })).toMatchObject({ vorbei: true, frisch: false });
  });
});

describe('Vereinsfarben und Mannschaften aus der Umgebung', () => {
  it('liest nur gültige Farben', async () => {
    process.env.PRIMARY_COLOR = '#8B0000'; process.env.SECONDARY_COLOR = 'kaputt'; process.env.ACCENT_COLOR = '#ffd700';
    try {
      const { palette } = await import('../config');
      expect(palette()).toEqual({ primary: '#8b0000', secondary: undefined, accent: '#ffd700' });
    } finally {
      delete process.env.PRIMARY_COLOR; delete process.env.SECONDARY_COLOR; delete process.env.ACCENT_COLOR;
    }
  });

  it('liest Namen hinter dem Gleichheitszeichen und bezeichnet gleichnamige Mannschaften nach Altersklasse', async () => {
    const { parseTeamEntries } = await import('../config');
    expect(parseTeamEntries('96254=B-Jugend, 96300=C-Jugend')).toEqual([{ id: '96254', label: 'B-Jugend' }, { id: '96300', label: 'C-Jugend' }]);
    expect(parseTeamEntries('96254 96300')).toEqual([{ id: '96254', label: null }, { id: '96300', label: null }]);
    trageTeamEin('96254,96300');
    legeSpiel({ championship_name: 'B-Jugend' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', competition_name: 'Kreisliga mC', championship_name: 'C-Jugend' });
    const sicht = mod.handballOverview();
    expect(sicht.teams.map(t => t.label)).toEqual(['mB-Jugend', 'mC-Jugend']);
    // Gleicher Vereinsname: der Name der Mannschaft trägt die Altersklasse, damit /spiele sie unterscheidet.
    expect(sicht.teams.map(t => t.name)).toEqual(['HSG Wölfe Voreifel mB-Jugend', 'HSG Wölfe Voreifel mC-Jugend']);
    trageTeamEin('96254=Wölfe B, 96300');
    expect(mod.handballOverview().teams.map(t => t.label)).toEqual(['Wölfe B', 'mC-Jugend']);
  });

  it('benennt Mannschaften automatisch nach Liga und Nummer', () => {
    const r = (competition_name: string, championship_name: string | null = null) => ({ competition_name, championship_name });
    expect(mod.automatischesLabel('Wölfe Voreifel', [r('Testspiele Senioren m/w'), r('Oberliga Männer Gr. 1'), r('Oberliga Männer Gr. 1')])).toBe('1. Herren');
    expect(mod.automatischesLabel('Wölfe Voreifel III', [r('Kreisoberliga Männer')])).toBe('3. Herren');
    expect(mod.automatischesLabel('TV Musterstadt 2', [r('Landesliga Frauen')])).toBe('2. Damen');
    expect(mod.automatischesLabel('HSG Wölfe Voreifel', [r('Kreisoberliga mB', 'B-Jugend')])).toBe('mB-Jugend');
    expect(mod.automatischesLabel('HSG Wölfe Voreifel', [r('Regionalliga männliche Jugend A', 'A-Jugend')])).toBe('mA-Jugend');
    expect(mod.automatischesLabel('HSG Wölfe Voreifel', [r('Oberliga weibliche Jugend C', 'C-Jugend')])).toBe('wC-Jugend');
    expect(mod.automatischesLabel('HSG Wölfe Voreifel', [r('Kreisliga', 'D-Jugend')])).toBe('D-Jugend');
    expect(mod.automatischesLabel('HSG Wölfe Voreifel', [r('Testspiele Senioren m/w')])).toBeNull();
    // Mehr Testspiele als Pflichtspiele: Die Pflichtspiele entscheiden (ARC-4-386).
    expect(mod.automatischesLabel('Wölfe Voreifel', [r('Testspiele Senioren m/w'), r('Testspiele Senioren m/w'), r('Oberliga Männer Gr. 1')])).toBe('1. Herren');
    expect(mod.automatischesLabel('HSG Wölfe Voreifel', [])).toBeNull();
  });

  it('fällt bei zwei gleichen automatischen Labels auf die Altersklasse zurück', () => {
    trageTeamEin('96254,96300');
    legeSpiel({ championship_name: 'B-Jugend' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', championship_name: 'B-Jugend 2' });
    expect(mod.handballOverview().teams.map(t => t.label)).toEqual(['B-Jugend', 'B-Jugend 2']);
  });
});

describe('Gruppen, Vereinsname und Live-Stand', () => {
  const r = (competition_name: string, championship_name: string | null = null) => ({ competition_name, championship_name });

  it('ordnet Mannschaften Herren, Frauen, Jungen und Mädchen zu', () => {
    expect(mod.gruppeVon('Wölfe Voreifel', [r('Oberliga Männer Gr. 1')], '1. Herren')).toBe('herren');
    expect(mod.gruppeVon('Wölfe Voreifel II', [r('Landesliga Frauen')], '2. Damen')).toBe('frauen');
    expect(mod.gruppeVon('HSG Wölfe Voreifel', [r('Kreisoberliga mB', 'B-Jugend')], 'mB-Jugend')).toBe('jungen');
    expect(mod.gruppeVon('HSG Wölfe Voreifel', [r('Oberliga weibliche Jugend C', 'C-Jugend')], 'wC-Jugend')).toBe('maedchen');
    // Das Geschlecht fehlt im Wettbewerb: der Name aus TEAM_IDS entscheidet.
    expect(mod.gruppeVon('HSG Wölfe Voreifel', [r('Kreisliga', 'D-Jugend')], 'wD-Jugend')).toBe('maedchen');
    expect(mod.gruppeVon('HSG Wölfe Voreifel', [r('Kreisliga', 'D-Jugend')], 'D-Jugend')).toBeNull();
    expect(mod.gruppeVon('HSG Wölfe Voreifel', [], null)).toBeNull();
  });

  it('liefert die Gruppe in der Übersicht', () => {
    trageTeamEin('96254,96300');
    legeSpiel({ championship_name: 'B-Jugend' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', competition_name: 'Landesliga Frauen', championship_name: 'Frauen' });
    expect(mod.handballOverview().teams.map(t => t.group)).toEqual(['jungen', 'frauen']);
    // Ein von Hand gesetzter Bereich (TEAM_GROUPS) geht vor; der automatische bleibt für die Einstellungsseite lesbar.
    process.env.TEAM_GROUPS = '96300=maedchen, 1=quatsch';
    try {
      expect(mod.handballOverview().teams.map(t => t.group)).toEqual(['jungen', 'maedchen']);
      expect(mod.automatischeBereiche()).toEqual({ '96254': 'jungen', '96300': 'frauen' });
    } finally {
      delete process.env.TEAM_GROUPS;
    }
  });

  it('zeigt Mannschaften aus CLUB_TEAM_IDS als Verein — Spielplan, Gegner und Tabelle', () => {
    trageTeamEin('96254');
    legeSpiel({ home_name: 'TuS Altverein', away_id: '96300', away_name: 'HV Erftstadt' });
    dbRef.insert(schemaRef.handball_standings).values({
      phase_id: 12800, season_id: 2627, competition_name: 'Kreisoberliga mB', fetched_at: new Date().toISOString(),
      payload: JSON.stringify([{ round: 3, position: 1, teamId: '96254', teamName: 'TuS Altverein', played: 3, won: 3, drawn: 0, lost: 0, goalsFor: 9, goalsAgainst: 3, goalsDiff: 6, points: 6 }]),
    } as never).run();
    process.env.CLUB_TEAM_IDS = '96254, 96300';
    try {
      const t = mod.handballOverview().teams[0];
      expect(t.name).toBe('HSG Wölfe Voreifel');
      expect(t.matches[0].home_name).toBe('HSG Wölfe Voreifel');
      // Auch ein Gegner mit einer Nummer aus der Liste heißt wie der Verein.
      expect(t.matches[0].away_name).toBe('HSG Wölfe Voreifel');
      expect(t.standings[0].rows[0].teamName).toBe('HSG Wölfe Voreifel');
      process.env.CLUB_NAME = 'SG Test';
      expect(mod.handballOverview().teams[0].name).toBe('SG Test');
    } finally {
      delete process.env.CLUB_TEAM_IDS;
      delete process.env.CLUB_NAME;
    }
    // Die eigene Mannschaft (TEAM_IDS) heißt auch ohne Liste wie der Verein; der Gegner wieder wie die Quelle.
    const ohneListe = mod.handballOverview().teams[0];
    expect(ohneListe.name).toBe('HSG Wölfe Voreifel');
    expect(ohneListe.matches[0].home_name).toBe('HSG Wölfe Voreifel');
    expect(ohneListe.matches[0].away_name).toBe('HV Erftstadt');
    expect(ohneListe.standings[0].rows[0].teamName).toBe('HSG Wölfe Voreifel');
  });

  it('nennt die eigenen Mannschaften (TEAM_IDS) mit dem eingestellten Vereinsnamen, nicht wie handball.net', () => {
    trageTeamEin('96254');
    legeSpiel({ home_name: 'HSG Wölfe Voreifel', away_id: '96300', away_name: 'HV Erftstadt' });
    process.env.CLUB_NAME = 'Wölfe Voreifel';
    try {
      const t = mod.handballOverview().teams[0];
      expect(t.name).toBe('Wölfe Voreifel');
      expect(t.matches[0].home_name).toBe('Wölfe Voreifel');
      expect(t.matches[0].away_name).toBe('HV Erftstadt');
      expect(mod.anzeigeName('96254', 'HSG Wölfe Voreifel II')).toBe('Wölfe Voreifel II');
    } finally {
      delete process.env.CLUB_NAME;
    }
  });

  it('nennt eigene Mannschaften für die Seite in Spielen unter ihrem Label — auch als Gegner, Bot und API behalten den Vereinsnamen', () => {
    trageTeamEin(`${TEAM}=D1 (RTV),96300=D2 (SGO)`);
    legeSpiel({ home_name: 'HSG Wölfe Voreifel', away_id: '96300', away_name: 'HSG Wölfe Voreifel II' });
    const roh = mod.handballOverview().teams[0];
    expect(roh.matches[0].home_name).toBe('HSG Wölfe Voreifel');
    expect(roh.matches[0].away_name).toBe('HSG Wölfe Voreifel II');
    const seite = mod.mitLabelsInSpielen(mod.handballOverview()).teams[0];
    expect(seite.label).toBe('D1 (RTV)');
    expect(seite.matches[0].home_name).toBe('D1 (RTV)');
    expect(seite.matches[0].away_name).toBe('D2 (SGO)');
    expect(seite.next_match?.away_name).toBe('D2 (SGO)');
  });

  it('nennt zwei eigene Mannschaften einer Staffel in der Tabelle der Seite unter ihrem Label', () => {
    trageTeamEin(`${TEAM}=D2 (RTV),96300=D2 (SGO)`);
    legeSpiel({ home_name: 'HSG Wölfe Voreifel II', away_id: '96301', away_name: 'HV Erftstadt' });
    const zeile = (position: number, teamId: string, teamName: string) => ({ round: 3, position, teamId, teamName, played: 3, won: 3, drawn: 0, lost: 0, goalsFor: 9, goalsAgainst: 3, goalsDiff: 6, points: 6 });
    dbRef.insert(schemaRef.handball_standings).values({
      phase_id: 12800, season_id: 2627, competition_name: 'Kreisliga D', fetched_at: new Date().toISOString(),
      payload: JSON.stringify([zeile(1, '96300', 'HSG Wölfe Voreifel II'), zeile(2, TEAM, 'HSG Wölfe Voreifel II'), zeile(3, '96301', 'HV Erftstadt')]),
    } as never).run();
    // Bot und API behalten den Vereinsnamen …
    const roh = mod.handballOverview().teams[0];
    expect(roh.standings[0].rows.map(r => r.teamName)).toEqual(['HSG Wölfe Voreifel II', 'HSG Wölfe Voreifel II', 'HV Erftstadt']);
    // … die Seite unterscheidet die beiden.
    const seite = mod.mitLabelsInSpielen(mod.handballOverview()).teams[0];
    expect(seite.standings[0].rows.map(r => r.teamName)).toEqual(['D2 (SGO)', 'D2 (RTV)', 'HV Erftstadt']);
  });

  it('behält die römische Ziffer der Mannschaft beim Umbenennen', () => {
    process.env.CLUB_TEAM_IDS = '1';
    try {
      expect(mod.anzeigeName('1', 'TuS Altverein II')).toBe('HSG Wölfe Voreifel II');
      expect(mod.anzeigeName('1', 'TuS Altverein')).toBe('HSG Wölfe Voreifel');
      expect(mod.anzeigeName('2', 'TuS Altverein II')).toBe('TuS Altverein II');
    } finally {
      delete process.env.CLUB_TEAM_IDS;
    }
  });

  it('gilt ein angesetztes Spiel nach Anwurf als laufend — bis zur Frist', () => {
    const jetzt = Date.parse('2026-10-11T15:00:00Z');
    expect(mod.laeuftGerade('live', '2026-10-11T13:00:00Z', jetzt)).toBe(true);
    // Lässt die Quelle ein Spiel stundenlang „laufen“, endet „live“ nach derselben Frist (Rückmeldung 2026-11-22).
    expect(mod.laeuftGerade('live', '2026-10-11T11:00:00Z', jetzt)).toBe(false);
    expect(mod.laeuftGerade('scheduled', '2026-10-11T14:30:00Z', jetzt)).toBe(true);
    expect(mod.laeuftGerade('scheduled', '2026-10-11T15:30:00Z', jetzt)).toBe(false);
    expect(mod.laeuftGerade('scheduled', '2026-10-11T11:00:00Z', jetzt)).toBe(false);
    expect(mod.laeuftGerade('finished', '2026-10-11T14:30:00Z', jetzt)).toBe(false);
  });

  it('holt im Live-Takt den Zwischenstand und legt ihn am Spiel ab', async () => {
    trageTeamEin();
    legeSpiel({ starts_at: new Date(Date.now() - 10 * 60 * 1000).toISOString() });
    const f = quelle([spiel({ id: 'm1', date: quellzeit(Date.now() - 10 * 60 * 1000), status: { id: 3, name: 'En juego', is_live: true, is_finished: false }, result: { local: 4, visitor: 3 } })]);
    const davor = f.getMockImplementation()!;
    f.mockImplementation((url: string) => String(url).includes('/events')
      ? Promise.resolve(antwort({ data: [
        { minute: '00:00', block: ' 1. Halbzeit', event_type: { name: 'Startseite Teil', is_goal: false } },
        { minute: '03:10', block: ' 1. Halbzeit', event_type: { name: 'Tor', is_goal: true }, score: { local: 1, visitor: 0 } },
        { minute: '05:00', block: ' 1. Halbzeit', event_type: { name: '2 Minuten', is_goal: false }, player: { id: 'p-lieck', number: 25 }, is_home: true },
        { minute: '08:40', block: ' 1. Halbzeit', event_type: { name: 'Tor', is_goal: true }, score: { local: 4, visitor: 3 } },
      ] }))
      : String(url).includes('/lineups')
        ? Promise.resolve(antwort({ data: { local: { team: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, players: [{ player: { id: 'p-lieck' }, number: 25, goals: 3, seven_meter_goals: 1, seven_meter_attempts: 2, two_minutes: 1 }], staff: [] }, visitor: { team: { id: 96300, name: 'HV ERFTSTADT' }, players: [], staff: [] } } }))
        : davor(url));
    await mod.syncHandballTeams();
    const m = mod.handballOverview().teams[0].next_match!;
    expect(m.is_live).toBe(true);
    expect(m.live).toMatchObject({ home: 4, away: 3, minute: '08:40', block: '1. Halbzeit' });
    // Anpfiff, Tore und die Zeitstrafe. Die Strafe trägt den Stand, der gerade galt.
    expect(m.live!.items.map(e => [e.kind, e.home, e.away])).toEqual([['anpfiff', 0, 0], ['tor', 1, 0], ['zeitstrafe', 1, 0], ['tor', 4, 3]]);
    expect(m.live!.aufstellung).toEqual([{ playerId: 'p-lieck', number: 25, isGoalkeeper: false, goals: 3, sevenMeterGoals: 1, sevenMeterAttempts: 2, twoMinutes: 1 }]);
    // Die Aufstellung kommt höchstens alle zwei Minuten, der Stand in jedem Takt.
    const uhrSeit = m.live!.uhr_seit;
    expect(uhrSeit).toEqual(expect.any(String));
    await mod.syncHandballTeams();
    expect(f.mock.calls.filter(c => String(c[0]).includes('/lineups'))).toHaveLength(1);
    const danach = mod.handballOverview().teams[0].next_match!.live!;
    expect(danach.aufstellung).toHaveLength(1);
    // Dieselbe Minute der Quelle: Die Uhr zählt vom ersten Sehen weiter, nicht vom letzten Abruf.
    expect(danach.uhr_seit).toBe(uhrSeit);
  });

  it('holt kurz vor dem Anwurf schon die Aufstellung, aber noch keinen Zwischenstand', async () => {
    trageTeamEin();
    legeSpiel({ starts_at: new Date(Date.now() + 3 * 60 * 1000).toISOString() });
    const f = quelle([spiel({ id: 'm1', date: quellzeit(Date.now() + 3 * 60 * 1000) })]);
    const davor = f.getMockImplementation()!;
    f.mockImplementation((url: string) => String(url).includes('/lineups')
      ? Promise.resolve(antwort({ data: { local: { team: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, players: [{ player: { id: 'p-lieck' }, number: 25 }], staff: [] }, visitor: { team: { id: 96300, name: 'HV ERFTSTADT' }, players: [], staff: [] } } }))
      : davor(url));
    await mod.syncHandballTeams();
    const m = mod.handballOverview().teams[0].next_match!;
    expect(m.is_live).toBe(false);
    expect(m.vorab_aufstellung).toEqual([expect.objectContaining({ playerId: 'p-lieck', number: 25 })]);
    expect(f.mock.calls.filter(c => String(c[0]).includes('/events'))).toHaveLength(0);
  });
});

describe('Zahlen und Namen stimmen (Labels, maskierte Namen, Testspiele)', () => {
  it('hängt bei gleichen Labels im selben Bereich die Liga an — auch bei von Hand gleich benannten', () => {
    trageTeamEin('96254=D-Jugend (RTV), 96300=D-Jugend (RTV)');
    legeSpiel({ competition_name: 'Kreisoberliga wD', championship_name: 'D-Jugend' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', competition_name: 'Kreisliga wD', championship_name: 'D-Jugend' });
    expect(mod.handballOverview().teams.map(t => t.label)).toEqual(['D-Jugend (RTV) · Kreisoberliga wD', 'D-Jugend (RTV) · Kreisliga wD']);
  });

  it('wiederholt den Namen nicht, wenn das Label ihn schon trägt', () => {
    trageTeamEin('96254=HSG Wölfe Voreifel,96300=HSG Wölfe Voreifel');
    legeSpiel({ competition_name: 'Kreisoberliga wD' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', competition_name: 'Kreisliga wD' });
    for (const t of mod.handballOverview().teams) expect(t.name).toBe(t.label);
  });

  it('nummeriert gleiche Labels in derselben Liga und lässt gleiche Labels verschiedener Bereiche in Ruhe', () => {
    trageTeamEin('96254=E-Jugend, 96300=E-Jugend');
    legeSpiel({ competition_name: 'Kreisliga E', championship_name: 'E-Jugend' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', competition_name: 'Kreisliga E', championship_name: 'E-Jugend' });
    expect(mod.handballOverview().teams.map(t => t.label)).toEqual(['E-Jugend · Kreisliga E', 'E-Jugend · Kreisliga E (2)']);
    dbRef.delete(schemaRef.handball_team_match).run();
    trageTeamEin('96254=C-Jugend, 96300=C-Jugend');
    legeSpiel({ competition_name: 'Kreisoberliga mC', championship_name: 'C-Jugend' });
    legeSpiel({ id: '96300:m2', match_id: 'm2', team_id: '96300', home_id: '96300', competition_name: 'Oberliga weibliche Jugend C', championship_name: 'C-Jugend' });
    expect(mod.handballOverview().teams.map(t => `${t.group}:${t.label}`)).toEqual(['jungen:C-Jugend', 'maedchen:C-Jugend']);
  });

  it('zeigt einen im Kader maskierten Namen als Rückennummer, nicht als Sternchen', () => {
    trageTeamEin();
    const zeile = (id: string, first: string, last: string, number: number | null) => dbRef.insert(schemaRef.handball_roster).values({
      id: `${TEAM}:${id}`, team_id: TEAM, player_id: id, first_name: first, last_name: last, number, role: 'player', season_id: 2627, updated_at: new Date().toISOString(),
    } as never).run();
    zeile('p1', '*', '*', 7);
    zeile('p2', 'David', 'Runge', 9);
    zeile('p3', '*', '*', null);
    expect(mod.rosterFor(TEAM).map(r => r.name)).toEqual(['Nr. 7', 'David Runge', 'Nr. ?']);
  });

  it('zählt Testspiele nicht in die Saisonbilanz — außer es gibt nur Testspiele', async () => {
    const { textSaison, alsKlartext } = await import('../lib/handballBotTexts');
    trageTeamEin();
    const vor = (tage: number) => new Date(Date.now() - tage * 86_400_000).toISOString();
    legeSpiel({ id: `${TEAM}:t1`, match_id: 't1', starts_at: vor(30), status: 'finished', competition_name: 'Testspiele Senioren m/w', score_home: 30, score_away: 10 });
    expect(alsKlartext(textSaison(mod.handballOverview().teams[0]))[1]).toBe('1 Spiel: 1 Siege, 0 Unentschieden, 0 Niederlagen · 2:0 Punkte');
    legeSpiel({ id: `${TEAM}:l1`, match_id: 'l1', starts_at: vor(7), status: 'finished', score_home: 20, score_away: 25 });
    const zeilen = alsKlartext(textSaison(mod.handballOverview().teams[0]));
    expect(zeilen[1]).toBe('1 Spiel: 0 Siege, 0 Unentschieden, 1 Niederlagen · 0:2 Punkte · ohne 1 Testspiel');
    expect(zeilen.join(' | ')).not.toContain('Höchster Sieg');
  });
});

describe('Logos, die es nicht gibt', () => {
  it('fragt ein gescheitertes Logo erst nach einem Tag wieder — je Adresse, nicht je Takt', async () => {
    trageTeamEin();
    const tot = 'https://handball360.isquad.de/images/afiliacion_clubs/8466/square_x.jpg';
    legeSpiel({ home_logo_url: tot, away_logo_url: tot });
    quelle([spiel({ local: { id: 96254, name: 'HSG WÖLFE VOREIFEL', club: { logo: tot } }, visitor: { id: 96300, name: 'HV ERFTSTADT', club: { logo: tot } } })]);
    logoAbrufe.length = 0;
    await mod.syncHandballTeams(true);
    // Beide Mannschaften tragen dieselbe Adresse: ein Abruf, danach gesperrt.
    expect(logoAbrufe.filter(u => u === tot)).toHaveLength(1);
    await mod.syncHandballTeams(true);
    expect(logoAbrufe.filter(u => u === tot)).toHaveLength(1);
  });
});

