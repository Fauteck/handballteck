/** Jede Testdatei bekommt ihre eigene, leere Datenbank im Ordner des Laufs (`lauf.ts`). */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { inject } from 'vitest';

process.env.DATABASE_PATH = join(inject('testOrdner'), `${randomUUID()}.db`);
