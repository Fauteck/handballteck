/**
 * Stile, Service Worker und Skript der Microsite — als eigene Routen
 * (`site.css`, `sw.js`, `app.js`) ausgeliefert, nicht in die Seite gelegt:
 * Die Seite wird kleiner, und Stile und Skript tragen einen Hash im Namen
 * (`?v=…`), der sie dauerhaft zwischenspeicherbar macht.
 *
 * Die Texte selbst liegen als Dateien unter `src/client` (`clientDatei.ts`). Hier
 * bleibt, was gerechnet wird: die Farben des Vereins, die Kontrast-Tokens und das
 * dunkle Schema.
 */
import { createHash } from 'node:crypto';
import type { FullPalette } from './handballTableImage';
import { clientDatei } from './clientDatei';

/** Kurzer Inhaltshash für `?v=` und ETag. */
export function inhaltsHash(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 10);
}

/**
 * Textfarben, die auf Weiß beziehungsweise auf der dunklen Karte mindestens 4,5:1
 * erreichen (WCAG AA) — die Rohfarben `--ad`, `--win`, `--loss` und `--p` tun das
 * nicht überall. `lk` Links, `hd` Überschriften, `btn` Text des einfachen Knopfs
 * (`.btn`), `wint`/`losst` Sieg und Niederlage als Text. Eine Quelle für das
 * Stylesheet und den Kontrast-Test.
 */
export const KONTRAST = {
  hell: { lk: 'color-mix(in srgb,var(--ad) 70%,#000)', hd: 'var(--p)', btn: 'var(--p)', wint: 'color-mix(in srgb,var(--win) 65%,#000)', losst: 'color-mix(in srgb,var(--loss) 80%,#000)' },
  dunkel: { lk: 'var(--a)', hd: 'var(--a)', btn: 'var(--text)', wint: 'color-mix(in srgb,var(--win) 50%,#fff)', losst: 'color-mix(in srgb,var(--loss) 55%,#fff)' },
} as const;
/**
 * Feste Farben außerhalb der Vereinsfarben, als Tokens im Wurzelblock: Kanalknöpfe
 * Telegram und RSS (weißes Icon, mindestens 3:1), die Linien und Punkte der
 * Torverlauf-Legende (`tf1`–`tf4`, `tf0` ist `--ad`; mindestens 3:1 auf heller und
 * dunkler Karte), Gelbe/Rote Karte im Ticker und die beiden Bänder (weiße Schrift,
 * mindestens 4,5:1). Telegram, RSS und `tf1` sind gegenüber den Markenwerten
 * (`#29a9eb`, `#f28a1a`, `#e0891a`) abgedunkelt.
 */
export const FEST = {
  tg: '#2187bc', rss: '#c26e15', tf1: '#be7416', tf2: '#8a63d2', tf3: '#c9403a', tf4: '#1f9d55',
  'karte-gelb': '#f2c200', 'karte-rot': '#d8343a', 'band-offline': '#7a4b00', 'band-vorschau': '#7a2a8a',
} as const;
const tokens = (t: Record<string, string>) => Object.entries(t).map(([k, v]) => `--${k}:${v}`).join(';');
const KONTRAST_HELL = tokens(KONTRAST.hell);
const KONTRAST_DUNKEL = tokens(KONTRAST.dunkel);
const FEST_TOKENS = tokens(FEST);

/**
 * Das dunkle Schema — zweimal ausgegeben: einmal für „automatisch" (folgt dem
 * Gerät, außer der Schalter steht auf hell), einmal für „dunkel" von Hand.
 * Eine Quelle, damit beide nie auseinanderlaufen. Flächen mischen mit
 * `var(--card)`, deshalb steht hier nur, was im Dunklen kräftiger gemischt wird.
 * Keine Regel für Knöpfe: Ein Selektor unter `:root[data-theme=dark]` ist
 * spezifischer als `.btn.primary`/`.btn.ghost` und würde deren Optik
 * überschreiben — der Knopftext wechselt über den Token `--btn`.
 */
