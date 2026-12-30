/**
 * Ein Takt zur Zeit. Der geplante Takt fällt aus, solange einer läuft; ein angestoßener (Knopf,
 * geänderte Einstellung) wird vorgemerkt und läuft danach genau einmal (ARC-2-300): Der laufende hat
 * seine Mannschaften schon gelesen und sähe die Änderung nicht.
 */
export function taktgeber(arbeit: (vonHand: boolean) => Promise<void>, beendet: () => boolean) {
  let laufend: Promise<void> | null = null;
  /** Null: nichts vorgemerkt. Sonst, ob einer der Anstöße vom Knopf kam. */
  let nachlauf: boolean | null = null;

  function einTakt(vonHand = false): Promise<void> {
    if (laufend) return Promise.resolve();
    laufend = arbeit(vonHand).finally(() => {
      laufend = null;
      const vorgemerkt = nachlauf;
      nachlauf = null;
      if (vorgemerkt !== null && !beendet()) void einTakt(vorgemerkt);
    });
    return laufend;
  }

  function anstossen(vonHand = false): Promise<void> {
    if (!laufend) return einTakt(vonHand);
    nachlauf = (nachlauf ?? false) || vonHand;
    return Promise.resolve();
  }

  /** Der gerade laufende Takt — darauf wartet das Herunterfahren. */
  return { einTakt, anstossen, laufend: () => laufend };
}
