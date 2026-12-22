/**
 * Die Antworten für „gibt es nicht“ und „hier ist etwas schiefgegangen“ — an einer
 * Stelle, für jede Route gleich.
 *
 * Wer eine Seite im Browser aufruft (vertippter oder alter Link aus einer Gruppe),
 * bekommt eine kleine Seite mit dem Weg zur Startseite statt einer Zeile JSON. Alles
 * andere (Skripte, Bilder, `fetch`) bekommt JSON wie bisher. Die Seite unterscheidet
 * nicht, warum es nichts gibt: unbekannte Mannschaft, abgeschaltete Microsite und
 * Tippfehler sehen gleich aus.
 *
 * Die Seite steht für sich: kein Stil, kein Skript und kein Logo von einer Mannschaft —
 * die gäbe es bei abgeschalteter Microsite nicht. Ihr einziger Stilblock ist fest, sein
 * Hash steht in der CSP (`FEHLERSEITE_STIL_HASH`), damit `style-src` ohne
 * `'unsafe-inline'` auskommt.
 */
import crypto from 'node:crypto';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

const STIL = `:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;font:1rem/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:Canvas;color:CanvasText}
main{max-width:28rem;padding:2rem 1.25rem;text-align:center}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .5rem}
p{margin:0 0 1.5rem}
a{display:inline-block;min-height:44px;padding:0 1.25rem;line-height:44px;border:1px solid currentColor;border-radius:8px;color:inherit;text-decoration:none;font-weight:600}
a:focus-visible{outline:3px solid Highlight;outline-offset:2px}`;

/** Für `style-src` der CSP: der Hash des einen festen Stilblocks dieser Seite. */
export const FEHLERSEITE_STIL_HASH = `'sha256-${crypto.createHash('sha256').update(STIL).digest('base64')}'`;

function seite(titel: string, text: string): string {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${titel}</title>
<style>${STIL}</style>
</head>
<body>
<main>
<h1>${titel}</h1>
<p>${text}</p>
<a href="/">Zur Startseite</a>
</main>
</body>
</html>
`;
}

const SEITE_404 = seite('Diese Seite gibt es nicht', 'Der Link ist vielleicht alt oder vertippt.');
const SEITE_500 = seite('Das hat nicht geklappt', 'Bitte gleich noch einmal versuchen.');

/** Ob ein Mensch im Browser eine Seite aufgerufen hat — nur dann lohnt HTML. */
export function willSeite(request: FastifyRequest): boolean {
  return request.method === 'GET' && String(request.headers.accept ?? '').includes('text/html');
}

export function sendeNichtGefunden(request: FastifyRequest, reply: FastifyReply) {
  reply.code(404).header('Cache-Control', 'no-store').header('X-Robots-Tag', 'noindex, nofollow');
  if (willSeite(request)) return reply.header('Content-Type', 'text/html; charset=utf-8').send(SEITE_404);
  return reply.send({ error: 'not_found', message: 'Diese Seite gibt es nicht.' });
}

/** Anfragen, deren Fehler schon mit Ursache im Log steht — das Zugriffsprotokoll schreibt dafür keine zweite Zeile. */
export const fehlerProtokolliert = new WeakSet<FastifyRequest>();

/**
 * Der Fehler-Handler des Servers. Was der Aufrufer falsch gemacht hat (4xx: Drosselung,
 * zu großer oder unlesbarer Inhalt), geht mit Fastifys eigener Antwort zurück. Alles
 * andere ist ein Fehler des Dienstes: Der Text der Ausnahme steht im Log, nicht in der
 * Antwort — er nennt sonst Pfade, SQL oder Antworten fremder Dienste.
 */
export function fehlerAntwort(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  const status = typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
  if (status < 500) {
    return reply.code(status).send(error);
  }
  fehlerProtokolliert.add(request);
  request.log.error({ req: request, err: error instanceof Error ? (error.stack ?? error.message) : String(error) }, 'Unbehandelter Fehler in einer Route');
  reply.code(status).header('Cache-Control', 'no-store');
  if (willSeite(request)) return reply.header('Content-Type', 'text/html; charset=utf-8').send(SEITE_500);
  return reply.send({ error: 'internal', message: 'Das hat nicht geklappt — bitte gleich noch einmal versuchen.' });
}
