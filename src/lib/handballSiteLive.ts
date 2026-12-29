/**
 * Das laufende Spiel auf der Seite: Ticker, Spieluhr, Über- und Unterzahl, Aufstellung,
 * die Reiter der Live-Ansicht — und danach das Fazit mit dem Spiel in Sätzen
 * (`spielGeschichte`). Gestaltung und Regeln: Wiki „Handball-Verfolgung (handball.net)“ §7.
 *
 * Aus `handballSite.ts` gelöst; eingebunden von „Nächstes Spiel“ dort und von der
 * Spielseite (`handballSitePages.ts`).
 */
import { clubName } from '../config';
import { playerNames } from './handballStatistik';
import { type HandballTeamView, type HandballMatchView, type HandballLiveView } from './handballSicht';
import type { HandballLiveSpieler, HandballMatchEventItem } from './handballNetClient';
import { h, DATUM_LANG, routenLinks, ico } from './handballSiteBasis';
import { ZEIT, gegnerVon } from './handballBotTexts';

/** Die Spielzeit, die das letzte Tor abdeckt: 2 × 20, 25 oder 30 Minuten; null bei Verlängerung. */
function spielDauer(letzteMinute: number): number | null {
  return [40, 50, 60].find(d => d >= letzteMinute) ?? null;
}

/**
 * Der Spielverlauf als Kurve: die Führung aus eigener Sicht je Spielminute,
 * über der Nulllinie in Grün, darunter in Rot — eine Grafik, die ohne Namen
 * auskommt und deshalb auch ohne den zweiten Schalter erscheinen darf.
 * Null, wenn die Torfolge fehlt, leer ist oder keine Minuten trägt.
 */
