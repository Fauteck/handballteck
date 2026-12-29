/**
 * Die Dateien, die der Browser bekommt — Skripte, Service Worker und Stile der
 * Microsite und der Einstellungsseite. Sie liegen als echte Dateien unter
 * `src/client` (vorher als Text in Template-Strings): So sieht sie der Editor, der
 * Linter prüft sie, und der Build verkleinert sie (`scripts/build.js` legt sie nach
 * `dist/client`).
 *
 * Gelesen wird einmal beim Laden des Moduls. Kein zweites Frontend und kein Bundler:
 * Es bleiben einzelne Dateien, die der Dienst als Routen ausliefert.
 */
import fs from 'node:fs';
import path from 'node:path';

const NAMEN = ['site.css', 'site-app.js', 'site-theme.js', 'site-sw.js', 'settings.css', 'settings.js', 'settings-sw.js'] as const;
export type ClientDatei = typeof NAMEN[number];

/** `src/lib` → `src/client`, `dist/lib` → `dist/client`. */
const ORDNER = path.resolve(__dirname, '../client');

const texte = new Map<ClientDatei, string>();

export function clientDatei(name: ClientDatei): string {
  let text = texte.get(name);
  if (text === undefined) {
    text = fs.readFileSync(path.join(ORDNER, name), 'utf8');
    texte.set(name, text);
  }
  return text;
}
