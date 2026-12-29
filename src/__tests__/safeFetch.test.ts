/**
 * Der gehärtete Abruf (`lib/safeFetch.ts`) und die Adressprüfung (`lib/ssrf.ts`) —
 * ohne echtes Netz: Namen löst ein eingesetzter Resolver auf, und die Frist prüft ein
 * Server auf der eigenen Maschine.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { assertUrlFetchable, bildMimeTyp, requestOnce, SsrfBlockedError } from '../lib/safeFetch';
import { isPrivateHost, isSafeExternalUrl } from '../lib/ssrf';

describe('bildMimeTyp', () => {
  it('nimmt die Endung nur, wenn die Antwort keinen Typ nennt (SEC-3-300)', () => {
    expect(bildMimeTyp('image/png', 'https://x.de/a.jpg')).toBe('image/png');
    expect(bildMimeTyp(null, 'https://x.de/a.jpg?v=1')).toBe('image/jpeg');
    expect(bildMimeTyp('application/octet-stream', 'https://x.de/a.webp')).toBe('image/webp');
    expect(bildMimeTyp('text/html', 'https://x.de/a.jpg')).toBeNull();
    expect(bildMimeTyp('image/svg+xml', 'https://x.de/a.png')).toBeNull();
  });
});

describe('isPrivateHost', () => {
  it('sperrt private, lokale und reservierte Adressen', () => {
    for (const h of [
      '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.180', '127.0.0.1', '127.8.8.8', '169.254.169.254',
      '0.0.0.0', '0.1.2.3', '100.64.0.1', '100.127.255.255', '198.18.0.1', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '[::1]',
      // IPv4 in IPv6, in beiden Schreibweisen
      '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:c0a8:b4',
      'localhost', '', null, undefined,
      // Zahlen, die getaddrinfo als Adresse liest
      '2130706433', '0x7f000001', '0177.0.0.1',
    ]) expect(isPrivateHost(h), String(h)).toBe(true);
  });

  it('lässt öffentliche Adressen und Namen durch — auch solche, die mit fc oder fd beginnen', () => {
    for (const h of [
      '8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '198.20.0.1', '217.160.74.3',
      '2a00:1450:4001:81b::200e', '::ffff:8.8.8.8', '::ffff:808:808',
      'fcm.googleapis.com', 'fdp.de', 'fc-example.de', 'www.handball.net', 'woelfevoreifel.clubdesk.com',
    ]) expect(isPrivateHost(h), h).toBe(false);
  });

  it('isSafeExternalUrl: nur http(s), keine Zugangsdaten, kein internes Ziel', () => {
    expect(isSafeExternalUrl('https://www.handball.net/x')).toBe(true);
    expect(isSafeExternalUrl('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isSafeExternalUrl('ftp://www.handball.net/x')).toBe(false);
    expect(isSafeExternalUrl('https://nutzer:pw@www.handball.net/')).toBe(false);
    expect(isSafeExternalUrl('http://[::ffff:127.0.0.1]/')).toBe(false);
    expect(isSafeExternalUrl('http://192.168.0.1/')).toBe(false);
  });
});

describe('assertUrlFetchable', () => {
  const zeigtAuf = (...adressen: string[]) => async () => adressen.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));

  it('pinnt die erste geprüfte Adresse', async () => {
    await expect(assertUrlFetchable('https://www.handball.net/', zeigtAuf('203.0.113.7'))).resolves.toEqual({ address: '203.0.113.7', family: 4 });
  });

  it('weist einen öffentlichen Namen ab, der auf eine interne Adresse zeigt — auch wenn nur eine von mehreren intern ist', async () => {
    for (const intern of ['192.168.0.180', '127.0.0.1', '::ffff:127.0.0.1', '::ffff:a00:1', 'fe80::1', '100.64.1.1']) {
      await expect(assertUrlFetchable('https://harmlos.example/', zeigtAuf('203.0.113.7', intern)), intern).rejects.toBeInstanceOf(SsrfBlockedError);
    }
  });

  it('weist ab, wenn der Name sich nicht auflösen lässt', async () => {
    await expect(assertUrlFetchable('https://gibtsnicht.example/', async () => { throw new Error('ENOTFOUND'); })).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertUrlFetchable('https://leer.example/', async () => [])).rejects.toBeInstanceOf(SsrfBlockedError);
  });
});

describe('requestOnce', () => {
  /** Ein Server auf der eigenen Maschine; `requestOnce` bekommt das Ziel fertig geprüft gereicht. */
  async function mitServer<T>(handler: http.RequestListener, lauf: (port: number) => Promise<T>): Promise<T> {
    const server = http.createServer(handler);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      return await lauf((server.address() as AddressInfo).port);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
  const ziel = { address: '127.0.0.1', family: 4 };

  it('liefert Status, Kopf und Inhalt', async () => {
    const res = await mitServer(
      (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('hallo'); },
      port => requestOnce(new URL(`http://bild.example:${port}/a?b=1`), ziel, { deadline: Date.now() + 2000, maxBytes: 1000 }),
    );
    expect(res.status).toBe(200);
    expect(res.buffer.toString()).toBe('hallo');
  });

  it('bricht eine tröpfelnde Antwort an der Frist ab, obwohl die Leitung nie still ist', async () => {
    const start = Date.now();
    await expect(mitServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        // Alle 50 ms ein Byte: Die Leerlauf-Frist des Sockets (300 ms) greift nie.
        const takt = setInterval(() => res.write('x'), 50);
        res.on('close', () => clearInterval(takt));
      },
      port => requestOnce(new URL(`http://bild.example:${port}/`), ziel, { deadline: Date.now() + 300, maxBytes: 1_000_000 }),
    )).rejects.toThrow('Timeout');
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('bricht ab, wenn die Antwort die Obergrenze überschreitet — oder schneidet auf Wunsch ab', async () => {
    const gross = (_req: http.IncomingMessage, res: http.ServerResponse) => { res.writeHead(200); res.end('x'.repeat(5000)); };
    await expect(mitServer(gross, port => requestOnce(new URL(`http://bild.example:${port}/`), ziel, { deadline: Date.now() + 2000, maxBytes: 1000 })))
      .rejects.toThrow(/zu groß/);
    const gekappt = await mitServer(gross, port => requestOnce(new URL(`http://bild.example:${port}/`), ziel, { deadline: Date.now() + 2000, maxBytes: 1000, truncateOnLimit: true }));
    expect(gekappt.buffer.length).toBe(1000);
  });
});
