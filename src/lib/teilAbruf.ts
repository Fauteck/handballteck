/**
 * Merker für Teile des Tageslaufs, die noch fehlen (OBS-3-106): die Tabelle einer Staffel, der
 * Kader oder der Gegner-Spielplan einer Mannschaft. Ob eine Mannschaft heute dran war, steht an
 * ihren Spielen; scheiterte danach nur ein Teil, wartete er bis zum nächsten Tag.
 *
 * Je Teil höchstens `MAX_VERSUCHE` am Tag mit wachsendem Abstand (5, 10, 20, 40, 80 Minuten): Was
 * die Quelle dann noch nicht hat, holt der nächste Tageslauf. Nur im Speicher — nach einem
 * Neustart fällt eine veraltete Tabelle an ihrem Abrufdatum auf.
 */
const MAX_VERSUCHE = 6;
const ERSTER_ABSTAND_MS = 5 * 60 * 1000;

interface Merker { tag: string; versuche: number; ab: number }

export class TeilAbruf {
  private readonly merker = new Map<string, Merker>();

  constructor(private readonly tagVon: (jetzt: Date) => string) {}

  private heutiger(key: string, jetzt: number): Merker | undefined {
    const m = this.merker.get(key);
    return m && m.tag === this.tagVon(new Date(jetzt)) ? m : undefined;
  }

  /** Beim nächsten Takt dran, ohne dass das schon als Versuch zählt. */
  vormerken(key: string, jetzt: number): void {
    this.merker.set(key, { tag: this.tagVon(new Date(jetzt)), versuche: 0, ab: jetzt });
  }

  /** Ein Versuch ohne das gewünschte Ergebnis: später noch einmal, solange Versuche übrig sind. */
  nochmal(key: string, jetzt: number): void {
    const versuche = (this.heutiger(key, jetzt)?.versuche ?? 0) + 1;
    this.merker.set(key, { tag: this.tagVon(new Date(jetzt)), versuche, ab: jetzt + ERSTER_ABSTAND_MS * 2 ** (versuche - 1) });
  }

  /** Heute nicht mehr versuchen — die Quelle hat dazu nichts (ein Pokal ohne Tabelle). */
  aufgeben(key: string, jetzt: number): void {
    this.merker.set(key, { tag: this.tagVon(new Date(jetzt)), versuche: MAX_VERSUCHE, ab: Infinity });
  }

  erledigt(key: string): void { this.merker.delete(key); }

  /** Offen, fällig und noch Versuche übrig. */
  faellig(key: string, jetzt: number): boolean {
    const m = this.heutiger(key, jetzt);
    return !!m && m.versuche < MAX_VERSUCHE && m.ab <= jetzt;
  }

  /** Steht heute schon etwas dazu fest — offen, gescheitert oder aufgegeben? */
  bekannt(key: string, jetzt: number): boolean { return this.heutiger(key, jetzt) !== undefined; }

  leeren(): void { this.merker.clear(); }
}
