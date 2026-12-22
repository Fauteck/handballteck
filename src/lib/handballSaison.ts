/**
 * Was zur Saison einer Mannschaft zählt: ihre laufende Saison, ohne Testspiele.
 * Dieselbe Regel für Übersicht, Bilanz, Rekorde und Torjäger — deshalb ohne
 * eigene Importe, damit `handballSicht.ts` und `handballStatistik.ts` sie
 * beide lesen können.
 */

/**
 * Ein Testspiel: Die Quelle führt es als eigenen Wettbewerb („Testspiele
 * Senioren m/w"). Es zählt nicht in Bilanz und Rekorde der Saison — die
 * Tabelle zählt es auch nicht, und beide Zahlen stehen untereinander.
 */
export function istTestspiel(m: { competition_name: string }): boolean {
  return /\b(Testspiel|Freundschaftsspiel)/i.test(m.competition_name);
}

/** Die Spiele ohne Testspiele — außer es gibt nur Testspiele (Vorbereitung): dann alle. */
export function ohneTestspiele<T extends { competition_name: string }>(spiele: readonly T[]): T[] {
  const pflicht = spiele.filter(m => !istTestspiel(m));
  return pflicht.length > 0 ? pflicht : [...spiele];
}

/**
 * Die Spiele einer Mannschaft in ihrer laufenden Saison, aufsteigend nach
 * Anwurf. PRF-3-003: Spiele vergangener Saisons bleiben in der Datenbank,
 * die Übersicht trug sie aber mit — sie wuchs mit jeder Saison, und alte
 * Tabellen, Labels und Bilanzen mischten sich in die neue. Laufend ist die
 * Saison des jüngsten Spiels.
 */
export function laufendeSaison<T extends { starts_at: string; season_id: number }>(spiele: T[]): T[] {
  const sortiert = spiele.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const saison = sortiert.at(-1)?.season_id;
  return sortiert.filter(r => r.season_id === saison);
}
