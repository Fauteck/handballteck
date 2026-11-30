/**
 * Baut `src/**` nach `dist/` — Datei
 * für Datei (kein Bundle), damit `dist/index.js` seine Nachbarn wie im
 * Quelltext findet und `drizzle/` neben `dist/` liegen kann.
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function findTsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') results.push(...findTsFiles(fullPath));
    } else if (entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

const files = findTsFiles('src');
execSync(
  `npx esbuild ${files.join(' ')} --outdir=dist --platform=node --target=node26 --format=cjs --outbase=src --sourcemap`,
  { stdio: 'inherit' },
);

// Was der Browser bekommt (src/client, gelesen von src/lib/clientDatei.ts): verkleinert
// nach dist/client. Kein Bündeln, kein Ziel-Browser — jede Datei bleibt für sich, und
// esbuild schreibt keine Syntax um. Danach prüft Node, ob jedes Skript noch lesbar ist.
const client = fs.readdirSync('src/client').filter(f => /\.(js|css)$/.test(f)).map(f => path.join('src/client', f));
execSync(`npx esbuild ${client.join(' ')} --outdir=dist/client --minify --charset=utf8 --log-level=warning`, { stdio: 'inherit' });
for (const f of fs.readdirSync('dist/client').filter(f => f.endsWith('.js'))) {
  execSync(`node --check ${path.join('dist/client', f)}`, { stdio: 'inherit' });
}