export function spielverlaufSvg(m: HandballMatchView): string | null {
  const events = (m.events ?? []).filter(e => e.minute !== null && e.goal);
  if (events.length < 2) return null;
  const punkte = events.map(e => ({ min: Math.max(0, e.minute!), diff: m.is_home ? e.home - e.away : e.away - e.home, home: e.home, away: e.away }));
  const letzteMinute = Math.max(...punkte.map(p => p.min));
  const dauer = spielDauer(letzteMinute) ?? 60;
  const ende = Math.max(dauer, Math.ceil(letzteMinute));
  const pause = dauer / 2;
  const maxDiff = Math.max(3, ...punkte.map(p => Math.abs(p.diff)));
  const W = 600, H = 170, L = 30, R = 46, T = 14, B = 26;
  const x = (min: number) => L + (min / ende) * (W - L - R);
  const y = (d: number) => T + ((maxDiff - d) / (2 * maxDiff)) * (H - T - B);
  const y0 = y(0);
  // Stufenkurve: der Stand gilt, bis das nächste Tor fällt.
  let d = `M ${x(0).toFixed(1)} ${y0.toFixed(1)}`;
  let letzte = 0;
  for (const p of punkte) {
    d += ` H ${x(p.min).toFixed(1)} V ${y(p.diff).toFixed(1)}`;
    letzte = p.diff;
  }
  d += ` H ${x(ende).toFixed(1)}`;
  const flaeche = `${d} V ${y0.toFixed(1)} Z`;
  const ticks = dauer === 40 ? [0, 10, 20, 30, 40] : dauer === 50 ? [0, 10, 25, 40, 50] : [0, 15, 30, 45, 60];
  const halbzeit = m.halftime_home !== null && m.halftime_away !== null
    ? `${m.halftime_home}:${m.halftime_away}` : null;
  const gid = `sv${m.match_id.replace(/[^a-z0-9]/gi, '')}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Spielverlauf: Führung je Spielminute">
<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="${T}" x2="0" y2="${H - B}"><stop offset="0" stop-color="var(--win)" stop-opacity=".35"/><stop offset="${((y0 - T) / (H - T - B)).toFixed(4)}" stop-color="var(--win)" stop-opacity=".35"/><stop offset="${((y0 - T) / (H - T - B)).toFixed(4)}" stop-color="var(--loss)" stop-opacity=".35"/><stop offset="1" stop-color="var(--loss)" stop-opacity=".35"/></linearGradient></defs>
${ticks.map(t => `<line x1="${x(t).toFixed(1)}" y1="${T}" x2="${x(t).toFixed(1)}" y2="${H - B}" stroke="var(--line)" stroke-width="1"${t === pause ? ' stroke-dasharray="4 4"' : ''}/><text x="${x(t).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${t}${t === pause && halbzeit ? ` · HZ ${halbzeit}` : ''}</text>`).join('')}
<text x="${L - 6}" y="${(y(maxDiff) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">+${maxDiff}</text>
<text x="${L - 6}" y="${(y(-maxDiff) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">−${maxDiff}</text>
<line x1="${L}" y1="${y0.toFixed(1)}" x2="${W - R}" y2="${y0.toFixed(1)}" stroke="var(--muted)" stroke-width="1"/>
<path d="${flaeche}" fill="url(#${gid})" stroke="none"/>
<path d="${d}" fill="none" stroke="var(--hd)" stroke-width="2.5" stroke-linejoin="round"/>
<text x="${(W - R + 6).toFixed(1)}" y="${(y(letzte) + 4).toFixed(1)}" font-size="12" font-weight="700" fill="${letzte > 0 ? 'var(--win)' : letzte < 0 ? 'var(--loss)' : 'var(--muted)'}">${letzte > 0 ? '+' : ''}${letzte}</text>
</svg>`;
}

/** Die Torfolge als Zeile: „1:0 (2.) · 1:1 (4.) …" — der Stand nach jedem Tor, aus Sicht der Quelle (Heim:Gast). */
export function torfolgeText(m: HandballMatchView): string {
  const tore = (m.events ?? []).filter(e => e.goal);
  if (tore.length === 0) return '';
  // Das Tor gehört der Seite, deren Stand gestiegen ist — erkennbar am Stand davor.
  let vorher = { home: 0, away: 0 };
  const teile = tore.map(e => {
    const eigenes = m.is_home ? e.home > vorher.home : e.away > vorher.away;
    vorher = { home: e.home, away: e.away };
    const stand = `${e.home}:${e.away}`;
    const minute = e.minute !== null ? ` (${Math.ceil(e.minute)}.)` : '';
    return eigenes ? `<b>${stand}</b>${minute}` : `${stand}${minute}`;
  });
  return `<p class="torfolge">${teile.join(' · ')}</p>`;
}

/** Ab so vielen Toren in Folge ist es ein Lauf, der einen Satz wert ist. */
const LAUF_AB = 4;

/** Unter so vielen Toren erzählt die Torfolge nichts (abgebrochen, lückenhaft eingetragen). */
const GESCHICHTE_AB_TOREN = 6;

/**
 * Das Spiel in höchstens drei Sätzen, gerechnet aus der Torfolge — ohne
 * Namen und ohne fremden Dienst: der längste Lauf, wann die Führung zuletzt
 * wechselte, und wie die letzten zehn Minuten ausgingen. Stände stehen wie
 * überall Heim:Gast. Leer ohne (brauchbare) Torfolge.
 */
export function spielGeschichte(m: HandballMatchView): string[] {
  const tore = (m.events ?? []).filter(e => e.goal);
  if (tore.length < GESCHICHTE_AB_TOREN) return [];
  const eigen = m.is_home ? m.home_name : m.away_name;
  const gegner = gegnerVon(m);
  const wer = (eigenes: boolean) => (eigenes ? eigen : gegner);
  const min = (e: { minute: number | null }) => (e.minute !== null ? Math.max(1, Math.ceil(e.minute)) : null);
  // Das Tor gehört der Seite, deren Stand gestiegen ist; `diff` ist der Vorsprung der eigenen Mannschaft danach.
  let vorher = { home: 0, away: 0 };
  const folge = tore.map(e => {
    const heimTor = e.home > vorher.home;
    const davor = vorher;
    vorher = { home: e.home, away: e.away };
    return { e, davor, eigenes: m.is_home ? heimTor : !heimTor, diff: m.is_home ? e.home - e.away : e.away - e.home };
  });
  const saetze: string[] = [];

  // 1. Der längste Lauf.
  let bester = { von: 0, bis: 0 };
  for (let i = 0, start = 0; i < folge.length; i++) {
    if (i > 0 && folge[i].eigenes !== folge[i - 1].eigenes) start = i;
    if (i - start > bester.bis - bester.von) bester = { von: start, bis: i };
  }
  const laenge = bester.bis - bester.von + 1;
  if (laenge >= LAUF_AB) {
    const a = folge[bester.von]; const b = folge[bester.bis];
    const zeit = min(a.e) !== null && min(b.e) !== null ? ` zwischen der ${min(a.e)}. und ${min(b.e)}. Minute` : '';
    saetze.push(`Längster Lauf: ${laenge} Tore in Folge für ${wer(a.eigenes)}${zeit}, von ${a.davor.home}:${a.davor.away} auf ${b.e.home}:${b.e.away}.`);
  }

  // 2. Die Führung: wie oft sie wechselte und seit wann der Sieger vorn lag.
  let wechsel = 0; let seite = 0;
  for (const f of folge) {
    const s = Math.sign(f.diff);
    if (s !== 0 && seite !== 0 && s !== seite) wechsel++;
    if (s !== 0) seite = s;
  }
  const wechselSatz = wechsel > 0 ? `Die Führung wechselte ${wechsel === 1 ? 'einmal' : `${wechsel}-mal`}. ` : '';
  const letztes = folge[folge.length - 1];
  const sieger = Math.sign(letztes.diff);
  if (sieger === 0) {
    const zeit = min(letztes.e) !== null ? ` in der ${min(letztes.e)}. Minute` : '';
    saetze.push(`${wechselSatz}Der Ausgleich zum ${letztes.e.home}:${letztes.e.away} fiel${zeit}.`);
  } else {
    // Das letzte Tor, nach dem der Sieger nicht vorn lag — das Tor danach war die Führung, die hielt.
    let zuletztNichtVorn = -1;
    folge.forEach((f, i) => { if (Math.sign(f.diff) !== sieger) zuletztNichtVorn = i; });
    const entscheidend = folge[zuletztNichtVorn + 1];
    if (zuletztNichtVorn === -1) saetze.push(`${wer(sieger > 0)} lag vom ersten Tor an vorn.`);
    else if (entscheidend) {
      const zeit = min(entscheidend.e) !== null ? ` in der ${min(entscheidend.e)}. Minute` : '';
      saetze.push(`${wechselSatz}${wer(sieger > 0)} ging${zeit} mit ${entscheidend.e.home}:${entscheidend.e.away} in Führung und gab sie nicht mehr ab.`);
    }
  }

  // 3. Die letzten zehn Minuten — nur, wenn jedes Tor eine Spielminute trägt.
  if (folge.every(f => f.e.minute !== null)) {
    const ende = Math.max(...folge.map(f => f.e.minute as number));
    const dauer = spielDauer(ende);
    if (dauer) {
      const schluss = folge.filter(f => (f.e.minute as number) > dauer - 10);
      const eigene = schluss.filter(f => f.eigenes).length;
      const fremde = schluss.length - eigene;
      if (eigene !== fremde) saetze.push(`Die letzten zehn Minuten gingen mit ${Math.max(eigene, fremde)}:${Math.min(eigene, fremde)} Toren an ${wer(eigene > fremde)}.`);
      else if (schluss.length > 0) saetze.push(`Die letzten zehn Minuten endeten ${eigene}:${fremde}.`);
    }
  }
  return saetze;
}

/** Die Spielgeschichte als Liste unter der Kurve — leer, wenn es nichts zu erzählen gibt. */
export function spielGeschichteHtml(m: HandballMatchView): string {
  const saetze = spielGeschichte(m);
  return saetze.length > 0 ? `<ul class="lines geschichte">${saetze.map(s => `<li>${h(s)}</li>`).join('')}</ul>` : '';
}

/**
 * Der Spielverlauf zu einem beendeten Spiel, aufklappbar. Er kommt ohne Namen
 * aus und steht immer da. Den Spielbericht der Quelle zeigt die Seite nicht
 * mehr — es bleibt der Verweis auf den Spielberichtsbogen (PDF). Leer, wenn
 * es keine Torfolge gibt. Immer zugeklappt, auch unter dem letzten Spiel.
 * Die Kurve und das Spiel in drei Sätzen (`spielGeschichte`): Die Torfolge
 * als Text (bis zu 60 Zwischenstände je Spiel) steht auf der Spielseite,
 * nicht 25-mal im Spielplan.
 */
export function spielDetailsHtml(m: HandballMatchView): string {
  const verlauf = spielverlaufSvg(m);
  if (!verlauf) return '';
  return `<details class="more"><summary>Spielverlauf</summary>
    <div class="verlauf">${verlauf}</div>${spielGeschichteHtml(m)}
  </details>`;
}

/**
 * Wer ein Tor geworfen hat: bei der eigenen Mannschaft der Name aus dem Kader
 * (die Spieler-ID ist die Brücke, die Torfolge selbst maskiert bei der
 * Jugend), beim Gegner und ohne Kadereintrag die Rückennummer.
 */
function werfer(e: { player_id?: string | null; number?: number | null }, eigenes: boolean, namen: Map<string, string>): string | null {
  const name = eigenes && e.player_id ? namen.get(e.player_id) : undefined;
  if (name) return name;
  return e.number !== null && e.number !== undefined ? `Nr. ${e.number}` : null;
}

/** Vorsätze, die im Vereinsnamen nicht der Name sind („HSG Wölfe Voreifel“ → „Wölfe“). */
const VEREINS_VORSATZ = /^(HSG|JSG|SG|SC|TV|TuS|TSV|TSG|TG|TB|SV|HC|HV|VfL|VfB|MTV|DJK|BSV|ASV|SpVgg|FC|Handball)$/i;

/** Der Kurzname des Vereins für den Ticker: das erste Wort ohne Vorsatz. */
export function vereinsKurzname(name = clubName()): string {
  const woerter = name.split(/\s+/).filter(Boolean);
  return woerter.find(w => !VEREINS_VORSATZ.test(w)) ?? woerter[0] ?? name;
}

/** Ein Ereignis des Tickers mit allem, was Ticker, Statistik und Fazit daraus lesen. */
interface TickerEreignis {
  art: NonNullable<HandballMatchEventItem['kind']>;
  minute: number | null;
  home: number;
  away: number;
  block: string;
  /** true: Heim, false: Gast, null: unbekannt. */
  fuerHeim: boolean | null;
  eigenes: boolean;
  playerId: string | null;
  number: number | null;
  siebenmeter: boolean;
  /** „Ausgleich“, „Führung“, „3:0-Lauf“ — nur bei Toren. */
  hinweise: string[];
  /** Nummer der Auszeit dieser Mannschaft (1–3). */
  auszeitNr?: number;
}

/** Ab so vielen Toren in Folge steht der Lauf am Tor. */
const LAUF_HINWEIS_AB = 3;

export function tickerEreignisse(m: HandballMatchView, items: HandballMatchEventItem[]): TickerEreignis[] {
  let davor = { home: 0, away: 0 };
  let lauf = { heim: null as boolean | null, zahl: 0 };
  const auszeiten = { heim: 0, gast: 0 };
  return items.map(e => {
    const art = e.kind ?? 'tor';
    const fuerHeim = typeof e.is_home === 'boolean' ? e.is_home
      : art === 'tor' ? (e.home > davor.home ? true : e.away > davor.away ? false : null) : null;
    const hinweise: string[] = [];
    if (art === 'tor' && fuerHeim !== null) {
      const vorherDiff = fuerHeim ? davor.home - davor.away : davor.away - davor.home;
      const jetztDiff = fuerHeim ? e.home - e.away : e.away - e.home;
      if (jetztDiff === 0) hinweise.push('Ausgleich');
      else if (jetztDiff > 0 && vorherDiff <= 0 && davor.home + davor.away > 0) hinweise.push('Führung');
      lauf = lauf.heim === fuerHeim ? { heim: fuerHeim, zahl: lauf.zahl + 1 } : { heim: fuerHeim, zahl: 1 };
      if (lauf.zahl >= LAUF_HINWEIS_AB) hinweise.push(`${lauf.zahl}:0-Lauf`);
    }
    let auszeitNr: number | undefined;
    if (art === 'auszeit' && fuerHeim !== null) auszeitNr = fuerHeim ? ++auszeiten.heim : ++auszeiten.gast;
    if (art === 'tor') davor = { home: e.home, away: e.away };
    return {
      art, minute: e.minute, home: e.home, away: e.away, block: e.block, fuerHeim,
      eigenes: fuerHeim !== null && fuerHeim === m.is_home,
      playerId: e.player_id ?? null, number: e.number ?? null, siebenmeter: e.siebenmeter === true, hinweise, auszeitNr,
    };
  });
}

/** Der Name einer Seite im Ticker: die eigene als Kurzname des Vereins, der Gegner wie in der Spielliste. */
function seitenName(m: HandballMatchView, fuerHeim: boolean | null): string | null {
  if (fuerHeim === null) return null;
  return fuerHeim === m.is_home ? vereinsKurzname() : gegnerVon(m);
}

function minuteText(e: { minute: number | null }): string {
  return e.minute !== null ? `${Math.max(1, Math.ceil(e.minute))}.` : '–';
}

/** Eine Zeile des Tickers als HTML. */
function tickerZeile(m: HandballMatchView, e: TickerEreignis, namen: Map<string, string>): string {
  const min = `<span class="min">${minuteText(e)}</span>`;
  const fuer = seitenName(m, e.fuerHeim);
  const wer = e.fuerHeim === null ? null : werfer({ player_id: e.playerId, number: e.number }, e.eigenes, namen);
  const wen = `${fuer ? ` für ${h(fuer)}` : ''}${wer ? ` <span class="werfer">(${h(wer)})</span>` : ''}`;
  if (e.art === 'anpfiff' || e.art === 'halbzeit' || e.art === 'abpfiff') {
    const text = e.art === 'halbzeit' ? `Halbzeit · <b>${e.home}:${e.away}</b>`
      : e.art === 'abpfiff' ? `Abpfiff · <b>${e.home}:${e.away}</b>`
        : /^2\./.test(e.block) ? 'Anpfiff 2. Halbzeit' : 'Anpfiff';
    return `<li class="phase">${min} ${text}</li>`;
  }
  if (e.art === 'tor') {
    const hinweise = e.hinweise.map(t => ` <span class="hinweis">${h(t)}</span>`).join('');
    return `<li${e.eigenes ? ' class="eigen"' : ''}>${min} Tor${e.siebenmeter ? ' (7m)' : ''}${wen} · <b>${e.home}:${e.away}</b>${hinweise}</li>`;
  }
  const marke = e.art === 'zeitstrafe' ? '<span class="strafe zeit">2′</span>Zeitstrafe'
    : e.art === 'verwarnung' ? '<span class="strafe gelb" aria-hidden="true"></span>Verwarnung'
      : e.art === 'disqualifikation' ? '<span class="strafe rot" aria-hidden="true"></span>Disqualifikation'
        : e.art === 'auszeit' ? `<span class="strafe zeit">T</span>Auszeit${e.auszeitNr ? ` ${e.auszeitNr}/3` : ''}`
          : '<span class="strafe zeit">7m</span>Siebenmeter verworfen';
  return `<li class="karte${e.eigenes ? ' eigen' : ''}">${min} ${marke}${wen}</li>`;
}

/** Ein Ereignis als Klartext — für die Ansage an Screenreader und die Startseite. */
export function ereignisKlartext(m: HandballMatchView, e: TickerEreignis, namen: Map<string, string>): string {
  const fuer = seitenName(m, e.fuerHeim);
  const wer = e.fuerHeim === null ? null : werfer({ player_id: e.playerId, number: e.number }, e.eigenes, namen);
  const wen = `${fuer ? ` ${fuer}` : ''}${wer ? ` (${wer})` : ''}`;
  const stand = `${e.home}:${e.away}`;
  switch (e.art) {
    case 'tor': return `${minuteText(e)} Tor${e.siebenmeter ? ' (7m)' : ''}${wen} · ${stand}`;
    case 'zeitstrafe': return `${minuteText(e)} Zeitstrafe${wen}`;
    case 'verwarnung': return `${minuteText(e)} Verwarnung${wen}`;
    case 'disqualifikation': return `${minuteText(e)} Disqualifikation${wen}`;
    case 'auszeit': return `${minuteText(e)} Auszeit${wen}`;
    case 'siebenmeter_fehlwurf': return `${minuteText(e)} Siebenmeter verworfen${wen}`;
    case 'halbzeit': return `Halbzeit · ${stand}`;
    case 'abpfiff': return `Abpfiff · ${stand}`;
    default: return /^2\./.test(e.block) ? 'Anpfiff 2. Halbzeit' : 'Anpfiff';
  }
}

/** Dauer einer Zeitstrafe; eine Disqualifikation schwächt die Mannschaft ebenso zwei Minuten. */
const STRAFE_MIN = 2;

/**
 * Über- oder Unterzahl aus den Strafen: Wer gerade wie viele Spieler auf der
 * Bank hat, gemessen an der Spielminute `jetzt` (Minute über beide
 * Halbzeiten). Null, wenn beide gleich viele haben.
 */
export function zahlenverhaeltnis(ereignisse: TickerEreignis[], jetzt: number): { eigeneWeniger: number; gegnerWeniger: number; bis: number } | null {
  const aktiv = ereignisse.filter(e => (e.art === 'zeitstrafe' || e.art === 'disqualifikation') && e.minute !== null && e.fuerHeim !== null
    && e.minute <= jetzt && jetzt < e.minute + STRAFE_MIN);
  const eigene = aktiv.filter(e => e.eigenes);
  const gegner = aktiv.filter(e => !e.eigenes);
  if (eigene.length === gegner.length) return null;
  const mehr = eigene.length > gegner.length ? eigene : gegner;
  return { eigeneWeniger: eigene.length, gegnerWeniger: gegner.length, bis: Math.max(...mehr.map(e => (e.minute as number) + STRAFE_MIN)) };
}

/** „29:39“ → Sekunden; null ohne lesbare Uhr. */
function uhrSekunden(min: string | null | undefined): number | null {
  const t = /^(\d{1,3})(?::(\d{2}))?/.exec(min ?? '');
  return t ? Number(t[1]) * 60 + Number(t[2] ?? 0) : null;
}

/** So lange zählt die Seite die Spieluhr ohne neues Ereignis weiter — danach steht sie wieder. */
export const UHR_WEITER_MAX_S = 5 * 60;

function uhrText(sek: number): string {
  return `${Math.floor(sek / 60)}:${String(Math.floor(sek % 60)).padStart(2, '0')}`;
}

/**
 * Die Spieluhr der Live-Ansicht. Die Quelle nennt nur die Minute des letzten
 * Ereignisses; ab dem Zeitpunkt, an dem der Live-Takt sie zuerst sah, zählt
 * die Seite weiter (höchstens fünf Minuten, `app.js` jede Sekunde) und
 * schreibt „ca.“ davor. In der Halbzeitpause steht sie.
 */
function spieluhrHtml(live: HandballLiveView, pause: boolean, now: Date): { html: string; sekunden: number | null } {
  const basis = uhrSekunden(live.minute);
  if (basis === null) return { html: '', sekunden: null };
  if (pause) return { html: '<span class="uhr">Halbzeitpause</span>', sekunden: basis };
  const seit = live.uhr_seit ? Date.parse(live.uhr_seit) : NaN;
  const weiter = Number.isFinite(seit) ? Math.min(UHR_WEITER_MAX_S, Math.max(0, (now.getTime() - seit) / 1000)) : 0;
  const sek = basis + weiter;
  const daten = Number.isFinite(seit) ? ` data-uhr="${basis}" data-uhr-seit="${seit}" data-uhr-max="${UHR_WEITER_MAX_S}"` : '';
  return { html: `<span class="uhr"${daten}>${weiter > 0 ? 'ca. ' : ''}${uhrText(sek)} Min.</span>`, sekunden: sek };
}

/**
 * Die eigene Aufstellung (Reiter „Aufstellung“): Nummer, Name, Tore, 7m
 * (Treffer/Versuche) und Zeitstrafen. Die Aufstellung der Quelle kommt nur
 * alle zwei Minuten; Tore, Strafen und Siebenmeter zählt die Seite deshalb
 * zusätzlich aus dem Ticker und nimmt je Spalte den höheren Wert — so
 * widersprechen sich Ticker und Tabelle nicht. Namen aus dem Kader, ohne
 * Eintrag bleibt die Nummer. Sortiert nach Rückennummer.
 */
function aufstellungHtml(spieler: HandballLiveSpieler[], namen: Map<string, string>, ereignisse: TickerEreignis[] = []): string {
  const zaehle = (id: string, pruefe: (e: TickerEreignis) => boolean) => ereignisse.filter(e => e.eigenes && e.playerId === id && pruefe(e)).length;
  const zeilen = spieler.slice().sort((a, b) => a.number - b.number).map(p => {
    const name = namen.get(p.playerId) ?? '–';
    const tore = Math.max(p.goals, zaehle(p.playerId, e => e.art === 'tor'));
    const siebenTore = Math.max(p.sevenMeterGoals, zaehle(p.playerId, e => e.art === 'tor' && e.siebenmeter));
    const siebenVersuche = Math.max(p.sevenMeterAttempts, siebenTore + zaehle(p.playerId, e => e.art === 'siebenmeter_fehlwurf'));
    const zeitstrafen = Math.max(p.twoMinutes, zaehle(p.playerId, e => e.art === 'zeitstrafe'));
    const sieben = siebenVersuche > 0 ? `${siebenTore}/${siebenVersuche}` : '–';
    return `<tr><td class="nr">${p.number}</td><td>${h(name)}${p.isGoalkeeper ? ' <span class="muted small">TW</span>' : ''}</td><td class="z">${tore || '–'}</td><td class="z">${sieben}</td><td class="z">${zeitstrafen > 0 ? `${zeitstrafen}×` : '–'}</td></tr>`;
  }).join('');
  return `<table class="livekader" aria-label="Aufstellung und Statistik"><thead><tr><th class="nr">Nr.</th><th>Name</th><th class="z">Tore</th><th class="z">7m</th><th class="z">2 Min.</th></tr></thead><tbody>${zeilen}</tbody></table>`;
}

/** Die Steuerung der Live-Meldungen: Vibration an oder aus — gilt nur für dieses Gerät, das Skript blendet sie ein. */
export const VIBRATION_KNOPF = `<button type="button" class="btn ghost" data-vibration aria-pressed="true" hidden><span data-an>${ico('vibrate')} Vibration an</span><span data-aus hidden>${ico('vibrateOff')} Vibration aus</span></button>`;

/** Der Schalter „Nur Tore“ über dem Ticker — gilt nur für dieses Gerät, das Skript blendet ihn ein. */
const TICKER_FILTER_KNOPF = '<button type="button" class="btn ghost filterknopf" data-tickerfilter aria-pressed="false" hidden>Nur Tore</button>';

/** Drei Reiter ohne Skript: Radioknöpfe in einer Leiste, `:has()` zeigt das gewählte Feld. */
function reiterHtml(m: HandballMatchView, felder: Array<{ art: string; titel: string; inhalt: string }>): string {
  const sauber = m.match_id.replace(/[^\w-]/g, '');
  const rid = (art: string) => `reiter-${art}-${sauber}`;
  // Die IDs tragen die Spiel-ID, damit `app.js` die Wahl über die Aktualisierung rettet.
  const leiste = felder.map((f, i) => `<input type="radio" class="reiter-wahl w-${f.art}" name="reiter-${h(m.match_id)}" id="${rid(f.art)}"${i === 0 ? ' checked' : ''}><label for="${rid(f.art)}">${f.titel}</label>`).join('');
  return `<div class="reiter">
    <div class="reiter-leiste" role="radiogroup" aria-label="Ansicht">${leiste}</div>
    ${felder.map(f => `<div class="reiter-feld f-${f.art}">${f.inhalt}</div>`).join('\n    ')}
  </div>`;
}

/**
 * Die Live-Ansicht anstelle von „Nächstes Spiel": Spielstand klassisch (Heim
 * links, Gast rechts), Spieluhr, Über-/Unterzahl und drei Reiter — Ticker,
 * Aufstellung, Spielinfo. Liest nur, was der Live-Takt gespeichert hat; fehlt
 * es (der Takt ist aus oder die Quelle meldet noch nichts), bleibt es beim
 * Spielstand der Spielliste und einem Hinweis. `knoepfe`: was die Spielseite
 * unter dem Spiel zusätzlich anbietet.
 */
export function liveSpielHtml(team: HandballTeamView, m: HandballMatchView, now: Date, knoepfe = ''): string {
  const live = m.live;
  const start = new Date(m.starts_at);
  const mitLive = live !== null && live.home !== null && live.away !== null;
  const heim = mitLive ? live.home : m.score_home;
  const gast = mitLive ? live.away : m.score_away;
  const stand = heim !== null && gast !== null ? `${heim}:${gast}` : '–:–';
  const hz = live?.halftime ? `${live.halftime.home}:${live.halftime.away}` : '';
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  const namen = playerNames(team.team_id);
  const ereignisse = live ? tickerEreignisse(m, live.items) : [];
  const letztes = ereignisse[ereignisse.length - 1];
  const pause = letztes?.art === 'halbzeit';
  const uhr = live ? spieluhrHtml(live, pause, now) : { html: '', sekunden: null };
  // Die Minute über beide Halbzeiten, an der die Strafen gemessen werden: das letzte Ereignis plus die weitergezählte Zeit.
  const letzteMinute = [...ereignisse].reverse().find(e => e.minute !== null)?.minute ?? null;
  const basis = uhrSekunden(live?.minute);
  const jetztMinute = letzteMinute !== null ? letzteMinute + (uhr.sekunden !== null && basis !== null ? (uhr.sekunden - basis) / 60 : 0) : null;
  const zahl = jetztMinute !== null && !pause ? zahlenverhaeltnis(ereignisse, jetztMinute) : null;
  const wir = vereinsKurzname();
  const zahlHtml = zahl ? `<p class="zahl ${zahl.eigeneWeniger > zahl.gegnerWeniger ? 'unter' : 'ueber'}">${h(wir)} in ${zahl.eigeneWeniger > zahl.gegnerWeniger ? 'Unterzahl' : 'Überzahl'} · bis ca. ${Math.ceil(zahl.bis)}. Min.</p>` : '';

  const zeilen = ereignisse.map(e => tickerZeile(m, e, namen)).reverse();
  const nurToreMoeglich = ereignisse.some(e => e.art !== 'tor');
  const TICKER_SICHTBAR = 6;
  const oben = zeilen.slice(0, TICKER_SICHTBAR).join('');
  const aeltere = zeilen.slice(TICKER_SICHTBAR);
  const wort = nurToreMoeglich ? 'Ereignisse' : 'Tore';
  const tickerFeld = oben
    ? `${nurToreMoeglich ? TICKER_FILTER_KNOPF : ''}<ol class="livetore" aria-label="Letzte ${wort}">${oben}</ol>
    ${aeltere.length > 0 ? `<details class="more ticker"><summary>Alle ${zeilen.length} ${wort}</summary><ol class="livetore" aria-label="Frühere ${wort}">${aeltere.join('')}</ol></details>` : ''}`
    : '<p class="muted small">Noch kein Tor. Der Ticker füllt sich, sobald handball.net Ereignisse meldet.</p>';
  const kaderFeld = live?.aufstellung && live.aufstellung.length > 0
    ? aufstellungHtml(live.aufstellung, namen, ereignisse)
    : '<p class="muted small">Die Aufstellung kommt, sobald handball.net sie meldet.</p>';
  const auszeit = (eigen: boolean) => ereignisse.filter(e => e.art === 'auszeit' && e.eigenes === eigen && e.fuerHeim !== null).length;
  const routen = routenLinks(m);
  const infoFeld = `<ul class="lines spielinfo">
      <li><span class="lbl">Anwurf</span> ${h(ZEIT.format(start))} Uhr · ${m.is_home ? 'Heimspiel' : 'Auswärts'}</li>
      ${hz ? `<li><span class="lbl">Halbzeit</span> ${h(hz)}</li>` : ''}
      ${ereignisse.length > 0 ? `<li><span class="lbl">Auszeiten</span> ${h(wir)} ${auszeit(true)}/3 · ${h(gegnerVon(m))} ${auszeit(false)}/3</li>` : ''}
      <li><span class="lbl">Wettbewerb</span> ${h(m.competition_name)}${m.round ? `, ${m.round}. Spieltag` : ''}</li>
      ${halle ? `<li><span class="lbl">Halle</span> ${ico('pin')} ${h(halle)}</li>` : ''}
    </ul>
    ${routen.length > 0 ? `<div class="row mt-3">${routen.map(r => `<a class="btn ghost" href="${h(r.href)}" target="_blank" rel="noopener noreferrer">${ico('route')} ${h(r.label)}</a>`).join('')}</div>` : ''}`;
  const vorMin = live ? Math.max(0, Math.round((now.getTime() - Date.parse(live.fetched_at)) / 60000)) : null;
  const ansage = letztes ? ereignisKlartext(m, letztes, namen) : '';
  const uhrZeile = [uhr.html, live?.block && !pause ? h(live.block) : null, hz ? `Halbzeit ${h(hz)}` : null].filter(Boolean).join(' · ');
  return `<section class="card dark next live s-next" id="naechstes"${ansage ? ` data-ansage="${h(ansage)}"` : ''}>
  <h2>Läuft gerade <span class="badge live">Live</span></h2>
  <div class="livestand" aria-label="Spielstand" data-stand="${heim !== null && gast !== null ? stand : ''}" data-heim="${m.is_home ? '1' : '0'}">
    <span class="seite">${h(m.home_name)}</span>
    <b class="tore-gross">${stand}</b>
    <span class="seite">${h(m.away_name)}</span>
  </div>
  <div class="info">
    <span>${uhrZeile || 'Anwurf war um ' + h(ZEIT.format(start)) + ' Uhr'}</span>
  </div>
  ${zahlHtml}
  ${reiterHtml(m, [
    { art: 'ticker', titel: 'Ticker', inhalt: tickerFeld },
    { art: 'kader', titel: 'Aufstellung', inhalt: kaderFeld },
    { art: 'info', titel: 'Spielinfo', inhalt: infoFeld },
  ])}
  <p class="muted small abs-25"><span data-frisch>${vorMin !== null ? (vorMin < 1 ? 'Stand gerade eben' : `Stand vor ${vorMin} Min.`) : 'Der Zwischenstand kommt, sobald handball.net ihn liefert'} · die Seite aktualisiert sich selbst · </span>Quelle: <a href="${h(m.url)}" target="_blank" rel="noopener noreferrer">handball.net</a></p>
  <div class="row mt-14">
    ${VIBRATION_KNOPF}${knoepfe}
  </div>
</section>`;
}

/** Die gemeldete Aufstellung vor dem Anwurf: Nummer und Name, sortiert nach Rückennummer. */
export function vorabKaderHtml(spieler: HandballLiveSpieler[], namen: Map<string, string>): string {
  const zeilen = spieler.slice().sort((a, b) => a.number - b.number)
    .map(p => `<li><span class="nr">${p.number}</span> ${h(namen.get(p.playerId) ?? '–')}${p.isGoalkeeper ? ' <span class="muted small">TW</span>' : ''}</li>`).join('');
  return `<details class="more aufstellung-vorab"><summary>Aufstellung (${spieler.length} gemeldet)</summary><ul class="vorabkader">${zeilen}</ul></details>`;
}

/**
 * Das Fazit nach dem Abpfiff bis Montagabend anstelle von „Nächstes Spiel“:
 * Endstand, Halbzeit, beste Werfer, das Spiel in Sätzen und der ganze
 * Ticker zum Aufklappen. Liest den letzten Stand des Live-Takts. `fuss`: was
 * die Spielseite darunter zusätzlich zeigt.
 */
export function fazitHtml(team: HandballTeamView, m: HandballMatchView, live: HandballLiveView, naechstes: HandballMatchView | null, fuss = ''): string {
  const namen = playerNames(team.team_id);
  const ereignisse = tickerEreignisse(m, live.items);
  const heim = m.score_home ?? live.home;
  const gast = m.score_away ?? live.away;
  const hz = m.halftime_home !== null && m.halftime_away !== null ? `${m.halftime_home}:${m.halftime_away}` : live.halftime ? `${live.halftime.home}:${live.halftime.away}` : '';
  // Solange die Quelle kein Ergebnis nennt, entscheidet der letzte Live-Stand.
  const vorsprung = heim === null || gast === null ? null : m.is_home ? heim - gast : gast - heim;
  const ausgang = m.won === true ? 'Sieg' : m.won === false ? 'Niederlage'
    : vorsprung === null ? null : vorsprung > 0 ? 'Sieg' : vorsprung < 0 ? 'Niederlage' : 'Unentschieden';
  // Beste Werfer der eigenen Mannschaft: aus der Aufstellung, ergänzt um die Tore im Ticker.
  const imTicker = new Map<string, number>();
  for (const e of ereignisse) if (e.art === 'tor' && e.eigenes && e.playerId) imTicker.set(e.playerId, (imTicker.get(e.playerId) ?? 0) + 1);
  const nummer = new Map<string, number>();
  for (const e of ereignisse) if (e.playerId && e.number !== null) nummer.set(e.playerId, e.number);
  for (const p of live.aufstellung ?? []) nummer.set(p.playerId, p.number);
  const toreJe = new Map<string, number>(imTicker);
  for (const p of live.aufstellung ?? []) toreJe.set(p.playerId, Math.max(p.goals, imTicker.get(p.playerId) ?? 0));
  const beste = [...toreJe.entries()].filter(([, t]) => t > 0).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([id, t]) => `${namen.get(id) ?? (nummer.has(id) ? `Nr. ${nummer.get(id)}` : 'Unbekannt')} (${t})`);
  const saetze = spielGeschichte({ ...m, events: live.items.filter(e => e.goal) });
  const zeilen = ereignisse.map(e => tickerZeile(m, e, namen)).reverse();
  const naechstesZeile = naechstes ? `<p class="muted small abs-3">Nächstes Spiel: ${h(DATUM_LANG.format(new Date(naechstes.starts_at)))}, ${h(ZEIT.format(new Date(naechstes.starts_at)))} Uhr ${naechstes.is_home ? 'gegen' : 'bei'} ${h(gegnerVon(naechstes))}</p>` : '';
  return `<section class="card dark next s-next fazit" id="naechstes">
  <h2>Abpfiff${ausgang ? ` <span class="badge">${h(ausgang)}</span>` : ''}</h2>
  <div class="livestand" aria-label="Endstand">
    <span class="seite">${h(m.home_name)}</span>
    <b class="tore-gross">${heim ?? '–'}:${gast ?? '–'}</b>
    <span class="seite">${h(m.away_name)}</span>
  </div>
  <div class="info"><span>${hz ? `Halbzeit ${h(hz)} · ` : ''}${h(m.competition_name)}${m.round ? `, ${m.round}. Spieltag` : ''}</span></div>
  ${beste.length > 0 ? `<p class="beste"><span class="lbl">Beste Werfer</span> ${beste.map(b => h(b)).join(' · ')}</p>` : ''}
  ${saetze.length > 0 ? `<ul class="lines geschichte">${saetze.map(t => `<li>${h(t)}</li>`).join('')}</ul>` : ''}
  ${zeilen.length > 0 ? `<details class="more ticker"><summary>Ticker zum Nachlesen (${zeilen.length})</summary><ol class="livetore">${zeilen.join('')}</ol></details>` : ''}
  ${naechstesZeile}${fuss}
</section>`;
}