const DUNKEL: Array<[string, string]> = [
  ['', `--bg:#0c1a1f;--card:#12262c;--text:#e6f0f2;--muted:#9bb0b6;--line:#1f3840;${KONTRAST_DUNKEL};color-scheme:dark`],
  ['tr.own td', 'background:color-mix(in srgb,var(--a) 16%,var(--card))'],
  ['.plan li.next', 'background:color-mix(in srgb,var(--a) 14%,var(--card))'],
  ['.plan .e.w', 'background:color-mix(in srgb,var(--win) 24%,var(--card))'],
  ['.plan .e.l', 'background:color-mix(in srgb,var(--loss) 22%,var(--card))'],
  ['.kal .chip.w', 'background:color-mix(in srgb,var(--win) 24%,var(--card))'],
  ['.kal .chip.l', 'background:color-mix(in srgb,var(--loss) 22%,var(--card))'],
];

function dunkel(): string {
  const regeln = (wurzel: string) => DUNKEL.map(([sel, body]) => `${wurzel}${sel ? ` ${sel}` : ''}{${body}}`).join('');
  return `:root{color-scheme:light dark}:root[data-theme=light]{color-scheme:light}
@media (prefers-color-scheme:dark){${regeln(':root:not([data-theme=light])')}}
${regeln(':root[data-theme=dark]')}`;
}

export function siteCss(p: FullPalette): string {
  const grund = p.primary.toLowerCase() === '#003e51' ? '#001f2b' : p.primary;
  return `
:root{--p:${p.primary};--s:${p.secondary};--a:${p.accent};--ad:${p.accentDark};--g:${grund};--bg:#f2f6f7;--card:#ffffff;--text:#10262c;--muted:#5d7178;--line:#dde6e9;--win:#1f9d55;--loss:#c9403a;--draw:#7a8a90;${KONTRAST_HELL};${FEST_TOKENS};--on-dark:#fff;--on-dark-2:rgba(255,255,255,.75);--glass-1:rgba(255,255,255,.08);--glass-2:rgba(255,255,255,.14);--glass-line:rgba(255,255,255,.24);--skeleton:#0b2a33;--space-05:2px;--space-1:4px;--space-15:6px;--space-2:8px;--space-25:10px;--space-3:12px;--space-4:16px;--space-5:20px;--space-6:24px;--space-7:32px;--space-8:48px;--fs-xs:.75rem;--fs-sm:.875rem;--fs-base:1rem;--fs-md:1.15rem;--fs-lg:1.5rem;--fs-xl:1.75rem;--fs-2xl:2.6rem;--fs-3xl:3.5rem;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-pill:999px}
${clientDatei('site.css')}${dunkel()}
`;
}

/**
 * Setzt das gewählte Farbschema, bevor die Seite gezeichnet wird — als eigene,
 * blockierende Datei im Kopf (kein Inline-Skript, CSP), damit die Seite nicht
 * erst hell aufblitzt und dann dunkel wird.
 */
export const SITE_THEME_JS = clientDatei('site-theme.js');

/**
 * Der Service Worker der Microsite: zeigt den Push, öffnet beim Antippen die
 * Seite — und hält die zuletzt geladene Seite samt Stil, Skript und Logo
 * für den Fall vor, dass das Netz fehlt. Die Seite kommt **immer zuerst vom
 * Server**; der Speicher springt nur ein, wenn der Abruf scheitert. Bilder,
 * `push` und alles andere gehen am Worker vorbei. Relativ zum Scope, damit
 * er auch unter einer eigenen Domain funktioniert.
 */
export const SITE_SW_JS = clientDatei('site-sw.js');

/**
 * Das Skript der Seite: prüft, ob der Browser Push kann, meldet den Service
 * Worker an, holt den VAPID-Schlüssel von `./push` und trägt die
 * Subscription mit Vorlauf und Modus ein. Ohne Push (kein VAPID, Safari
 * außerhalb des Home-Bildschirms) bleibt der Kalender.
 */
export const SITE_APP_JS = clientDatei('site-app.js');
