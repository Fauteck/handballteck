/**
 * ARC-4-109: Jeder Name hat ein Zuhause. Kein Modul reicht ein anderes per `export *` durch
 * (sonst hat derselbe Name zwei Adressen, und Aufrufer hängen am falschen Modul), und kein
 * Export liegt herum, den niemand mehr benutzt.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dateien = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter(f => f.endsWith('.ts'))
  .map(f => ({ name: f.replace(/\\/g, '/'), text: readFileSync(join('src', f), 'utf8') }));
const quellen = dateien.filter(d => !d.name.startsWith('__tests__/'));

/** Ohne Kommentare und ohne Zeichenketten aus einem Wort — `'sendMessage'` ist kein Aufruf. */
const nurCode = (t: string) => t.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1').replace(/(^|\s)\/\/.*$/gm, '$1').replace(/'\w+'/g, "''");

/** `export * from`, `export { X } from` oder ein importierter Name in einer Exportliste. */
function reichtDurch(text: string): boolean {
  if (/^export (?:type )?(?:\*|\{[^}]*\}\s*from)/m.test(text)) return true;
  const namen = (liste: string) => liste.split(',').map(n => n.trim().replace(/^type /, '')).filter(Boolean);
  const importiert = new Set([...text.matchAll(/^import [^;]*?\{([^}]*)\}\s*from/gm)].flatMap(m => namen(m[1]!).map(n => n.split(' as ').at(-1)!)));
  return [...text.matchAll(/^export (?:type )?\{([^}]*)\}/gm)].some(m => namen(m[1]!).some(n => importiert.has(n.split(' as ')[0]!)));
}

describe('Exporte', () => {
  it('erkennt jede Form des Durchreichens', () => {
    for (const t of ["export * from './a';", "export { A } from './a';", "export type { A } from './a';", "import { A, type B } from './a';\nexport { A };", "import {\n  A as C,\n} from './a';\nexport { C };"]) expect(reichtDurch(t), t).toBe(true);
    for (const t of ["import { A } from './a';\nconst B = A;\nexport { B };", 'export const A = 1;']) expect(reichtDurch(t), t).toBe(false);
  });

  it('reicht kein Modul ein anderes durch', () => {
    expect(quellen.filter(d => reichtDurch(d.text)).map(d => d.name)).toEqual([]);
  });

  it('hat keinen Export, den niemand benutzt', () => {
    const code = new Map(dateien.map(d => [d.name, nurCode(d.text)]));
    const tot: string[] = [];
    for (const d of quellen) {
      for (const [, n] of d.text.matchAll(/^export (?:async )?(?:function|const|let|class|interface|type) (\w+)/gm)) {
        const wort = new RegExp(`\\b${n}\\b`);
        const woanders = dateien.some(a => a !== d && wort.test(code.get(a.name)!));
        if (!woanders && code.get(d.name)!.split(wort).length < 3) tot.push(`${d.name}: ${n}`);
      }
    }
    expect(tot).toEqual([]);
  });
});
