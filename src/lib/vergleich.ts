/** Zeitkonstanter Vergleich zweier Zeichenketten für Schlüssel, Token und Passwörter (ARC-3-378). */
import crypto from 'node:crypto';

export function gleich(a: string, b: string): boolean {
  // Über einen Hash vergleichen, damit weder Länge noch Inhalt durch die Laufzeit verraten werden.
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}
