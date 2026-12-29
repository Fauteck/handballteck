/**
 * Die Sicherung auf dem VPS (`deploy/vps/backup.sh`): Ohne Datenbank darf sie weder eine leere
 * Datei anlegen noch alte Stände löschen (INF-2-300). `sqlite3` ist hier eine Attrappe.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shDa = spawnSync('sh', ['-c', 'command -v gzip && find --version']).status === 0;

/** Das Skript mit eigenem Ordner und einer sqlite3-Attrappe, die ihre Aufrufe mitschreibt. */
function lauf(vorbereiten: (basis: string) => void) {
  const basis = mkdtempSync(join(tmpdir(), 'hb-backup-'));
  mkdirSync(join(basis, 'data'));
  mkdirSync(join(basis, 'backup'));
  const alt = join(basis, 'backup', 'handballteck-2000-01-01.db.gz');
  writeFileSync(alt, 'alt');
  utimesSync(alt, new Date('2000-01-01'), new Date('2000-01-01'));
  vorbereiten(basis);
  const pfad = basis.replace(/\\/g, '/');
  const attrappe = `sqlite3() { echo "$*" >> "${pfad}/aufrufe"; case "$*" in *integrity_check*) echo ok ;; *) : > "$DATEI" ;; esac; }`;
  const skript = readFileSync('deploy/vps/backup.sh', 'utf8').replace(/\r\n/g, '\n')
    .replace('BASIS=/opt/handballteck', `BASIS="${pfad}"\n${attrappe}`);
  const r = spawnSync('sh', ['-c', skript], { encoding: 'utf8' });
  return { basis, alt, status: r.status, fehler: r.stderr, aufraeumen: () => rmSync(basis, { recursive: true, force: true }) };
}

describe.skipIf(!shDa)('backup.sh', () => {
  it.each([
    ['fehlt', () => undefined],
    ['ist leer', (basis: string) => writeFileSync(join(basis, 'data', 'handballteck.db'), '')],
  ])('bricht ab, wenn die Datenbank %s — ohne sqlite3 und ohne alte Stände zu löschen', (_name, vorbereiten) => {
    const l = lauf(vorbereiten);
    try {
      expect(l.status).toBe(1);
      expect(l.fehler).toContain('fehlt oder ist leer');
      expect(existsSync(join(l.basis, 'aufrufe'))).toBe(false);
      expect(existsSync(l.alt)).toBe(true);
    } finally { l.aufraeumen(); }
  });

  it('sichert eine vorhandene Datenbank nur lesend und löscht alte Stände', () => {
    const l = lauf(basis => writeFileSync(join(basis, 'data', 'handballteck.db'), 'inhalt'));
    try {
      expect(l.fehler).toBe('');
      expect(l.status).toBe(0);
      expect(readFileSync(join(l.basis, 'aufrufe'), 'utf8').split('\n')[0]).toContain('-readonly');
      expect(existsSync(l.alt)).toBe(false);
    } finally { l.aufraeumen(); }
  });
});
