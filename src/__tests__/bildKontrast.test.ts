import { describe, it, expect } from 'vitest';
import { COLOR_DOWN, COLOR_NEXT, COLOR_NEXT_BAR, themeFor, renderStandingsSvg, type HandballPalette } from '../lib/handballTableImage';
import { kontrast, mischen, schriftAuf } from '../lib/farbkontrast';

/**
 * Kontrast der Bilder (Tabelle, Diagramme, Karten): Schrift mindestens 4,5:1, Linien,
 * Balken und Punkte mindestens 3:1 — gerechnet mit den Farben aus `themeFor()` gegen
 * die Gründe, auf denen sie im Bild stehen. Dieselben fünf Paletten wie
 * `siteKontrast.test.ts`, darunter eine helle und eine mittlere.
 */
const PALETTEN: Array<[string, Partial<HandballPalette> | null]> = [
  ['Wölfe', null],
  ['Rot/Gold', { primary: '#8B0000', secondary: '#a52a2a', accent: '#FFD700' }],
  ['Weinrot/Gelb', { primary: '#7a1f2b', secondary: '#a8323e', accent: '#f2c200' }],
  ['Gold/Rot (hell)', { primary: '#ffd700', secondary: '#ffe680', accent: '#c8102e' }],
  ['Signalrot/Orange (mittel)', { primary: '#e30613', secondary: '#ff6a00', accent: '#ffffff' }],
];

type Paar = [string, string, string, number];

function paareFuer(palette: Partial<HandballPalette> | null): Paar[] {
  const { L, D } = themeFor(palette);
  const paare: Paar[] = [];
  // Helle Bilder: Zeilen in Weiß, Zebra, eigener Zeile und „nächster Gegner“.
  for (const [zeile, grund] of [['Weiß', L.background], ['Zebra', L.zebra], ['eigene Zeile', L.own], ['nächster Gegner', COLOR_NEXT]] as const) {
    paare.push(
      [`hell: Text auf ${zeile}`, L.text, grund, 4.5],
      [`hell: Nebentext auf ${zeile}`, L.muted, grund, 4.5],
      [`hell: Akzent (Punkte, ▲) auf ${zeile}`, L.accent, grund, 4.5],
      [`hell: ▼ auf ${zeile}`, COLOR_DOWN, grund, 4.5],
    );
  }
  paare.push(
    ['hell: Titel und Werte in Vereinsfarbe auf Weiß', L.header, L.background, 4.5],
    ['hell: Kopfschrift auf Tabellenkopf (Anfang)', L.headerText, L.header, 4.5],
    ['hell: Kopfschrift auf Tabellenkopf (Ende)', L.headerText, L.headerEnd, 4.5],
    ['hell: Balken der eigenen Zeile (Grafik)', L.ownBar, L.own, 3],
    ['hell: Balken der eigenen Zeile gegen Weiß (Grafik)', L.ownBar, L.background, 3],
    ['hell: „nächster Gegner“ als Schrift auf Weiß', COLOR_NEXT_BAR, L.background, 4.5],
    ['hell: Balken „nächster Gegner“ (Grafik)', COLOR_NEXT_BAR, COLOR_NEXT, 3],
  );
  // Dunkle Karten: Verlauf `bg1` → `bg0` → `bg2`, dazu die leicht aufgehellten Kacheln (8 %).
  for (const [name, g] of [['bg0', D.bg0], ['bg1', D.bg1], ['bg2', D.bg2]] as const) {
    for (const [zusatz, grund] of [['', g], [' mit Kachel', mischen(D.text, g, 0.08)]] as const) {
      paare.push(
        [`dunkel: Schrift auf ${name}${zusatz}`, D.text, grund, 4.5],
        [`dunkel: helle Nebenschrift auf ${name}${zusatz}`, D.soft, grund, 4.5],
        [`dunkel: gedämpfte Schrift auf ${name}${zusatz}`, D.muted, grund, 4.5],
        [`dunkel: Akzent auf ${name}${zusatz}`, D.accent, grund, 4.5],
        [`dunkel: Gold (Punkte) auf ${name}${zusatz}`, D.gold, grund, 3],
      );
    }
  }
  paare.push(['dunkel: Trikotnummer auf Trikot-Ende', D.text, D.trikot, 4.5], ['dunkel: Trikotnummer auf bg2', D.text, D.bg2, 4.5]);
  // Pillen und Marken (SIEG, MEISTER, C, TW): Schrift `bg0`, sonst die lesbare von beiden.
  for (const fill of [D.accent, D.gold, D.text, D.soft]) paare.push([`dunkel: Schrift auf Pille ${fill}`, schriftAuf(fill, [D.bg0]), fill, 4.5]);
  return paare;
}

describe.each(PALETTEN)('Kontrast der Bilder — %s', (_name, palette) => {
  it.each(paareFuer(palette))('%s', (_paar, vorn, hinten, soll) => {
    expect(kontrast(vorn, hinten)).toBeGreaterThanOrEqual(soll);
  });
});

describe('Kontrast der Bilder — Wirkung', () => {
  it('behält die Wölfe-Farben, wo sie halten, und zeichnet die Tabelle mit dem gezogenen Kopf', () => {
    const { L, D } = themeFor(null);
    expect(L.header).toBe('#003e51');
    expect(D).toMatchObject({ bg0: '#001f2b', bg1: '#003e51', bg2: '#015069', text: '#ffffff' });
    const svg = renderStandingsSvg({ competitionName: 'Liga', ownTeamId: 'a', rows: [], palette: { primary: '#ffd700', secondary: '#ffe680', accent: '#c8102e' } });
    const gold = themeFor({ primary: '#ffd700', secondary: '#ffe680', accent: '#c8102e' });
    expect(gold.L.header).not.toBe('#ffd700');
    expect(svg).toContain(`stop-color="${gold.L.header}"`);
  });
});
