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
import { bisLesbar, DUNKELSCHRIFT, kontrast, mischen, schriftAuf, schriftFuerVerlauf, SCHWARZ, WEISS } from './farbkontrast';

/** Kurzer Inhaltshash für `?v=` und ETag. */
export function inhaltsHash(text: string | Buffer): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 10);
}

/**
 * Textfarben, die unabhängig von den Vereinsfarben mindestens 4,5:1 erreichen
 * (WCAG AA): `wint`/`losst` Sieg und Niederlage als Text auf Weiß bzw. auf der
 * dunklen Karte, `btn` Text des einfachen Knopfs im dunklen Schema. Was von den
 * Vereinsfarben abhängt (`lk`, `hd`, `btn` hell, Schrift auf dem Verlauf), rechnet
 * `vereinsTokens()`.
 */
export const KONTRAST = {
  hell: { wint: 'color-mix(in srgb,var(--win) 65%,#000)', losst: 'color-mix(in srgb,var(--loss) 80%,#000)' },
  dunkel: { btn: 'var(--text)', wint: 'color-mix(in srgb,var(--win) 50%,#fff)', losst: 'color-mix(in srgb,var(--loss) 55%,#fff)' },
} as const;

/** Wie stark Glas (`--glass-2`) die Schriftfarbe über den Grund legt. */
const GLAS = 0.14;
const KARTE_HELL = ['#ffffff', '#f2f6f7'];
const KARTE_DUNKEL = '#12262c';

/**
 * Die Farben, die von den Vereinsfarben abhängen, so gerechnet, dass Schrift
 * mindestens 4,5:1 erreicht — auch bei hellen oder mittleren Vereinsfarben:
 *
 * - **Verlauf** (`--g` → `--p` → `--s`, auch Dialog, Minileiste, gedrückte Chips):
 *   Schrift `--on-dark` ist Weiß, wenn Weiß auf allen drei Gründen und auf Glas
 *   darüber hält; sonst dunkel (helle Vereinsfarben). Hält keins von beiden,
 *   werden die drei Gründe abgedunkelt, bis Weiß hält. Glas und Ringe nehmen die
 *   Schriftfarbe, `--on-dark-2` ist eine deckende, gedämpfte Fassung davon.
 * - **Akzent als Schrift auf dem Verlauf** (`--ag`): `--a`, nötigenfalls zur
 *   Schriftfarbe gezogen; **Schrift auf dem Akzent** (`--on-a`): `--g`, sonst
 *   dunkel oder Weiß.
 * - **Fokusring** (`--fokus`, auf dem Verlauf `--fokus-g`): `--a`, nötigenfalls gezogen,
 *   bis er 3:1 gegen den Grund daneben hält.
 * - **Vereinsfarbe als Schrift auf Karten**: hell `--hd`/`--btn` aus `--p` und `--lk`
 *   aus `--ad` (zu Schwarz gezogen), dunkel `--hd`/`--lk` aus `--a` (zu Weiß gezogen).
 */
export function vereinsTokens(p: FullPalette): { hell: Record<string, string>; dunkel: Record<string, string> } {
  const roh = [(p.primary.toLowerCase() === '#003e51' ? '#001f2b' : p.primary).toLowerCase(), p.primary.toLowerCase(), p.secondary.toLowerCase()];
  const { schrift, gruende: [g, pp, ss] } = schriftFuerVerlauf(roh, GLAS);
  const flaechen = (f: string, gr: string[]) => gr.flatMap(x => [x, mischen(f, x, GLAS)]);
  const gruende = [g, pp, ss];
  const alle = flaechen(schrift, gruende);
  const gedaempft = bisLesbar(g, schrift, alle);
  const [r, gr, b] = [1, 3, 5].map(k => parseInt(schrift.slice(k, k + 2), 16));
  const glas = (a: number) => `rgba(${r},${gr},${b},${a})`;
  // Akzent-Schrift steht auf dem Verlauf und auf Glas 1 (`.gegner`); auf Glas 2 nur groß (Initialen, 3:1).
  const ag = bisLesbar(p.accent, schrift, gruende.flatMap(x => [x, mischen(schrift, x, 0.08)]));
  const onA = schriftAuf(p.accent, [g, DUNKELSCHRIFT, WEISS]);
  const hd = bisLesbar(pp, SCHWARZ, KARTE_HELL);
  const lk = bisLesbar(mischen(p.accentDark, SCHWARZ, 0.7), SCHWARZ, KARTE_HELL);
  const aDunkel = bisLesbar(p.accent, WEISS, [KARTE_DUNKEL]);
  // Fokusring (3 px, 2 px Abstand): Grafik, 3:1 gegen den Grund daneben — Karte und
  // Seitengrund je Schema, auf dem Verlauf (Kopf, dunkle Karte, Dialog) eigens.
  const fokusHell = bisLesbar(p.accent, SCHWARZ, KARTE_HELL, 3);
  const fokusDunkel = bisLesbar(p.accent, WEISS, [KARTE_DUNKEL, '#0c1a1f'], 3);
  const fokusVerlauf = bisLesbar(p.accent, schrift, alle, 3);
  // Akzent-Tönung der eigenen Tabellenzeile und des nächsten Spiels: so weit zur Karte
  // gezogen, dass Text, Nebentext, Links und ▲/▼ darauf lesbar bleiben (14 % hell, 16 % dunkel).
  const ton = (karte: string, anteil: number, schriften: string[]) => {
    for (let t = 1; t >= 0; t -= 0.05) {
      const c = mischen(p.accent, karte, t);
      const flaeche = mischen(c, karte, anteil);
      if (schriften.every(x => kontrast(x, flaeche) >= 4.5)) return c;
    }
    return karte;
  };
  const tonHell = ton(KARTE_HELL[0], 0.14, ['#10262c', '#5d7178', hd, lk, mischen('#1f9d55', SCHWARZ, 0.65), mischen('#c9403a', SCHWARZ, 0.8)]);
  const tonDunkel = ton(KARTE_DUNKEL, 0.16, ['#e6f0f2', '#9bb0b6', aDunkel, mischen('#1f9d55', WEISS, 0.5), mischen('#c9403a', WEISS, 0.55)]);
  return {
    hell: {
      p: pp, s: ss, g, 'on-dark': schrift, 'on-dark-2': gedaempft, ag, 'on-a': onA,
      'glass-1': glas(0.08), 'glass-2': glas(GLAS), 'glass-line': glas(0.24), lk, hd, btn: hd, 'a-ton': tonHell,
      fokus: fokusHell, 'fokus-g': fokusVerlauf,
    },
    dunkel: { lk: aDunkel, hd: aDunkel, 'a-ton': tonDunkel, fokus: fokusDunkel },
  };
}

