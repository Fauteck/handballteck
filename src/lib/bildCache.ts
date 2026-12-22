/**
 * Der eine Zwischenspeicher für alle gerasterten Bilder — Microsite,
 * Inline-Modus und Bot (ARC-3-001). Vorher renderte nur die Seite mit Cache,
 * die anderen Wege je Aufruf neu, und gleichzeitige Anfragen für dasselbe
 * Bild renderten parallel.
 *
 * Zwei Schlüssel:
 * - **Inhalt:** Format, Maßstab und Hash des SVG. Dasselbe SVG ergibt dasselbe
 *   Bild, gleich wer es anfragt; ein neuer Stand ist ein neues SVG.
 * - **Kurzweg** (optional): z. B. Mannschaft, Bildart und Stand. Er zeigt auf
 *   einen Inhaltsschlüssel und spart das Bauen des SVG, solange der Stand gilt.
 *
 * Gleichzeitige Anfragen nach demselben Inhalt warten auf ein Rendering
 * (PRF-2-002). Gedeckelt nach Bytes, nicht nach Anzahl (die PNGs liegen
 * zwischen 100 KB und 1 MB); verdrängt wird, was am längsten nicht gelesen
 * wurde.
 *
 * Gerastert wird höchstens zweimal gleichzeitig (PRF-3-105). Wie viele neue Bilder
 * die Seite annimmt, entscheidet die Route (`routes/site.ts`) nach `bildStand` und
 * `offeneBilder`; der Bot wartet einfach, bis er dran ist.
 */
import crypto from 'node:crypto';
import { renderPng, renderJpeg, renderWebp } from './handballTableImage';
import { konfigurationsStand } from '../config';

const MAX_BYTES = 24 * 1024 * 1024;
const FRIST_MS = 10 * 60 * 1000;
/** Mehr Kurzwege als Bilder, aber nicht beliebig viele — jeder neue Stand legt einen an. */
const MAX_KURZWEGE = 1000;

type Eintrag = { at: number; frist: number; bild: Buffer };
const eintraege = new Map<string, Eintrag>();
let belegt = 0;
const unterwegs = new Map<string, Promise<Buffer | null>>();
const kurzwege = new Map<string, string>();

function hash(text: string): string {
  return crypto.createHash('sha1').update(text).digest('base64url');
}

function entfernen(key: string): void {
  const e = eintraege.get(key);
  if (!e) return;
  eintraege.delete(key);
  belegt -= e.bild.length;
}

function ablegen(key: string, bild: Buffer, frist: number): void {
  entfernen(key);
  eintraege.set(key, { at: Date.now(), frist, bild });
  belegt += bild.length;
  // Map hält die Einfügereihenfolge; vorn steht, was am längsten nicht gelesen wurde.
  for (const aeltester of eintraege.keys()) {
    if (belegt <= MAX_BYTES || eintraege.size <= 1) break;
    entfernen(aeltester);
  }
}

function lesen(key: string): Buffer | undefined {
  const e = eintraege.get(key);
  if (!e) return undefined;
  const alter = Date.now() - e.at;
  if (alter < 0 || alter >= e.frist) { entfernen(key); return undefined; }
  eintraege.delete(key);
  eintraege.set(key, e);
  return e.bild;
}

/**
 * Das Bild unter `key` — aus dem Speicher, aus einem schon laufenden Aufbau
 * oder neu von `bauen`. `null` von `bauen` heißt „nichts zu zeichnen“ und
 * wird nicht gespeichert.
 */
export function zwischengespeichert(key: string, bauen: () => Promise<Buffer | null>, frist = FRIST_MS): Promise<Buffer | null> {
  const treffer = lesen(key);
  if (treffer) return Promise.resolve(treffer);
  const laufend = unterwegs.get(key);
  if (laufend) return laufend;
  const p = (async () => {
    try {
      const bild = await bauen();
      if (bild) ablegen(key, bild, frist);
      return bild;
    } finally {
      unterwegs.delete(key);
    }
  })();
  unterwegs.set(key, p);
  return p;
}

export type Format = 'png' | 'jpeg' | 'webp';

