/**
 * Client für handball.net (Wiki „Handball-Verfolgung (handball.net)“).
 *
 * Geprüft wird, was beim Bauen nicht selbstverständlich war: dass die
 * Ortszeit der Quelle richtig nach UTC kommt (Sommer- wie Winterzeit), dass
 * die durchgehend groß geschriebenen Namen lesbar werden, ohne Kürzel zu
 * verlieren, dass das Token aus der Seite gelesen wird und bei 403 einmal
 * frisch geholt wird, und dass eine leere Antwort ein Fehlschlag ist.
 */

import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import {
  parseClientToken,
  sourceTimeToUtc,
  schoenerName,
  mapMatch,
  fetchTeamMatches,
  fetchActiveSeason,
  fetchRoster,
  fetchLineups,
  fetchStandingsWithHistory,
  klassifiziereHandballFehler,
  __resetHandballTokenForTests, __resetHandballNetStatsForTests, getHandballNetStats,
  halbzeitAus, torfolgeAus, ereignisArt, liveStandAus,
} from '../lib/handballNetClient';

const ORIGINAL_FETCH = global.fetch;
const SEITE = '<html><head><meta name="client-token" content="1790479060167.abc.def"></head></html>';

function antwort(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json' },
  });
}

function rohesSpiel(over: Record<string, unknown> = {}) {
  return {
    id: 577132,
    round: 3,
    date: '2026-09-26T15:30:00+00:00',
    status: { id: 1, name: 'Finalizado', is_live: false, is_finished: true },
    phase: {
      id: 12800, name: 'Kreisoberliga mB', season_id: 2627,
      competition: { name: 'Kreisoberliga mB', championship: { name: 'B-JUGEND' } },
    },
    local: { id: 96301, name: 'TV PALMERSHEIM II' },
    visitor: { id: 96254, name: 'HSG WÖLFE VOREIFEL' },
    result: { local: 22, visitor: 30 },
    field: { name: 'PETER-WEBER-HALLE KUCHENHEIM', installation: { address: 'MüNSTERSTRASSE 22/24, 53881 EUSKIRCHEN' } },
    ...over,
  };
}

beforeEach(() => {
  __resetHandballTokenForTests();
  // Kein echtes Netz im Test: Ein Abruf, den kein Test vorsieht, scheitert sofort statt
  // je nach Umgebung bei handball.net zu landen (in CI langsam bis zum Timeout).
  global.fetch = vi.fn().mockRejectedValue(new Error('Kein Netz im Test')) as unknown as typeof fetch;
});

afterAll(() => {
  global.fetch = ORIGINAL_FETCH;
});

describe('Zeit', () => {
  it('liest die Ziffern der Quelle als Ortszeit — Sommerzeit', () => {
    expect(sourceTimeToUtc('2026-09-26T15:30:00+00:00')).toBe('2026-09-26T13:30:00.000Z');
  });

  it('… und Winterzeit', () => {
    expect(sourceTimeToUtc('2026-11-07T18:00:00+00:00')).toBe('2026-11-07T17:00:00.000Z');
  });

  it('lehnt Unlesbares ab, statt „jetzt" zu nehmen', () => {
    expect(() => sourceTimeToUtc('gestern')).toThrow(/unlesbare Zeitangabe/);
  });
});

describe('Namen', () => {
  it('macht Großschreibung lesbar und lässt Kürzel stehen', () => {
    expect(schoenerName('HSG WÖLFE VOREIFEL')).toBe('HSG Wölfe Voreifel');
    expect(schoenerName('TV PALMERSHEIM II')).toBe('TV Palmersheim II');
    expect(schoenerName('TVE BAD MÜNSTEREIFEL')).toBe('TVE Bad Münstereifel');
    expect(schoenerName('GTV/PHV/BJSG III')).toBe('GTV/PHV/BJSG III');
    expect(schoenerName('PETER-WEBER-HALLE KUCHENHEIM')).toBe('Peter-Weber-Halle Kuchenheim');
  });

  it('fasst nichts an, was schon Kleinbuchstaben hat', () => {
    expect(schoenerName('TuS Niederpleis mB')).toBe('TuS Niederpleis mB');
    expect(schoenerName('HSG Siebengebirge-Thomasberg II')).toBe('HSG Siebengebirge-Thomasberg II');
  });

  it('zählt Umlaute nicht als Kleinbuchstaben — die Quelle schreibt „MüNSTERSTRASSE"', () => {
    expect(schoenerName('MüNSTERSTRASSE 22/24, 53881 EUSKIRCHEN')).toBe('Münsterstrasse 22/24, 53881 Euskirchen');
  });
});

