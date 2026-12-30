import { describe, it, expect } from 'vitest';
import { taktgeber } from '../lib/takt';

/** Ein Takt, der erst endet, wenn der Test es sagt. */
function aufbau(beendet = () => false) {
  const laeufe: boolean[] = [];
  let fertig = () => {};
  const takt = taktgeber(vonHand => {
    laeufe.push(vonHand);
    return new Promise<void>(resolve => { fertig = resolve; });
  }, beendet);
  const beenden = async () => { const lauf = takt.laufend(); fertig(); await lauf; };
  return { takt, laeufe, beenden };
}

describe('Takt', () => {
  it('holt Anstöße während eines Laufs danach genau einmal nach, der Knopf gewinnt (ARC-2-300)', async () => {
    const { takt, laeufe, beenden } = aufbau();
    void takt.einTakt();
    void takt.anstossen(true);
    void takt.anstossen();
    expect(laeufe).toEqual([false]);
    await beenden();
    expect(laeufe).toEqual([false, true]);
    await beenden();
    expect(laeufe).toEqual([false, true]);
  });

  it('merkt den geplanten Takt nicht vor', async () => {
    const { takt, laeufe, beenden } = aufbau();
    void takt.einTakt();
    void takt.einTakt();
    await beenden();
    expect(laeufe).toEqual([false]);
  });

  it('startet beim Herunterfahren keinen Nachlauf', async () => {
    let ende = false;
    const { takt, laeufe, beenden } = aufbau(() => ende);
    void takt.anstossen();
    void takt.anstossen(true);
    ende = true;
    await beenden();
    expect(laeufe).toEqual([false]);
  });
});
