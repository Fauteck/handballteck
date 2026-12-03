/**
 * Kontrast nach WCAG 2.1 und das Nachziehen von Farben, bis sie lesbar sind —
 * gemeinsam für das Stylesheet der Microsite (`handballSiteAssets.ts`) und die
 * Bilder (`handballTableImage.ts`). Farben als `#rrggbb`.
 */

type Rgb = [number, number, number];
const rgb = (c: string): Rgb => [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)) as Rgb;
const hexAus = (c: Rgb) => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
const kanal = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const leuchte = ([r, g, b]: Rgb) => 0.2126 * kanal(r) + 0.7152 * kanal(g) + 0.0722 * kanal(b);

export const WEISS = '#ffffff';
export const SCHWARZ = '#000000';
/** Dunkle Schrift auf hellen Vereinsfarben (gleich `--text` der Microsite). */
export const DUNKELSCHRIFT = '#10262c';

/** Kontrastverhältnis nach WCAG 2.1. */
export function kontrast(a: string, b: string): number {
  const [x, y] = [leuchte(rgb(a)), leuchte(rgb(b))].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** `anteil` von `a` über `b` (wie `color-mix(in srgb,a N%,b)` oder eine halbtransparente Fläche). */
export function mischen(a: string, b: string, anteil: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return hexAus(x.map((v, i) => Math.round(v * anteil + y[i] * (1 - anteil))) as Rgb);
}

/** `farbe` in Schritten zu `ziel` ziehen, bis sie auf allen `gruende` `soll` erreicht. */
export function bisLesbar(farbe: string, ziel: string, gruende: string[], soll = 4.5): string {
  for (let t = 1; t >= 0; t -= 0.05) {
    const f = mischen(farbe, ziel, t);
    if (gruende.every(g => kontrast(f, g) >= soll)) return f;
  }
  return ziel;
}

/** Die erste der `kandidaten`, die auf `grund` `soll` erreicht, sonst die beste. */
export function schriftAuf(grund: string, kandidaten: string[] = [DUNKELSCHRIFT, WEISS], soll = 4.5): string {
  return kandidaten.find(c => kontrast(c, grund) >= soll)
    ?? [...kandidaten, DUNKELSCHRIFT, WEISS].sort((x, y) => kontrast(y, grund) - kontrast(x, grund))[0];
}

/**
 * Schrift für einen Verlauf aus mehreren Gründen (auch mit Glas `glas` darüber):
 * Weiß, wenn es überall 4,5:1 hält, sonst dunkel; hält keins von beiden, werden
 * die Gründe abgedunkelt, bis Weiß hält.
 */
export function schriftFuerVerlauf(gruende: string[], glas = 0): { schrift: string; gruende: string[] } {
  const flaechen = (schrift: string, gr: string[]) => gr.flatMap(x => (glas > 0 ? [x, mischen(schrift, x, glas)] : [x]));
  const haelt = (schrift: string, gr: string[]) => flaechen(schrift, gr).every(f => kontrast(schrift, f) >= 4.5);
  if (haelt(WEISS, gruende)) return { schrift: WEISS, gruende };
  if (haelt(DUNKELSCHRIFT, gruende)) return { schrift: DUNKELSCHRIFT, gruende };
  for (let t = 0.05; t <= 1; t += 0.05) {
    const dunkler = gruende.map(x => mischen(x, SCHWARZ, 1 - t));
    if (haelt(WEISS, dunkler)) return { schrift: WEISS, gruende: dunkler };
  }
  return { schrift: WEISS, gruende: gruende.map(() => SCHWARZ) };
}