describe('Abbildung', () => {
  it('bildet ein beendetes Spiel samt Halle ab', () => {
    const m = mapMatch(rohesSpiel() as never);
    expect(m.id).toBe('577132');
    expect(m.status).toBe('finished');
    expect(m.startsAt).toBe('2026-09-26T13:30:00.000Z');
    expect(m.homeName).toBe('TV Palmersheim II');
    expect(m.awayName).toBe('HSG Wölfe Voreifel');
    expect(m.scoreHome).toBe(22);
    expect(m.scoreAway).toBe(30);
    expect(m.championshipName).toBe('B-Jugend');
    expect(m.venueName).toBe('Peter-Weber-Halle Kuchenheim');
    expect(m.venueAddress).toBe('Münsterstrasse 22/24, 53881 Euskirchen');
  });

  it('nimmt Koordinaten, Spielberichtsbogen und Vereinslogo mit — Logos nur von den Hosts der Quelle', () => {
    const m = mapMatch(rohesSpiel({
      report: 'https://handball360.isquad.de/dhb_acta_completa_pdf.php?id_partido=577132',
      field: { name: 'HALLE', installation: { address: 'X 1', latitude: '50.6464842', longitude: '6.831915' } },
      local: { id: 96301, name: 'TV PALMERSHEIM II', club: { logo: 'https://handball360.isquad.de/images/afiliacion_clubs/8364/a.jpg' } },
      visitor: { id: 96254, name: 'HSG WÖLFE VOREIFEL', club: { logo: 'https://evil.example/logo.jpg' } },
    }) as never);
    expect(m.venueLat).toBeCloseTo(50.6464842);
    expect(m.venueLon).toBeCloseTo(6.831915);
    expect(m.reportUrl).toContain('dhb_acta_completa_pdf');
    expect(m.homeLogoUrl).toContain('handball360.isquad.de');
    expect(m.awayLogoUrl).toBeNull();
    // Ohne Koordinaten: null, nicht 0.
    expect(mapMatch(rohesSpiel() as never).venueLat).toBeNull();
    expect(mapMatch(rohesSpiel({ field: { installation: { latitude: '0', longitude: '0' } } }) as never).venueLat).toBeNull();
  });

  it('kennt die spanischen und deutschen Statuswörter', () => {
    const status = (name: string, flags: Record<string, boolean> = {}) =>
      mapMatch(rohesSpiel({ status: { id: 0, name, ...flags }, result: null }) as never).status;
    expect(status('Pendiente')).toBe('scheduled');
    expect(status('Verschoben')).toBe('postponed');
    expect(status('Aplazado')).toBe('postponed');
    expect(status('Suspendido')).toBe('cancelled');
    expect(status('En progreso', { is_live: true })).toBe('live');
    expect(status('Finalizado por sancion', { is_finished: true })).toBe('finished');
    expect(status('Irgendwas Neues')).toBe('other');
  });
});