/** Ohne das, was sich bei jedem Bauen ändert: die Uhrzeit in der Fußzeile (der Tag zählt) und fortlaufende IDs. */
function inhaltsSchluessel(format: Format, scale: number, svg: string): string {
  const inhalt = svg.replace(/(Stand: [^<]*?)\d{2}:\d{2}/g, '$1').replace(/((?:id="|#)(?:lk|wz|tl|no|pl))\d+/g, '$1');
  return `${format}:${scale}:${hash(inhalt)}`;
}

const GLEICHZEITIG = 2;
let rasternd = 0;
const wartend: Array<() => void> = [];

async function rastern(format: Format, scale: number, svg: string): Promise<Buffer> {
  // Wer wartet, übernimmt den Platz dessen, der fertig ist — deshalb zählt nur hoch, wer gleich einen bekommt.
  if (rasternd < GLEICHZEITIG) rasternd++;
  else await new Promise<void>(frei => { wartend.push(frei); });
  try {
    return await (format === 'png' ? renderPng(svg, scale) : format === 'webp' ? renderWebp(svg, scale) : renderJpeg(svg, scale));
  } finally {
    const naechster = wartend.shift();
    if (naechster) naechster(); else rasternd--;
  }
}

/**
 * Ob ein Bild sofort da ist, gerade entsteht oder erst gerastert werden müsste. Ein neuer Stand der
 * Mannschaft ändert jeden Kurzweg, aber selten das Bild — dann entscheidet der Inhalt.
 */
export async function bildStand(kurzweg: string, svgBauen: () => Promise<string | null> | string | null, format: Format, scale: number): Promise<'da' | 'entsteht' | 'neu'> {
  const weg = `${format}:${scale}:${kurzweg}`;
  const ziel = kurzwege.get(weg);
  if (ziel && lesen(ziel)) return 'da';
  if (unterwegs.has(`weg:${weg}`)) return 'entsteht';
  const svg = await svgBauen();
  if (!svg) return 'neu';
  const key = inhaltsSchluessel(format, scale, svg);
  if (!lesen(key)) return unterwegs.has(key) ? 'entsteht' : 'neu';
  if (kurzwege.size >= MAX_KURZWEGE) kurzwege.clear();
  kurzwege.set(weg, key);
  return 'da';
}

/** Wie viele Bilder gerade entstehen oder darauf warten. */
export function offeneBilder(): number {
  let n = 0;
  for (const key of unterwegs.keys()) if (key.startsWith('weg:')) n++;
  return n;
}

/** Ein SVG als PNG (Standard: doppelt gerastert, 1600 px). */
export async function svgAlsPng(svg: string, scale = 2): Promise<Buffer> {
  return (await zwischengespeichert(inhaltsSchluessel('png', scale, svg), () => rastern('png', scale, svg)))!;
}

/** Ein SVG als JPEG — für den Inline-Modus, der nur JPEG annimmt. */
export async function svgAlsJpeg(svg: string, scale = 2): Promise<Buffer> {
  return (await zwischengespeichert(inhaltsSchluessel('jpeg', scale, svg), () => rastern('jpeg', scale, svg)))!;
}

/**
 * Wie `svgAlsPng`/`svgAlsJpeg`, aber mit Kurzweg: Gilt `kurzweg` noch und
 * liegt sein Bild im Speicher, wird das SVG gar nicht erst gebaut.
 * `svgBauen` liefert null, wenn es nichts zu zeichnen gibt.
 */
export async function bildMitKurzweg(kurzweg: string, svgBauen: () => Promise<string | null> | string | null, format: Format = 'png', scale = 2): Promise<Buffer | null> {
  const weg = `${format}:${scale}:${kurzweg}`;
  const ziel = kurzwege.get(weg);
  if (ziel) {
    const treffer = lesen(ziel);
    if (treffer) return treffer;
    kurzwege.delete(weg);
  }
  // Auch das SVG nur einmal bauen, wenn viele gleichzeitig nach demselben Kurzweg fragen.
  const laufend = unterwegs.get(`weg:${weg}`);
  if (laufend) return laufend;
  const p = (async () => {
    try {
      const svg = await svgBauen();
      if (!svg) return null;
      const key = inhaltsSchluessel(format, scale, svg);
      const bild = await zwischengespeichert(key, () => rastern(format, scale, svg));
      if (kurzwege.size >= MAX_KURZWEGE) kurzwege.clear();
      kurzwege.set(weg, key);
      return bild;
    } finally {
      unterwegs.delete(`weg:${weg}`);
    }
  })();
  unterwegs.set(`weg:${weg}`, p);
  return p;
}

const staende = new WeakMap<object, string>();

/**
 * Der Stand einer Mannschaft für den Kurzweg ihrer Bilder: ein Hash ihrer
 * Sicht und der Konfiguration. Vorher galt `updated_at` der ganzen Übersicht —
 * jeder Live-Takt irgendeiner Mannschaft machte damit die Bilder aller
 * ungültig (PRF-2-002). Die Sicht ist zwischengespeichert und eingefroren,
 * deshalb wird der Hash je Objekt einmal gerechnet.
 */
export function standVon(sicht: object): string {
  let s = staende.get(sicht);
  if (s === undefined) {
    s = hash(JSON.stringify(sicht));
    staende.set(sicht, s);
  }
  return `${s}.${hash(konfigurationsStand())}`;
}

/** Nur für Tests. */
export function leereBildCache(): void {
  eintraege.clear();
  kurzwege.clear();
  belegt = 0;
}

/** Nur für Tests: wie viel der Speicher gerade hält. */
export function bildCacheStand(): { bilder: number; bytes: number } {
  return { bilder: eintraege.size, bytes: belegt };
}
