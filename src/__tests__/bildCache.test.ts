import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

/**
 * Der gemeinsame Zwischenspeicher der Bilder (ARC-3-001, PRF-2-002, PRF-2-005):
 * dasselbe SVG wird einmal gerastert, auch wenn viele gleichzeitig fragen;
 * ein gültiger Kurzweg spart das SVG; gedeckelt nach Bytes.
 */

const renderPng = vi.fn();
const renderJpeg = vi.fn();
vi.mock('../lib/handballTableImage', () => ({
  renderPng: (...a: unknown[]) => renderPng(...a),
  renderJpeg: (...a: unknown[]) => renderJpeg(...a),
}));

let cache: typeof import('../lib/bildCache');
beforeAll(async () => { cache = await import('../lib/bildCache'); });

beforeEach(() => {
  cache.leereBildCache();
  renderPng.mockReset();
  renderJpeg.mockReset();
  renderPng.mockImplementation(async (svg: string) => {
    await new Promise(r => setTimeout(r, 20));
    return Buffer.from(`png:${svg}`);
  });
  renderJpeg.mockImplementation(async (svg: string, scale: number) => Buffer.from(`jpg:${scale}:${svg}`));
});

describe('Bild-Zwischenspeicher', () => {
  it('rastert für acht gleichzeitige Anfragen dasselbe SVG genau einmal', async () => {
    const bilder = await Promise.all(Array.from({ length: 8 }, () => cache.svgAlsPng('<svg>tabelle</svg>')));
    expect(renderPng).toHaveBeenCalledTimes(1);
    expect(new Set(bilder.map(b => b.toString())).size).toBe(1);
    // Danach aus dem Speicher.
    await cache.svgAlsPng('<svg>tabelle</svg>');
    expect(renderPng).toHaveBeenCalledTimes(1);
  });

  it('trennt Format und Maßstab', async () => {
    await cache.bildMitKurzweg('zwei', () => '<svg/>', 'jpeg', 2);
    await cache.bildMitKurzweg('klein', () => '<svg/>', 'jpeg', 0.4);
    await cache.svgAlsPng('<svg/>');
    expect(renderJpeg).toHaveBeenCalledTimes(2);
    expect(renderPng).toHaveBeenCalledTimes(1);
  });

  it('baut mit gültigem Kurzweg kein SVG; ein neuer Stand baut neu', async () => {
    const svg = vi.fn(() => '<svg>a</svg>');
    await cache.bildMitKurzweg('seite:1:tabelle:s1', svg);
    await cache.bildMitKurzweg('seite:1:tabelle:s1', svg);
    expect(svg).toHaveBeenCalledTimes(1);
    expect(renderPng).toHaveBeenCalledTimes(1);
    // Neuer Stand, gleiches SVG: das SVG wird gebaut, gerastert aber nicht.
    await cache.bildMitKurzweg('seite:1:tabelle:s2', svg);
    expect(svg).toHaveBeenCalledTimes(2);
    expect(renderPng).toHaveBeenCalledTimes(1);
  });

  it('baut für gleichzeitige Anfragen nach demselben Kurzweg das SVG einmal', async () => {
    const svg = vi.fn(async () => { await new Promise(r => setTimeout(r, 10)); return '<svg>k</svg>'; });
    await Promise.all(Array.from({ length: 8 }, () => cache.bildMitKurzweg('seite:1:kader:s1', svg)));
    expect(svg).toHaveBeenCalledTimes(1);
    expect(renderPng).toHaveBeenCalledTimes(1);
  });

  it('trennt auch im Kurzweg Format und Maßstab — die Vorschau ist nicht das große Bild', async () => {
    const svg = () => '<svg>inline</svg>';
    const gross = await cache.bildMitKurzweg('inline:1:tabelle:s1', svg, 'jpeg', 2);
    const klein = await cache.bildMitKurzweg('inline:1:tabelle:s1', svg, 'jpeg', 0.4);
    expect(gross!.toString()).toContain('jpg:2:');
    expect(klein!.toString()).toContain('jpg:0.4:');
  });

  it('speichert „nichts zu zeichnen“ nicht', async () => {
    const svg = vi.fn(() => null);
    expect(await cache.bildMitKurzweg('x', svg)).toBeNull();
    expect(await cache.bildMitKurzweg('x', svg)).toBeNull();
    expect(svg).toHaveBeenCalledTimes(2);
  });

  it('hält höchstens 24 MB und verdrängt, was am längsten nicht gelesen wurde', async () => {
    renderPng.mockImplementation(async () => Buffer.alloc(5 * 1024 * 1024));
    for (let i = 0; i < 6; i++) await cache.svgAlsPng(`<svg>${i}</svg>`);
    const stand = cache.bildCacheStand();
    expect(stand.bytes).toBeLessThanOrEqual(24 * 1024 * 1024);
    expect(stand.bilder).toBe(4);
    // Das erste ist verdrängt und wird neu gerastert, das letzte nicht.
    renderPng.mockClear();
    await cache.svgAlsPng('<svg>5</svg>');
    expect(renderPng).not.toHaveBeenCalled();
    await cache.svgAlsPng('<svg>0</svg>');
    expect(renderPng).toHaveBeenCalledTimes(1);
  });

  it('rastert höchstens zwei Bilder gleichzeitig, und keines geht verloren (PRF-3-105)', async () => {
    let jetzt = 0, hoechstens = 0;
    renderPng.mockImplementation(async (svg: string) => {
      hoechstens = Math.max(hoechstens, ++jetzt);
      await new Promise(r => setTimeout(r, 5));
      jetzt--;
      if (svg.includes('kaputt')) throw new Error('kaputt');
      return Buffer.from(svg);
    });
    const svgs = ['a', 'kaputt', 'b', 'c', 'd', 'e'];
    const fertig = await Promise.allSettled(svgs.map(s => cache.svgAlsPng(`<svg>${s}</svg>`)));
    expect(hoechstens).toBe(2);
    expect(fertig.map(f => f.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
    // Alle Plätze sind wieder frei.
    await Promise.all(['f', 'g', 'h'].map(s => cache.svgAlsPng(`<svg>${s}</svg>`)));
    expect(hoechstens).toBe(2);
  });

  it('weiß, ob ein Bild da ist, entsteht oder fehlt', async () => {
    const svg = () => '<svg>w</svg>';
    expect(await cache.bildStand('w', svg, 'png', 2)).toBe('neu');
    const lauf = cache.bildMitKurzweg('w', svg);
    expect(await cache.bildStand('w', svg, 'png', 2)).toBe('entsteht');
    expect(cache.offeneBilder()).toBe(1);
    await lauf;
    expect(await cache.bildStand('w', svg, 'png', 2)).toBe('da');
    expect(await cache.bildStand('w', svg, 'webp', 2)).toBe('neu');
    // Neuer Stand der Mannschaft, gleiches Bild: Es liegt schon da.
    expect(await cache.bildStand('w2', svg, 'png', 2)).toBe('da');
    expect(cache.offeneBilder()).toBe(0);
  });

  it('erkennt ein echtes Bild wieder, obwohl Uhrzeit und IDs darin neu sind', async () => {
    const { renderFixtureSvg } = await vi.importActual<typeof import('../lib/handballTableImage')>('../lib/handballTableImage');
    const karte = (stand: string, ort = 'Halle A') => renderFixtureSvg({
      competitionName: 'Liga', homeName: 'A', awayName: 'B', ownIsHome: true, dateLabel: 'Sa.', timeLabel: '14:00 Uhr', venue: ort,
      homeLogo: 'data:image/png;base64,A', awayLogo: 'data:image/png;base64,B', brand: { adresse: 'verein.example', stand },
    });
    expect(karte('22.12.2026 10:00')).not.toBe(karte('22.12.2026 10:00'));
    await cache.bildMitKurzweg('echt1', () => karte('22.12.2026 10:00'));
    expect(await cache.bildStand('echt2', () => karte('22.12.2026 10:07'), 'png', 2)).toBe('da');
    expect(await cache.bildStand('echt3', () => karte('23.12.2026 10:00'), 'png', 2)).toBe('neu');
    expect(await cache.bildStand('echt4', () => karte('22.12.2026 10:07', 'Halle B'), 'png', 2)).toBe('neu');
  });

  it('gibt einer unveränderten Sicht denselben Stand, einer geänderten einen neuen', () => {
    const a = Object.freeze({ team_id: '1', matches: [] });
    const b = Object.freeze({ team_id: '1', matches: [{ score_home: 1 }] });
    expect(cache.standVon(a)).toBe(cache.standVon(a));
    expect(cache.standVon(a)).not.toBe(cache.standVon(b));
  });
});