describe('Token und Abruf', () => {
  it('liest das Token aus der Seite', () => {
    expect(parseClientToken(SEITE)).toBe('1790479060167.abc.def');
    expect(parseClientToken('<html></html>')).toBeNull();
  });

  it('holt erst die Seite, dann die API mit dem Token — und behält das Token', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ data: [{ id: 2627, name: 'Saison 2026/2027', is_active: true }] }))
      .mockResolvedValueOnce(antwort({ data: [rohesSpiel()] }));
    global.fetch = f as unknown as typeof fetch;

    const saison = await fetchActiveSeason();
    expect(saison.id).toBe(2627);
    const spiele = await fetchTeamMatches('96254', 2627);
    expect(spiele).toHaveLength(1);

    // Seite + zwei API-Aufrufe — kein zweites Laden der Seite.
    expect(f).toHaveBeenCalledTimes(3);
    const apiInit = f.mock.calls[1][1] as RequestInit;
    expect((apiInit.headers as Record<string, string>)['x-client-token']).toBe('1790479060167.abc.def');
    expect(String(f.mock.calls[2][0])).toContain('team_id=96254');
  });

  it('holt bei 403 einmal ein frisches Token und gibt dann auf', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ error: 'Forbidden' }, 403))
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ error: 'Forbidden' }, 403));
    global.fetch = f as unknown as typeof fetch;

    await expect(fetchActiveSeason()).rejects.toMatchObject({ name: 'HandballBlockedError' });
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('wertet eine Drosselung beim Laden der Seite als vorübergehend (ARC-2-305)', async () => {
    global.fetch = vi.fn().mockResolvedValue(antwort('', 429)) as unknown as typeof fetch;
    await expect(fetchActiveSeason()).rejects.toMatchObject({ name: 'HandballTransientError' });
  });

  it('meldet eine Seite ohne Token als Fehlschlag', async () => {
    global.fetch = vi.fn().mockResolvedValue(antwort('<html>neu gebaut</html>')) as unknown as typeof fetch;
    await expect(fetchActiveSeason()).rejects.toMatchObject({ name: 'HandballEmptyError' });
  });

  it('nimmt null Spiele nicht als spielfreie Saison', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ data: [] })) as unknown as typeof fetch;
    await expect(fetchTeamMatches('123', 2627)).rejects.toMatchObject({ name: 'HandballEmptyError' });
  });

  it('scheitert laut, wenn die Antwort nicht mehr die erwartete Gestalt hat', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(
      String(url).includes('/api/new/') ? antwort({ data: [{ id: 1, datum: '2026-09-26' }] }) : antwort(SEITE),
    )) as unknown as typeof fetch;
    const err = await fetchTeamMatches('96254', 2627).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe('HandballEmptyError');
    expect((err as Error).message).toContain('/api/new/matches');
    expect((err as Error).message).toContain('data.0.date');
    expect(klassifiziereHandballFehler(err)).toBe('auth_error');
  });

  it('zählt Abrufe, Fehlschläge und den letzten Erfolg', async () => {
    __resetHandballNetStatsForTests();
    global.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(
      String(url).includes('/api/new/') ? antwort({ data: [{ id: 2627, name: 's', is_active: true }] }) : antwort(SEITE),
    )) as unknown as typeof fetch;
    await fetchActiveSeason();
    expect(getHandballNetStats()).toMatchObject({ requests: 1, failures: 0 });
    expect(getHandballNetStats().last_ok_at).not.toBeNull();
    global.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(
      String(url).includes('/api/new/') ? antwort({ error: 'x' }, 500) : antwort(SEITE),
    )) as unknown as typeof fetch;
    await fetchActiveSeason().catch(() => undefined);
    expect(getHandballNetStats()).toMatchObject({ requests: 2, failures: 1 });
  });

  it('ordnet Leere und Sperre dem Zugang zu, alles andere dem Vorübergehenden', () => {
    const e = (name: string) => Object.assign(new Error('x'), { name });
    expect(klassifiziereHandballFehler(e('HandballBlockedError'))).toBe('auth_error');
    expect(klassifiziereHandballFehler(e('HandballEmptyError'))).toBe('auth_error');
    expect(klassifiziereHandballFehler(e('HandballTransientError'))).toBe('transient_error');
    expect(klassifiziereHandballFehler(new Error('HTTP 418'))).toBe('transient_error');
  });
});

describe('Kader und Aufstellung', () => {
  it('liest den Kader mit Namen, Nummer und Rolle', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ data: [
        { dorsal: '25', rol: { id: 0, name: 'SPIELER' }, user: { id: '0qzndy7', first_name: 'Eskil', last_name: 'Lieck' } },
        { dorsal: null, rol: { id: 0, name: 'SPIELER' }, user: { id: '0uficne', first_name: 'Simon', last_name: 'Heinemann' } },
        { dorsal: null, rol: { id: 1, name: 'TRAINER' }, user: { id: '0szu0lx', first_name: 'Frank', last_name: 'Kalenborn' } },
      ] })) as unknown as typeof fetch;
    const kader = await fetchRoster('96254', 2627);
    expect(kader).toEqual([
      { playerId: '0qzndy7', firstName: 'Eskil', lastName: 'Lieck', number: 25, role: 'player' },
      { playerId: '0uficne', firstName: 'Simon', lastName: 'Heinemann', number: null, role: 'player' },
      { playerId: '0szu0lx', firstName: 'Frank', lastName: 'Kalenborn', number: null, role: 'staff' },
    ]);
  });

  it('trägt die Spieler-ID der Aufstellung mit — die Brücke zum Kader', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ data: {
        local: { team: { id: 96254, name: 'HSG WÖLFE VOREIFEL' }, players: [
          { player: { id: '0qzndy7', first_name: '*', last_name: '*' }, number: 25, is_captain: true, goals: 7, seven_meter_goals: 1 },
          { player: { id: '0szu0lx' }, number: 0, is_staff: true },
        ], staff: [{ is_staff: true }] },
        visitor: { team: { id: 96301, name: 'TV PALMERSHEIM II' }, players: [], staff: [] },
      } })) as unknown as typeof fetch;
    const lu = await fetchLineups('577132');
    expect(lu.home.players).toEqual([{ playerId: '0qzndy7', number: 25, isGoalkeeper: false, isCaptain: true, goals: 7, sevenMeterGoals: 1, sevenMeterAttempts: 0, twoMinutes: 0 }]);
    expect(lu.home.staffCount).toBe(1);
  });
});

