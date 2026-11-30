/**
 * Die Seite `/settings`: eine feste HTML-Hülle und ein Skript, das alles
 * Weitere über die JSON-Aufrufe unter `/settings/api/*` holt. Das Skript ist
 * eine eigene Route (kein Inline-JavaScript, CSP); Texte der Daten kommen nur
 * über `textContent` in die Seite, nie als HTML. Auch der Stil ist eine eigene
 * Route (`settings.css`): `style-src` der CSP kommt ohne `'unsafe-inline'` aus.
 */
import { inhaltsHash } from './handballSiteAssets';
import { clientDatei } from './clientDatei';

export const SETTINGS_CSS = clientDatei('settings.css');
export const SETTINGS_CSS_HASH = inhaltsHash(SETTINGS_CSS);

export function settingsHtml(): string {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Einstellungen · Handballteck</title>
<link rel="stylesheet" href="/settings/settings.css?v=${SETTINGS_CSS_HASH}">
</head>
<body>
<main id="app"><p>Lädt …</p></main>
<noscript><main><p>Diese Seite braucht JavaScript.</p></main></noscript>
<script src="/settings/settings.js" defer></script>
</body>
</html>
`;
}

export const SETTINGS_JS = clientDatei('settings.js');

/** Service Worker nur für den Test-Push der Einstellungsseite: zeigt die Nachricht, mehr nicht. */
export const SETTINGS_SW = clientDatei('settings-sw.js');