/**
 * Feste Farben außerhalb der Vereinsfarben, als Tokens im Wurzelblock: Kanalknöpfe
 * Telegram und RSS (weißes Icon, mindestens 3:1), die Linien und Punkte der
 * Torverlauf-Legende (`tf1`–`tf4`, `tf0` ist `--lk`; mindestens 3:1 auf heller und
 * dunkler Karte), Gelbe/Rote Karte im Ticker und die beiden Bänder (weiße Schrift,
 * mindestens 4,5:1). Telegram, RSS und `tf1` sind gegenüber den Markenwerten
 * (`#29a9eb`, `#f28a1a`, `#e0891a`) abgedunkelt.
 */
export const FEST = {
  tg: '#2187bc', rss: '#c26e15', tf1: '#be7416', tf2: '#8a63d2', tf3: '#c9403a', tf4: '#1f9d55',
  'karte-gelb': '#f2c200', 'karte-rot': '#d8343a', 'band-offline': '#7a4b00', 'band-vorschau': '#7a2a8a',
  // Weiß auf den festen Farben (Kanalknöpfe, Bänder, Live-Badge) — `--on-dark` wird bei hellen Vereinsfarben dunkel.
  weiss: '#ffffff',
} as const;
const tokens = (t: Record<string, string>) => Object.entries(t).map(([k, v]) => `--${k}:${v}`).join(';');
const KONTRAST_HELL = tokens(KONTRAST.hell);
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
  ['', `--bg:#0c1a1f;--card:#12262c;--text:#e6f0f2;--muted:#9bb0b6;--line:#1f3840;${tokens(KONTRAST.dunkel)};color-scheme:dark`],
  ['tr.own td', 'background:color-mix(in srgb,var(--a-ton) 16%,var(--card))'],
  ['.plan li.next', 'background:color-mix(in srgb,var(--a-ton) 14%,var(--card))'],
  ['.plan .e.w', 'background:color-mix(in srgb,var(--win) 24%,var(--card))'],
  ['.plan .e.l', 'background:color-mix(in srgb,var(--loss) 22%,var(--card))'],
  ['.kal .chip.w', 'background:color-mix(in srgb,var(--win) 24%,var(--card))'],
  ['.kal .chip.l', 'background:color-mix(in srgb,var(--loss) 22%,var(--card))'],
];

function dunkel(vereinsDunkel: Record<string, string>): string {
  const regeln = (wurzel: string) => DUNKEL.map(([sel, body]) => `${wurzel}${sel ? ` ${sel}` : ''}{${sel ? body : `${body};${tokens(vereinsDunkel)}`}}`).join('');
  return `:root{color-scheme:light dark}:root[data-theme=light]{color-scheme:light}
@media (prefers-color-scheme:dark){${regeln(':root:not([data-theme=light])')}}
${regeln(':root[data-theme=dark]')}`;
}

export function siteCss(p: FullPalette): string {
  const v = vereinsTokens(p);
  return `
:root{--a:${p.accent};--ad:${p.accentDark};${tokens(v.hell)};--bg:#f2f6f7;--card:#ffffff;--text:#10262c;--muted:#5d7178;--line:#dde6e9;--win:#1f9d55;--loss:#c9403a;--draw:#7a8a90;${KONTRAST_HELL};${FEST_TOKENS};--skeleton:#0b2a33;--space-05:2px;--space-1:4px;--space-15:6px;--space-2:8px;--space-25:10px;--space-3:12px;--space-4:16px;--space-5:20px;--space-6:24px;--space-7:32px;--space-8:48px;--fs-xs:.75rem;--fs-sm:.875rem;--fs-base:1rem;--fs-md:1.15rem;--fs-lg:1.5rem;--fs-xl:1.75rem;--fs-2xl:2.6rem;--fs-3xl:3.5rem;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-pill:999px}
${clientDatei('site.css')}${dunkel(v.dunkel)}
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