describe('Tabelle', () => {
  it('behält nur den jüngsten Spieltag — die Quelle liefert eine Tabelle je Spieltag', async () => {
    const zeile = (round: number, position: number, name: string, points: number) => ({
      round, position, team: { id: position, name }, played: round, won: 0, drawn: 0, lost: 0,
      goals_for: 0, goals_against: 0, goals_diff: 0, points,
    });
    global.fetch = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ data: [
        zeile(1, 1, 'A', 2), zeile(1, 2, 'B', 0),
        zeile(3, 1, 'B', 4), zeile(3, 2, 'A', 2),
        zeile(2, 1, 'A', 2), zeile(2, 2, 'B', 2),
      ] })) as unknown as typeof fetch;
    const { current: rows } = await fetchStandingsWithHistory(12800, 2627);
    expect(rows.map(r => `${r.round}:${r.position}:${r.teamName}:${r.points}`)).toEqual(['3:1:B:4', '3:2:A:2']);
  });

  it('behält die gespielten Spieltage als Verlauf und wirft die wiederholten weg', async () => {
    const zeile = (round: number, position: number, name: string, played: number, points: number) => ({
      round, position, team: { id: name === 'A' ? 1 : 2, name }, played, won: 0, drawn: 0, lost: 0,
      goals_for: 0, goals_against: 0, goals_diff: 0, points,
    });
    global.fetch = vi.fn()
      .mockResolvedValueOnce(antwort(SEITE))
      .mockResolvedValueOnce(antwort({ data: [
        zeile(1, 1, 'A', 1, 2), zeile(1, 2, 'B', 1, 0),
        zeile(2, 1, 'B', 2, 2), zeile(2, 2, 'A', 2, 2),
        // Spieltag 3 und 4: noch nicht gespielt, wiederholen den Stand nach dem zweiten.
        zeile(3, 1, 'B', 2, 2), zeile(3, 2, 'A', 2, 2),
        zeile(4, 1, 'B', 2, 2), zeile(4, 2, 'A', 2, 2),
      ] })) as unknown as typeof fetch;
    const { current, history } = await fetchStandingsWithHistory(12800, 2627);
    expect(current.map(r => `${r.round}:${r.position}:${r.teamName}`)).toEqual(['2:1:B', '2:2:A']);
    expect(history.map(r => `${r.round}:${r.position}:${r.teamName}`)).toEqual(['1:1:A', '1:2:B', '2:1:B', '2:2:A']);
  });
});

describe('Gespielte Spieltage bei ungerader Mannschaftszahl (ARC-3-104)', () => {
  /** Sieben Mannschaften, jede Runde hat eine spielfrei; `gespielt` Runden sind vorbei, `extra` Spiele in einer späteren vorgezogen. */
  const staffel = (gespielt: number, extra: { runde: number; teams: number[] } | null = null, ausgefallen: number[] = []) => {
    const zahl = Array.from({ length: 7 }, () => 0);
    const data: unknown[] = [];
    for (let runde = 1; runde <= 14; runde++) {
      for (let t = 0; t < 7; t++) {
        const normal = runde <= gespielt && !ausgefallen.includes(runde) && t !== (runde - 1) % 7;
        if (normal || (extra?.runde === runde && extra.teams.includes(t))) zahl[t]!++;
      }
      zahl.forEach((played, t) => data.push({ round: runde, position: t + 1, team: { id: 100 + t, name: `T${t}` }, played, won: 0, drawn: 0, lost: 0, goals_for: 0, goals_against: 0, goals_diff: 0, points: 0 }));
    }
    return { data };
  };
  const holen = async (body: unknown) => {
    global.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(antwort(String(url).includes('/api/new/') ? body : SEITE))) as unknown as typeof fetch;
    const { current, history } = await fetchStandingsWithHistory(1, 2627);
    return { runden: [...new Set(history.map(r => r.round))], spieltag: current[0]!.round };
  };
  const bis = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  it('führt den Verlauf über die Hinrunde hinaus', async () => {
    for (const n of [1, 7, 10, 14]) expect(await holen(staffel(n))).toEqual({ runden: bis(n), spieltag: n });
    expect(await holen(staffel(0))).toEqual({ runden: [], spieltag: 0 });
  });

  it('lässt eine ausgefallene Runde aus und zählt ein vorgezogenes Spiel nicht als Spieltag', async () => {
    expect(await holen(staffel(5, null, [4]))).toEqual({ runden: [1, 2, 3, 5], spieltag: 5 });
    expect(await holen(staffel(5, { runde: 12, teams: [0, 1] }))).toEqual({ runden: bis(5), spieltag: 5 });
    // Das erste Spiel des nächsten Spieltags beginnt ihn.
    expect(await holen(staffel(5, { runde: 6, teams: [0, 1] }))).toEqual({ runden: bis(6), spieltag: 6 });
  });
});

