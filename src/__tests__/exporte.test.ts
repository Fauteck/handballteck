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

describe('Exporte', () => {
  it('reicht kein Modul ein anderes durch', () => {
    expect(quellen.filter(d => /^export (\*|\{[^}]*\} from)/m.test(d.text)).map(d => d.name)).toEqual([]);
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
