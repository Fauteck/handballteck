/**
 * Die Antworten für „gibt es nicht“ und für Fehler des Dienstes (`lib/fehlerSeite.ts`):
 * eine Seite für Menschen, JSON für alles andere, und nie der Text einer Ausnahme.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

process.env.PUBLIC_URL = 'https://handball.test.local';
delete process.env.TEAM_IDS;
delete process.env.ADMIN_PASSWORD;

let fastify: FastifyInstance;

beforeAll(async () => {
  const { runMigrations } = await import('../db/migrate');
  runMigrations();
  const { buildServer } = await import('../server');
  fastify = await buildServer({ logger: false });
  fastify.get('/__kaputt', async () => { throw new Error('SQLITE_ERROR: no such table geheim in /app/dist/db/index.js'); });
  await fastify.ready();
});

afterAll(async () => {
  await fastify.close();
});

const alsBrowser = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

describe('Nicht gefunden', () => {
  it('zeigt im Browser eine Seite mit dem Weg zur Startseite — für Unbekanntes wie für eine fehlende Mannschaft', async () => {
    for (const url of ['/gibt/es/nicht', '/12345/', '/settings']) {
      const res = await fastify.inject({ method: 'GET', url, headers: alsBrowser });
      expect(res.statusCode, url).toBe(404);
      expect(res.headers['content-type'], url).toContain('text/html');
      expect(res.headers['cache-control'], url).toBe('no-store');
      expect(res.body, url).toContain('<html lang="de">');
      expect(res.body, url).toContain('<a href="/">Zur Startseite</a>');
    }
  });

  it('antwortet allen anderen mit JSON', async () => {
    for (const url of ['/gibt/es/nicht', '/12345/app.js']) {
      const res = await fastify.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found', message: 'Diese Seite gibt es nicht.' });
    }
    const post = await fastify.inject({ method: 'POST', url: '/gibt/es/nicht', headers: alsBrowser, payload: {} });
    expect(post.statusCode).toBe(404);
    expect(post.headers['content-type']).toContain('application/json');
  });

  it('drosselt auch unbekannte Adressen', async () => {
    let letzte = 0;
    for (let i = 0; i < 125; i++) letzte = (await fastify.inject({ method: 'GET', url: `/nichts/${i}`, remoteAddress: '203.0.113.201' })).statusCode;
    expect(letzte).toBe(429);
  });

  it('der Stilblock der Seite ist von der CSP gedeckt, ohne unsafe-inline', async () => {
    const { FEHLERSEITE_STIL_HASH } = await import('../lib/fehlerSeite');
    const res = await fastify.inject({ method: 'GET', url: '/gibt/es/nicht', headers: alsBrowser });
    const csp = String(res.headers['content-security-policy']);
    const stil = /style-src ([^;]*)/.exec(csp)?.[1] ?? '';
    expect(stil).toContain(FEHLERSEITE_STIL_HASH);
    expect(res.body).not.toMatch(/ style="/);
    expect(res.body.match(/<style>/g)).toHaveLength(1);
  });
});

describe('Fehler des Dienstes', () => {
  it('nennt den Text der Ausnahme nicht — weder als Seite noch als JSON', async () => {
    const json = await fastify.inject({ method: 'GET', url: '/__kaputt' });
    expect(json.statusCode).toBe(500);
    expect(json.json()).toMatchObject({ error: 'internal' });
    expect(json.body).not.toContain('SQLITE');
    const seite = await fastify.inject({ method: 'GET', url: '/__kaputt', headers: alsBrowser });
    expect(seite.statusCode).toBe(500);
    expect(seite.headers['content-type']).toContain('text/html');
    expect(seite.body).not.toContain('SQLITE');
    expect(seite.body).toContain('Zur Startseite');
  });

  it('lässt Fehler des Aufrufers, wie sie sind', async () => {
    const res = await fastify.inject({ method: 'POST', url: '/push', headers: { 'content-type': 'application/json' }, payload: '{kaputt' });
    expect(res.statusCode).toBe(400);
  });
});

describe('Zugriffsprotokoll (OBS-4-109)', () => {
  it('schweigt bei Erfolg und schreibt je Fehler genau eine Zeile mit reqId', async () => {
    const zeilen: Array<Record<string, unknown>> = [];
    const { buildServer } = await import('../server');
    const laut = await buildServer({ logger: { level: 'info', stream: { write: (z: string) => { zeilen.push(JSON.parse(z) as Record<string, unknown>); } } } });
    laut.get('/__kaputt', async () => { throw new Error('innen kaputt'); });
    // Hängt, bis der Aufrufer auflegt. Seine Frist läuft ab der Ankunft hier: Ab dem Absenden gezählt,
    // fehlten unter Last die paar Millisekunden bis zur Schwelle, und der Test fiel ohne Grund durch.
    const auflegen = new Map<string, () => void>();
    laut.all('/__haengt', async (request, reply) => {
      setTimeout(() => auflegen.get(String(request.headers['x-wer']))?.(), Number(request.headers['x-frist']));
      await new Promise(r => reply.raw.once('close', r));
      return reply.send('ok');
    });
    laut.get('/__voll', async (_request, reply) => reply.code(503).send({ error: 'voll' }));
    laut.get('/__langsam', async (_request, reply) => { await new Promise(r => setTimeout(r, 1050)); return reply.send('ok'); });
    try {
      for (let i = 0; i < 100; i++) expect((await laut.inject({ url: '/robots.txt', remoteAddress: `10.0.0.${i}` })).statusCode).toBe(200);
      expect(zeilen).toEqual([]);
      const nach = async (url: string): Promise<Array<Record<string, unknown>>> => { zeilen.length = 0; await laut.inject({ url }); return [...zeilen]; };
      const fuenfhundert = await nach('/__kaputt');
      expect(fuenfhundert).toHaveLength(1);
      expect(fuenfhundert[0]).toMatchObject({ level: 50, reqId: expect.any(String), req: { url: '/__kaputt' } });
      expect(String(fuenfhundert[0]!.err)).toContain('innen kaputt');
      const voll = await nach('/__voll');
      expect(voll).toHaveLength(1);
      expect(voll[0]).toMatchObject({ reqId: expect.any(String), res: { statusCode: 503 } });
      expect(await nach('/gibt/es/nicht')).toHaveLength(1);
      // Ab einer Sekunde eine Zeile, ob beantwortet oder vom Aufrufer abgebrochen; darunter keine.
      const adresse = await laut.listen({ port: 0, host: '127.0.0.1' });
      zeilen.length = 0;
      const abgebrochen = (wer: string, frist: number, init: RequestInit = {}): Promise<unknown> => {
        const abbruch = new AbortController();
        auflegen.set(wer, () => abbruch.abort());
        return fetch(`${adresse}/__haengt`, { ...init, headers: { 'content-type': 'application/json', 'x-wer': wer, 'x-frist': String(frist) }, signal: abbruch.signal }).catch(() => undefined);
      };
      await Promise.all([
        laut.inject({ url: '/__langsam' }),
        abgebrochen('kurz', 100),
        abgebrochen('lang', 1050),
        abgebrochen('lang-post', 1050, { method: 'POST', body: '{}' }),
      ]);
      await vi.waitFor(() => expect(zeilen).toHaveLength(3));
      const zeile = (method: string, url: string) => expect.objectContaining({ req: expect.objectContaining({ url, method }) });
      expect(zeilen.filter(z => z.msg !== 'Anfrage abgebrochen')).toEqual([zeile('GET', '/__langsam')]);
      const abbrueche = zeilen.filter(z => z.msg === 'Anfrage abgebrochen');
      expect(abbrueche).toHaveLength(2);
      expect(abbrueche).toEqual(expect.arrayContaining([zeile('GET', '/__haengt'), zeile('POST', '/__haengt')]));
    } finally { await laut.close(); }
  });
});