describe('Frist einer Antwort (ARC-3-106)', () => {
  it('bricht ab, wenn der Antwortkörper stockt, und nennt es vorübergehend', async () => {
    const { createServer } = await import('node:http');
    const server = createServer((req, res) => {
      if (!req.url!.includes('/api/new/')) { res.end(SEITE); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"data":[');
    });
    await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); });
    const basis = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    global.fetch = ((url: string, init: RequestInit) => ORIGINAL_FETCH(basis + new URL(url).pathname, init)) as unknown as typeof fetch;
    const echt = AbortSignal.timeout.bind(AbortSignal);
    const fristen: number[] = [];
    const spion = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => { fristen.push(ms); return echt(300); });
    try {
      const fehler = await fetchActiveSeason().then(() => null, (e: unknown) => e);
      expect(fristen).toEqual([15_000, 15_000]);
      expect((fehler as Error).message).toContain('antwortet nicht');
      expect(klassifiziereHandballFehler(fehler)).toBe('transient_error');
    } finally {
      spion.mockRestore();
      server.closeAllConnections();
      await new Promise(r => { server.close(r); });
    }
  });
});

describe('Torfolge', () => {
  const tor = (block: string, local: number, visitor: number, name = 'Tor') => ({ block, event_type: { name, is_goal: true }, score: { local, visitor } });

  it('liest den Halbzeitstand erst, wenn die zweite Halbzeit begonnen hat', () => {
    // Läuft noch: kein Halbzeitstand, aber der jüngste Stand.
    const laeuft = halbzeitAus([tor(' 1. Halbzeit', 1, 0), tor(' 1. Halbzeit', 13, 12)]);
    expect(laeuft.halftime).toBeNull();
    expect(laeuft.latest).toEqual({ home: 13, away: 12 });
    expect(laeuft.count).toBe(2);
    // Zweite Halbzeit da: der letzte Stand des ersten Blocks ist die Halbzeit.
    const pause = halbzeitAus([tor(' 1. Halbzeit', 13, 12), tor(' 2. Halbzeit', 14, 12)]);
    expect(pause.halftime).toEqual({ home: 13, away: 12 });
    // Oder ein „Ende"-Ereignis im ersten Block.
    const ende = halbzeitAus([tor(' 1. Halbzeit', 13, 12), tor(' 1. Halbzeit', 13, 12, 'Ende Teil')]);
    expect(ende.halftime).toEqual({ home: 13, away: 12 });
    expect(halbzeitAus([]).halftime).toBeNull();
    // Dieselbe Torfolge als Liste für den Spielverlauf: Minute über beide Halbzeiten, Stand, Tor ja/nein; ohne Stand fällt ein Ereignis weg.
    const liste = torfolgeAus([tor(' 1. Halbzeit', 1, 0), { minute: '03:00', block: ' 2. Halbzeit', event_type: { id: 9, name: '2 Minuten', is_goal: false }, score: { local: 1, visitor: 0 } }, { minute: '04:00', block: ' 2. Halbzeit' }]);
    expect(liste).toHaveLength(2);
    expect(liste[0]).toMatchObject({ home: 1, away: 0, block: '1. Halbzeit' });
    expect(liste[1]).toMatchObject({ minute: 28, home: 1, away: 0, goal: false, block: '2. Halbzeit' });
  });

  it('liest den nachgebauten Verlauf des Live-Spiels vom 29.11.2026 ohne offene Ereignisnamen', async () => {
    const { readFileSync } = await import('fs');
    const roh = JSON.parse(readFileSync(new URL('./fixtures/live-ereignisse-2026-11-29.json', import.meta.url), 'utf8'));
    const stand = liveStandAus(roh.data);
    expect(stand.items.map(e => e.kind)).toEqual(['anpfiff', 'tor', 'tor', 'zeitstrafe', 'siebenmeter_fehlwurf', 'auszeit', 'halbzeit', 'anpfiff', 'tor']);
    // Nur Verwaltungsmeldungen bleiben ohne Zuordnung — kommt ein neuer Name dazu, fällt er hier auf.
    expect(stand.unbekannt.sort()).toEqual(['Offizieller entfernt', 'Offizieller hinzugefügt', 'Schnelle Anmeldung', 'Spieler aufgestellt']);
    expect(stand.torArten).toEqual([]);
    expect(stand).toMatchObject({ home: 1, away: 2, halftime: { home: 1, away: 1 } });
    // Ein 7m-Tor erkennt die Seite am Namen und meldet ihn als Tor-Art.
    const sieben = liveStandAus([{ minute: '03:00', block: ' 1. Halbzeit', event_type: { name: 'Siebenmeter Tor', is_goal: true }, score: { local: 1, visitor: 0 } }]);
    expect(sieben.items[0]).toMatchObject({ kind: 'tor', siebenmeter: true });
    expect(sieben.torArten).toEqual(['Siebenmeter Tor']);
  });

  it('erkennt Zeitstrafen, Verwarnungen und Disqualifikationen am Namen und meldet Unbekanntes', () => {
    const art = (name: string, is_goal = false) => ereignisArt({ name, is_goal });
    expect(art('Tor', true)).toBe('tor');
    expect(art('7m-Tor', true)).toBe('tor');
    expect(art('2 Minuten')).toBe('zeitstrafe');
    expect(art('Zeitstrafe')).toBe('zeitstrafe');
    expect(art('Exclusión 2 min')).toBe('zeitstrafe');
    expect(art('Verwarnung')).toBe('verwarnung');
    expect(art('Gelbe Karte')).toBe('verwarnung');
    expect(art('Amonestación')).toBe('verwarnung');
    expect(art('Disqualifikation')).toBe('disqualifikation');
    expect(art('Rote Karte')).toBe('disqualifikation');
    expect(art('Descalificación')).toBe('disqualifikation');
    // So heißen sie im Live-Spiel am 29.11.2026.
    expect(art('Zwei Minuten')).toBe('zeitstrafe');
    expect(art('Auszeit')).toBe('auszeit');
    expect(art('Siebenmeter Fehlwurf')).toBe('siebenmeter_fehlwurf');
    expect(art('Anpfiff')).toBe('anpfiff');
    expect(art('Startseite Teil')).toBe('anpfiff');
    expect(art('Halbzeit')).toBe('halbzeit');
    for (const ohne of ['Spieler aufgestellt', 'Offizieller hinzugefügt', 'Offizieller entfernt', 'Schnelle Anmeldung']) expect(art(ohne)).toBeNull();
    const stand = liveStandAus([
      { minute: '00:00', block: ' 1. Halbzeit', event_type: { name: 'Startseite Teil' } },
      tor(' 1. Halbzeit', 1, 0),
      { minute: '04:00', block: ' 1. Halbzeit', event_type: { name: 'Verwarnung' }, player: { id: 'p1', number: 7 }, is_home: false },
      { minute: '05:00', block: ' 1. Halbzeit', event_type: { name: 'Auszeit' }, is_home: true },
      { minute: '05:30', block: ' 1. Halbzeit', event_type: { name: 'Spieler aufgestellt' } },
      tor(' 1. Halbzeit', 1, 1),
    ]);
    expect(stand.items.map(e => [e.kind, `${e.home}:${e.away}`, e.goal])).toEqual([['anpfiff', '0:0', false], ['tor', '1:0', true], ['verwarnung', '1:0', false], ['auszeit', '1:0', false], ['tor', '1:1', true]]);
    expect(stand.items[2]).toMatchObject({ number: 7, player_id: 'p1', is_home: false });
    expect(stand.unbekannt).toEqual(['Spieler aufgestellt']);
  });

});
