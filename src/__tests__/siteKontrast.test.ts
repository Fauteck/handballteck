import { describe, it, expect } from 'vitest';
import { FEST, KONTRAST, siteCss } from '../lib/handballSiteAssets';
import { DEFAULT_PALETTE, vervollstaendigePalette, type FullPalette } from '../lib/handballTableImage';
import { clientDatei } from '../lib/clientDatei';

/**
 * Kontrast der Microsite (WCAG 2.1 AA): Text mindestens 4,5:1, Linien, Punkte und
 * Icons mindestens 3:1 — im hellen und im dunklen Schema, mit den Vereinsfarben der
 * Wölfe und mit zwei fremden Paletten (die aus `handballTableImage.test.ts` und die
 * aus dem Kopf von `scripts/design-vorschau.ts`). Gerechnet wird mit den Werten, die
 * `siteCss()` tatsächlich ausgibt: Die Tokens werden aus dem erzeugten Wurzelblock
 * und dem dunklen Schema gelesen, nicht abgeschrieben. Für jede denkbare
 * Vereinsfarbe stellt das nichts sicher — `--p`, `--s` und `--a` kommen aus der
 * Konfiguration.
 */

type Rgb = [number, number, number];
/** `#rrggbb` oder `#rgb` in Kanäle. */
const hex = (c: string): Rgb => {
  const voll = c.length === 4 ? `#${[...c.slice(1)].map(x => x + x).join('')}` : c;
  return [1, 3, 5].map(k => parseInt(voll.slice(k, k + 2), 16)) as Rgb;
};
const kanal = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const leuchtdichte = ([r, g, b]: Rgb) => 0.2126 * kanal(r) + 0.7152 * kanal(g) + 0.0722 * kanal(b);
const kontrast = (a: Rgb, b: Rgb) => { const [x, y] = [leuchtdichte(a), leuchtdichte(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mischen = (a: Rgb, b: Rgb, anteilA: number): Rgb => a.map((v, i) => Math.round(v * anteilA + b[i] * (1 - anteilA))) as Rgb;

/** Die Deklarationen eines Blocks `selektor{…}` des erzeugten Stylesheets als Tabelle. */
function block(css: string, selektor: string): Record<string, string> {
  const i = css.indexOf(`${selektor}{`);
  if (i < 0) throw new Error(`Block fehlt: ${selektor}`);
  const rumpf = css.slice(i + selektor.length + 1, css.indexOf('}', i));
  return Object.fromEntries(rumpf.split(';').map(d => d.split(/:(.*)/s).map(t => t.trim())).filter(([k]) => k.startsWith('--')));
}

/** `var(--x)`, `#rrggbb` oder `color-mix(in srgb,<Farbe> N%,<Farbe>)` gegen die Tokens eines Schemas auflösen. */
function aufloeser(tokens: Record<string, string>) {
  const aufloesen = (ausdruck: string): Rgb => {
    const t = ausdruck.trim();
    const v = /^var\((--[a-z0-9-]+)\)$/.exec(t);
    if (v) {
      if (!(v[1] in tokens)) throw new Error(`Token fehlt: ${v[1]}`);
      return aufloesen(tokens[v[1]]);
    }
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(t)) return hex(t);
    const m = /^color-mix\(in srgb,(.+) (\d+)%,(.+)\)$/.exec(t);
    if (!m) throw new Error(`nicht auflösbar: ${ausdruck}`);
    return mischen(aufloesen(m[1]), aufloesen(m[3]), Number(m[2]) / 100);
  };
  return aufloesen;
}

const PALETTEN: Array<[string, FullPalette]> = [
  ['Wölfe', { ...DEFAULT_PALETTE }],
  ['Rot/Gold', vervollstaendigePalette({ primary: '#8B0000', secondary: '#a52a2a', accent: '#FFD700' })],
  ['Weinrot/Gelb', vervollstaendigePalette({ primary: '#7a1f2b', secondary: '#a8323e', accent: '#f2c200' })],
];

type Paar = [string, Rgb, Rgb, number];

/** Alle geprüften Paare einer Palette, je Schema mit den Tokens aus dem erzeugten Stylesheet. */
function paareFuer(p: FullPalette): Paar[] {
  const css = siteCss(p);
  const tokHell = block(css, ':root');
  const tokDunkel = { ...tokHell, ...block(css, ':root[data-theme=dark]') };
  const paare: Paar[] = [];
  for (const [schema, tok] of [['hell', tokHell], ['dunkel', tokDunkel]] as const) {
    const f = aufloeser(tok);
    const K = schema === 'hell' ? KONTRAST.hell : KONTRAST.dunkel;
    const card = f('var(--card)');
    const bg = f('var(--bg)');
    // Getönte Flächen wie im Stylesheet: hell 16 %/14 %, dunkel 24 %/22 % (`DUNKEL`).
    const siegFlaeche = mischen(f('var(--win)'), card, schema === 'hell' ? 0.16 : 0.24);
    const niederlageFlaeche = mischen(f('var(--loss)'), card, schema === 'hell' ? 0.14 : 0.22);
    paare.push(
      [`${schema}: Link auf Karte`, f(K.lk), card, 4.5],
      [`${schema}: Link auf Seitengrund`, f(K.lk), bg, 4.5],
      [`${schema}: Überschrift auf Karte`, f(K.hd), card, 4.5],
      [`${schema}: Knopftext auf Karte`, f(K.btn), card, 4.5],
      [`${schema}: gedämpfter Text auf Karte`, f('var(--muted)'), card, 4.5],
      [`${schema}: gedämpfter Text auf Seitengrund`, f('var(--muted)'), bg, 4.5],
      // Sieg und Niederlage als Text (`--wint`/`--losst`): auf der Karte (▲/▼, `.erg`) und auf der getönten Fläche (`.plan .e`, `.kal .chip`).
      [`${schema}: Sieg-Text auf Karte`, f(K.wint), card, 4.5],
      [`${schema}: Niederlage-Text auf Karte`, f(K.losst), card, 4.5],
      [`${schema}: Sieg-Text auf Siegfläche`, f(K.wint), siegFlaeche, 4.5],
      [`${schema}: Niederlage-Text auf Niederlagefläche`, f(K.losst), niederlageFlaeche, 4.5],
      // Sieg und Niederlage als Fläche mit Schrift: das Live-Badge.
      [`${schema}: Live-Badge Weiß auf --loss`, f('var(--on-dark)'), f('var(--loss)'), 4.5],
      // Punkte ohne Text auf der Karte (`.livehinweis .punkt` in `.card.live-leer`).
      [`${schema}: Sieg-Punkt auf Karte (Grafik)`, f('var(--win)'), card, 3],
      [`${schema}: Niederlage-Punkt auf Karte (Grafik)`, f('var(--loss)'), card, 3],
      [`${schema}: Sprunglink auf Karte`, f('var(--text)'), card, 4.5],
      // Torverlauf: Linien und Legendenpunkte auf der Karte.
      ...(['tf0', 'tf1', 'tf2', 'tf3', 'tf4'] as const).map((n, i): Paar =>
        [`${schema}: Torverlauf ${n} auf Karte (Grafik)`, f(i === 0 ? 'var(--ad)' : `var(--${n})`), card, 3]),
    );
    if (schema === 'dunkel') {
      paare.push(
        ['dunkel: gedämpfter Text in der eigenen Tabellenzeile', f('var(--muted)'), mischen(f('var(--a)'), card, 0.16), 4.5],
        ['dunkel: Verlaufslinie auf Karte (Grafik)', f(K.hd), card, 3],
      );
    }
  }
  // Gleich in beiden Schemata: Vereinsfarben, Kanalknöpfe, Bänder.
  const f = aufloeser(tokHell);
  const weiss = f('var(--on-dark)');
  paare.push(
    ['Hauptknopf: Grund auf Akzent', f('var(--g)'), f('var(--a)'), 4.5],
    ['Badge: Grund auf Akzent', f('var(--g)'), f('var(--a)'), 4.5],
    // Geisterknopf: 8 % Weiß über dem hellsten Punkt des Verlaufs (`--s`) bzw. dem Dialoggrund.
    ['Geisterknopf: Weiß auf Glas über --s', weiss, mischen(weiss, f('var(--s)'), 0.08), 4.5],
    ['Geisterknopf: Weiß auf Glas über dem Dialoggrund', weiss, mischen(weiss, f('var(--g)'), 0.08), 4.5],
    ['Telegram: weißes Icon auf --tg (Grafik)', weiss, f('var(--tg)'), 3],
    ['RSS: weißes Icon auf --rss (Grafik)', weiss, f('var(--rss)'), 3],
    ['Offline-Band: Weiß auf --band-offline', weiss, f('var(--band-offline)'), 4.5],
    ['Vorschau-Band: Weiß auf --band-vorschau', weiss, f('var(--band-vorschau)'), 4.5],
    // Formpunkte, Unterzahl-Punkt, Live-Punkt und Strafkarten tragen einen Ring in `--on-dark`
    // (`siteCss` unten): Der Ring hebt sie vom Verlauf ab, die Füllung vom Ring.
    ['Formpunkt Sieg im Ring', f('var(--win)'), weiss, 3],
    ['Formpunkt Niederlage im Ring', f('var(--loss)'), weiss, 3],
    ['Formpunkt Unentschieden im Ring', f('var(--draw)'), weiss, 3],
    ['Rote Karte im Ring', f('var(--karte-rot)'), weiss, 3],
  );
  // Der dunkle Verlauf von Kopf und `.card.dark` (`--g` → `--p` → `--s`), dazu `.gegner` mit 8 % Glas darüber.
  for (const grund of ['--g', '--p', '--s']) {
    const g = f(`var(${grund})`);
    paare.push(
      [`Ring auf ${grund} (Grafik)`, weiss, g, 3],
      [`Ring auf Glas über ${grund} (Grafik)`, weiss, mischen(weiss, g, 0.08), 3],
      [`Gelbe Karte auf ${grund} (Grafik)`, f('var(--karte-gelb)'), g, 3],
    );
  }
  return paare;
}

describe.each(PALETTEN)('Kontrast der Microsite — %s', (_name, palette) => {
  it.each(paareFuer(palette))('%s', (_paar, vorn, hinten, soll) => {
    expect(kontrast(vorn, hinten)).toBeGreaterThanOrEqual(soll);
  });
});

describe('Kontrast der Microsite — Regeln', () => {
  const css = siteCss({ ...DEFAULT_PALETTE });
  const regel = (selektor: string) => {
    const i = css.indexOf(`${selektor}{`);
    expect(i, selektor).toBeGreaterThanOrEqual(0);
    return css.slice(i, css.indexOf('}', i));
  };

  it('lässt Haupt- und Geisterknopf auch im dunklen Schema ihre Optik', () => {
    // Der Knopftext wechselt über den Token, nicht über eine Regel im Schema: Ein Selektor
    // wie `:root[data-theme=dark] .btn` ist spezifischer als `.btn.primary` und hat den
    // Hauptknopf („Benachrichtigungen einschalten“) im Dunklen zum einfachen Knopf gemacht.
    expect(css).toMatch(/\.btn\{[^}]*color:var\(--btn\)/);
    expect(css).toContain('.btn.primary{background:var(--a);border-color:var(--a);color:var(--g)}');
    expect(css).toContain('.btn.ghost{background:var(--glass-1);border-color:var(--glass-line);color:var(--on-dark)}');
    // Ebenso die Link-Farbe der dunklen Karte: `.card.dark a` schlüge `a.btn.primary` (weiß auf Akzent).
    expect(css).toContain('.card.dark a:not(.btn){color:var(--on-dark)}');
    const schema = css.slice(css.indexOf('@media (prefers-color-scheme:dark)'));
    expect(schema).not.toMatch(/(:root\S*|\]) [^{}]*\.btn\b/);
  });

  it('gibt die geprüften Farben im Stylesheet aus — hell im Wurzelblock, dunkel im Schema', () => {
    for (const [k, v] of Object.entries(KONTRAST.hell)) expect(css).toContain(`--${k}:${v}`);
    for (const [k, v] of Object.entries(KONTRAST.dunkel)) expect(css).toContain(`--${k}:${v}`);
    for (const [k, v] of Object.entries(FEST)) expect(css).toContain(`--${k}:${v}`);
    expect(css).toContain('color-mix(in srgb,var(--a) 16%,var(--card))');
    // Keine Überschrift und keine Platznummer mehr in der Rohfarbe — die verschwindet im Dunklen.
    expect(css).toMatch(/h2\{[^}]*color:var\(--hd\)/);
    expect(css).toMatch(/td\.pos\{[^}]*color:var\(--hd\)/);
    // Der Teilen-Knopf auf heller Karte nimmt die Überschriftenfarbe, nicht die Rohfarbe.
    expect(css).toContain('.card:not(.dark) .btn.teilen{color:var(--hd)}');
    expect(css).toMatch(/\ba\{color:var\(--lk\)\}/);
  });

  it('nimmt Sieg und Niederlage als Text nur über --wint/--losst', () => {
    // Als Schriftfarbe dürfen die Rohfarben nicht stehen: `--win` erreicht auf Weiß nur 3,5:1.
    expect(css).not.toMatch(/(?<![-\w])color:var\(--(win|loss)\)/);
    for (const s of ['.t i.up', '.erg.w', '.plan .e.w', '.kal .chip.w']) expect(regel(s)).toContain('color:var(--wint)');
    for (const s of ['.t i.down', '.erg.l', '.plan .e.l', '.kal .chip.l']) expect(regel(s)).toContain('color:var(--losst)');
  });

  it('setzt Punkte und Strafkarten auf dem dunklen Verlauf in einen Ring', () => {
    expect(regel('.form i')).toContain('box-shadow:0 0 0 2px var(--on-dark)');
    expect(regel('.zahl::before')).toContain('box-shadow:0 0 0 2px var(--on-dark)');
    expect(regel('.livehinweis .punkt')).toContain('box-shadow:0 0 0 2px var(--on-dark)');
    expect(regel('.livetore .strafe.gelb,.livetore .strafe.rot')).toContain('border:1px solid var(--on-dark)');
  });

  it('lässt das Live-Badge pulsieren, ohne die Schrift auszubleichen', () => {
    // `opacity` im Puls drückte Weiß auf `--loss` bis auf 2,5:1.
    expect(regel('@keyframes puls')).not.toContain('opacity');
  });

  it('nimmt feste Farben nur über Tokens', () => {
    // Einzige Ausnahme: der Glanz der Lade-Animation, keine Information.
    expect([...clientDatei('site.css').matchAll(/#[0-9a-f]{3,6}\b/gi)].map(m => m[0])).toEqual(['#16424e']);
    expect(regel('.skip')).toContain('color:var(--text)');
  });
});

describe('Tippflächen der Microsite', () => {
  const css = siteCss({ ...DEFAULT_PALETTE });
  const regel = (selektor: string) => {
    const i = css.indexOf(`${selektor}{`);
    expect(i, selektor).toBeGreaterThanOrEqual(0);
    return css.slice(i, css.indexOf('}', i));
  };

  it.each(['.btn', '.filter button', '.opts label', '.sortieren button', 'details.more summary',
    '.plan .g a.titel', '.plan .stumm', 'table.heim td.team a', '.hero .verein a.heim'])('%s ist mindestens 44 px hoch', selektor => {
    expect(regel(selektor)).toContain('min-height:44px');
  });

  it('macht Farbschalter, Feed-Knöpfe und Teamwahl (Touch) groß genug', () => {
    expect(regel('.hero .theme')).toMatch(/width:44px;height:44px/);
    expect(regel('.vicon')).toMatch(/width:44px;height:44px/);
    expect(regel('.kasten .liste a')).toContain('min-height:44px');
    expect(regel('.kasten summary')).toContain('min-height:84px');
    expect(regel('.mini .mlogo')).toMatch(/width:44px;height:44px/);
  });

  it('nimmt Schriftgrößen, Radien und Abstände aus den Tokens', () => {
    const groessen = [...css.matchAll(/font-size:([^;}]+)/g)].map(m => m[1]);
    expect(groessen.filter(g => !/^var\(--fs-[a-z0-9]+\)$|^clamp\(/.test(g))).toEqual([]);
    const radien = [...css.matchAll(/border-radius:([^;}]+)/g)].map(m => m[1]);
    expect(radien.filter(r => !/^var\(--r-[a-z]+\)$|^50%$/.test(r))).toEqual([]);
    const abstaende = [...css.matchAll(/(?<![-\w])gap:([^;}]+)/g)].map(m => m[1]);
    expect(abstaende.filter(g => !/^(var\(--space-\d+\) ?)+$/.test(g))).toEqual([]);
    // Nur eine Mobil-Schwelle, und keine Sperrung über .04em.
    expect([...new Set([...css.matchAll(/max-width:(\d+)px\)/g)].map(m => m[1]))]).toEqual(['640']);
    expect(css).not.toMatch(/letter-spacing:(\.0[5-9]|\.[1-9])em|letter-spacing:-/);
  });
});

describe('Tippflächen der Einstellungsseite', () => {
  const css = clientDatei('settings.css');

  it('macht alle Knöpfe mindestens 44 px hoch', () => {
    // Jede Regel, die Knöpfen eine Höhe gibt, nimmt mindestens 44 px (auch Farbwähler neben Knöpfen).
    const regeln = [...css.matchAll(/([^{}]*button[^{}]*|[^{}]*\.btn[^{}]*|[^{}]*\.vorschlag[^{}]*|[^{}]*input\[type=color\][^{}]*)\{([^}]*)\}/g)];
    const hoehen = regeln.flatMap(([, sel, body]) => [...body.matchAll(/(?:min-)?height:(\d+)px/g)].map(m => [sel.trim(), Number(m[1])] as const));
    expect(hoehen.length).toBeGreaterThan(0);
    expect(hoehen.filter(([, px]) => px < 44)).toEqual([]);
  });
});
