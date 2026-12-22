import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createECDH, randomBytes } from 'crypto';
import { unlinkSync } from 'fs';

/**
 * SEC-3-004: Wie ein Push ohne HTTP-Status gewertet wird. Ein Netzwerkfehler
 * kann sich erholen (`retry`); ein Schlüssel, mit dem sich nicht verschlüsseln
 * lässt, nicht (`gone`, die Zeile geht). OBS-1-101: Die Zeitüberschreitung von
 * web-push trägt keinen `code` und galt deshalb als tot — ein kurzer Ausfall
 * des Push-Dienstes löschte Anmeldungen.
 */

const DB_FILE = `/tmp/handball-webpush-${process.pid}.db`;
process.env.DATABASE_PATH = DB_FILE;
process.env.PUBLIC_URL = 'https://todo.test.local';

const sendNotification = vi.fn();
vi.mock('web-push', async importOriginal => {
  const echt = (await importOriginal()) as Record<string, unknown>;
  return { ...echt, sendNotification: (...a: unknown[]) => sendNotification(...a) };
});

let sendPush: typeof import('../lib/webPush')['sendPush'];
const ecdh = createECDH('prime256v1');
const ziel = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') };
const fehler = (felder: Record<string, unknown>) => Object.assign(new Error('kaputt'), felder);

beforeAll(async () => {
  const webpush = await import('web-push');
  const paar = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = paar.publicKey;
  process.env.VAPID_PRIVATE_KEY = paar.privateKey;
  const { runMigrations } = await import('../db/migrate');
  runMigrations();
  ({ sendPush } = await import('../lib/webPush'));
});

afterAll(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  try { unlinkSync(DB_FILE); } catch { /* egal */ }
});

describe('Web-Push: Fehler ohne HTTP-Status', () => {
  it('wertet einen unbrauchbaren Schlüssel als tot', async () => {
    for (const kaputt of [{ ...ziel, p256dh: 'k' }, { ...ziel, auth: 'a' }, { ...ziel, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') }]) {
      sendNotification.mockRejectedValueOnce(new Error('unbrauchbar'));
      expect((await sendPush(kaputt, { title: 't', body: 'b' })).status).toBe('gone');
    }
  });

  it('behält die Anmeldung, wenn der Push-Dienst nicht antwortet (OBS-1-101)', async () => {
    // So meldet web-push seine eigene Zeitüberschreitung: ohne `code`.
    sendNotification.mockRejectedValueOnce(new Error('Socket timeout'));
    expect(await sendPush(ziel, { title: 't', body: 'b' })).toEqual({ status: 'retry', reason: 'Socket timeout' });
    sendNotification.mockRejectedValueOnce(fehler({ code: 'ENOTFOUND' }));
    expect(await sendPush(ziel, { title: 't', body: 'b' })).toEqual({ status: 'retry', reason: 'ENOTFOUND' });
    // 403 gilt der Signatur, also allen Anmeldungen zugleich — keine davon ist deshalb weg.
    sendNotification.mockRejectedValueOnce(fehler({ statusCode: 403 }));
    expect(await sendPush(ziel, { title: 't', body: 'b' })).toEqual({ status: 'retry', reason: 'HTTP 403' });
  });

  it('versucht es nach Netzwerkfehlern und HTTP-Fehlern des Dienstes später noch einmal', async () => {
    for (const code of ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN']) {
      sendNotification.mockRejectedValueOnce(fehler({ code }));
      expect((await sendPush(ziel, { title: 't', body: 'b' })).status).toBe('retry');
    }
    sendNotification.mockRejectedValueOnce(fehler({ statusCode: 503 }));
    expect(await sendPush(ziel, { title: 't', body: 'b' })).toMatchObject({ status: 'retry', reason: 'HTTP 503' });
    sendNotification.mockRejectedValueOnce(fehler({ statusCode: 410 }));
    expect((await sendPush(ziel, { title: 't', body: 'b' })).status).toBe('gone');
  });
});
