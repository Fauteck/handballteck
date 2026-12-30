/** Jede Testdatei bekommt ihre eigene, leere Datenbank im Ordner des Laufs (`lauf.ts`). */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { inject } from 'vitest';

process.env.DATABASE_PATH = join(inject('testOrdner'), `${randomUUID()}.db`);

// Werte aus der Shell dürfen keinen Test beeinflussen. Die Setup-Datei läuft vor jeder Testdatei,
// deren eigene Zuweisungen gelten danach.
for (const name of Object.keys(process.env)) {
  if (/^(TELEGRAM|SITE|CLUB|CLUBDESK|TEAM|ADMIN|SYNC|VAPID|BOT)_|^(PRIMARY|SECONDARY|ACCENT)_COLOR$/.test(name)) delete process.env[name];
}
