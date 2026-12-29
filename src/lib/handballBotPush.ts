/**
 * Die Meldungen des Bots von sich aus: Ankündigung, Aufstellung, Halbzeit,
 * Endstand, Verlegung und Saisonbilanz — je Lauf des Takts einmal
 * geprüft und an die Abonnenten verteilt. Aus `handballBot.ts` gelöst
 * (ARC-3-001); Zustellung und Protokoll bleiben dort, weil auch `/rundruf`
 * sie braucht.
 */

import { type HandballBotDeps, DEFAULT_DEPS } from './handballBotSenden';
import { VersandAbgebrochen, Versandrunde, nieAngekommen } from './handballBotRunde';
import { nachsenden, protokollAufraeumen, rundsenden, fuerTeam, ALLE, protokolliere, zustellungGescheitert, NUR_ALLES, KONFETTI_EFFECT_ID, rundsendenBild, anAlle, mitEffekt, merke as merkeInDb, vergiss as vergissInDb, merkerLaden } from './handballBotZustellung';
import { ankuendigungFaelligAb } from './handballBot';
import { halbzeitTastatur } from './handballBotAntworten';
import { isHandballBotEnabled, listSubscribers, CHANGE_MAX_AGE_MS, verfolgt, GRUSS_ABSTAND_ZUR_ANKUENDIGUNG_MS, LINEUP_FROM_MS, LINEUP_UNTIL_MS, HALFTIME_FROM_MS, HALFTIME_UNTIL_MS, RATED_MAX_AGE_MS, RESULT_MAX_AGE_MS } from './handballBotBasis';
import { handballOverview, aktuellesSpiel, type HandballOverview } from './handballSicht';
import { istTestspiel } from './handballSaison';
import { changesFor, opponentFormFor, setzeHalbzeit, storeLineup, saisonVorbei } from './handballTeam';
import { merkeAnwurfSchaetzung } from './handballZeitzone';
import { playerStats } from './handballStatistik';
import { textAenderung, routenTastatur, gegnerId, textAnkuendigung, ankuendigungTastatur, spielTastatur, spieltagsGrussFaellig, textSpieltag, eigeneSeite, textAufstellung, textHalbzeit, textEndstand, endstandTastatur, namenAus, tabellenBewegung, textSaison } from './handballBotTexts';
import { type HandballMatch, fetchTeamMatches, fetchLineups, fetchMatchEvents, type HandballLineupSide } from './handballNetClient';
import { serviceLog } from './serviceLogger';
import { type EndstandKarteExtras, endstandBild, endstandAnimation, bildSaison } from './handballBotImages';
import { svgAlsPng } from './bildCache';

export interface HandballBotPushResult {
  messages: number;
  recipients: number;
  /** Aufrufe nach handball.net aus dem Bot heraus: Aufstellung, Torfolge, Gegner-Spielplan. */
  fetches: number;
  /** Telegram hat nicht geantwortet: Der Rest der Runde wartet auf den nächsten Takt. */
  abgebrochen?: boolean;
}

/** So alt darf der Stand des Live-Takts sein, damit `halbzeitHolen` die Torfolge nicht selbst holt. */
const LIVE_FRISCH_MS = 5 * 60 * 1000;

/** Brach die letzte Runde ab, fragt die nächste erst, ob Telegram wieder antwortet — sonst kostete jeder Takt weitere Chats ihre Meldung. */
let letzteAbgebrochen = false;

/**
 * Die fälligen Meldungen — ein Takt des Jobs, **nach** dem Abruf. Liest die
 * Sicht aus der Datenbank; nach draußen geht nur der Aufstellungs-Abruf im
 * engen Fenster um den Anwurf und einmal für die Torschützen nach dem Spiel.
 */
export async function pushHandballBot(now = new Date(), deps: HandballBotDeps = DEFAULT_DEPS): Promise<HandballBotPushResult> {
  const out: HandballBotPushResult = { messages: 0, recipients: 0, fetches: 0 };
  if (!isHandballBotEnabled() && deps === DEFAULT_DEPS) return out;
  // PRF-4-001: Abonnenten und Merker einmal je Lauf statt je Spiel und Chat.
  const abonnenten = listSubscribers();
  if (abonnenten.length === 0) return out;
  const gemerkt = merkerLaden();
  const schonGeschickt = (id: string) => gemerkt.has(id);
  const merke = (id: string) => { gemerkt.add(id); merkeInDb(id); };
  const vergiss = (id: string) => { gemerkt.delete(id); vergissInDb(id); };
  const sicht = handballOverview();
  if (!sicht.configured) return out;
  if (letzteAbgebrochen && deps.erreichbar && !(await deps.erreichbar())) return { ...out, abgebrochen: true };
  letzteAbgebrochen = false;
  protokollAufraeumen(now);
  const runde = new Versandrunde();
  try {
    out.recipients += await nachsenden(runde);
    await faelligeVerschicken(out, sicht, abonnenten, { schonGeschickt, merke, vergiss }, now, { ...deps, runde }, runde);
  } catch (err) {
    if (!(err instanceof VersandAbgebrochen)) throw err;
    letzteAbgebrochen = out.abgebrochen = true;
    serviceLog.warn('[handball-bot] Telegram antwortet nicht — der Rest der Meldungen folgt mit einem der nächsten Takte');
  }
  return out;
}

/**
 * ARC-3-101: Den Halbzeitstand schreibt der Live-Takt ans Spiel. Ist er aus oder scheitert er gerade,
 * holt ihn dieser Abruf — vor Bot und Push der Seite, damit keiner auf den anderen wartet.
 */
export async function halbzeitHolen(now = new Date()): Promise<void> {
  const jetzt = now.getTime();
  const sicht = handballOverview();
  if (!sicht.configured) return;
  for (const team of sicht.teams) for (const m of team.matches) {
    const seit = jetzt - Date.parse(m.starts_at);
    if ((m.status !== 'scheduled' && m.status !== 'live') || seit < HALFTIME_FROM_MS || seit > HALFTIME_UNTIL_MS) continue;
    if (m.halftime_home !== null || (m.live && jetzt - Date.parse(m.live.fetched_at) < LIVE_FRISCH_MS)) continue;
    try {
      const events = await fetchMatchEvents(m.match_id);
      // Nebenbei für den Zeitzonen-Selbsttest: Wo lag der Anwurf, gemessen an der Spieluhr?
      merkeAnwurfSchaetzung(team.team_id, m.match_id, events, now);
      if (events.halftime) setzeHalbzeit(team.team_id, m.match_id, events.halftime.home, events.halftime.away);
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball] Torfolge für den Halbzeitstand nicht abrufbar');
    }
  }
}

interface Merker { schonGeschickt: (id: string) => boolean; merke: (id: string) => void; vergiss: (id: string) => void }

/** Alle Mannschaften durchgehen und verschicken, was fällig ist. Wirft `VersandAbgebrochen`, wenn Telegram nicht antwortet. */
async function faelligeVerschicken(out: HandballBotPushResult, sicht: HandballOverview, abonnenten: ReturnType<typeof listSubscribers>, { schonGeschickt, merke, vergiss }: Merker, now: Date, deps: HandballBotDeps, runde: Versandrunde): Promise<void> {
  const jetzt = now.getTime();

  for (const team of sicht.teams) {
    // --- Verlegungen und Absagen ---
    // Was der Abruf an einem gespeicherten Spiel geändert hat. Älter als ein
    // Tag wird nur gemerkt: Der erste Lauf mit Abonnenten soll nicht die
    // Verlegungen der ganzen Vorrunde nachliefern.
    for (const c of changesFor(team.team_id)) {
      const key = `${team.team_id}:${c.match_id}:change:${c.change_id}`;
      if (schonGeschickt(key)) continue;
      merke(key);
      if (jetzt - Date.parse(c.detected_at) > CHANGE_MAX_AGE_MS) continue;
      const m = team.matches.find(x => x.match_id === c.match_id);
      if (!m) continue;
      const n = await rundsenden(textAenderung(team, m, c), deps, c.kind === 'rescheduled' ? routenTastatur(m) : null, fuerTeam(team.team_id, ALLE), 'aenderung');
      out.messages++; out.recipients += n;
    }

    for (const m of team.matches) {
      const start = Date.parse(m.starts_at);
      const schluessel = (art: string) => `${team.team_id}:${m.match_id}:${art}`;

      // --- Ankündigung — je Chat zu seiner Zeit (`/erinnerung`) ---
      if (m.status === 'scheduled' && start > jetzt) {
        let gegnerSpiele: HandballMatch[] | null | undefined;
        let text: string | null = null;
        let n = 0;
        for (const abo of abonnenten) {
          if (abo.mode !== 'all' || !verfolgt(abo, team.team_id)) continue;
          const ab = ankuendigungFaelligAb(m.starts_at, abo.lead);
          if (ab === null || jetzt < ab) continue;
          // Einmal je Chat und Spiel — auch wenn der Vorlauf später geändert wird.
          const key = schluessel(`upcoming:${abo.chatId}`);
          if (schonGeschickt(key)) continue;
          if (text === null) {
            // Die letzten drei Ergebnisse des Gegners stehen nicht in der eigenen
            // Datenbank — ein Abruf seines Spielplans, einmal je Spiel, nach bestem Bemühen.
            if (gegnerSpiele === undefined) {
              try {
                gegnerSpiele = await fetchTeamMatches(gegnerId(m), m.season_id);
                out.fetches++;
              } catch (err) {
                // Der Tageslauf hat ihn vielleicht schon — dann lieber der von heute Morgen als keiner.
                gegnerSpiele = opponentFormFor(gegnerId(m))?.matches ?? null;
                serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Spielplan des Gegners nicht abrufbar');
              }
            }
            text = textAnkuendigung(team, m, now, gegnerSpiele);
          }
          merke(key);
          runde.start();
          try {
            await deps.send(abo.chatId, text, ankuendigungTastatur(team.team_id, m));
            n++;
            protokolliere(abo.chatId, 'ankuendigung', true);
            runde.gelungen();
          } catch (err) {
            protokolliere(abo.chatId, 'ankuendigung', false, err);
            zustellungGescheitert(abo.chatId, err);
            runde.gescheitert(err);
            // Sicher nicht angekommen: im nächsten Takt noch einmal.
            if (nieAngekommen(err)) vergiss(key);
          }
          runde.pruefen();
        }
        if (n > 0) { out.messages++; out.recipients += n; }
      }

      // --- Spieltagsgruß — am Morgen eines Spieltags, einmal je Chat und Spiel ---
      // Nur, wer Ankündigungen will (nicht „keine") und alles; wer die Ankündigung
      // dieses Spiels schon bekommen hat (Vorabend, drei Stunden), braucht keinen Gruß.
      if (m.status === 'scheduled' && start > jetzt && spieltagsGrussFaellig(m, now)) {
        const text = textSpieltag(team, m, opponentFormFor(gegnerId(m))?.matches ?? null);
        let n = 0;
        for (const abo of abonnenten) {
          if (abo.mode !== 'all' || abo.lead === 'aus' || !verfolgt(abo, team.team_id)) continue;
          const key = schluessel(`morning:${abo.chatId}`);
          if (schonGeschickt(key) || schonGeschickt(schluessel(`upcoming:${abo.chatId}`))) continue;
          // Kommt die Ankündigung ohnehin in den nächsten zwei Stunden, wäre der Gruß ein Doppel.
          const ankuendigungAb = ankuendigungFaelligAb(m.starts_at, abo.lead);
          if (ankuendigungAb !== null && ankuendigungAb - jetzt < GRUSS_ABSTAND_ZUR_ANKUENDIGUNG_MS) continue;
          merke(key);
          runde.start();
          try {
            await deps.send(abo.chatId, text, spielTastatur(team.team_id, m));
            n++;
            protokolliere(abo.chatId, 'ankuendigung', true);
            runde.gelungen();
          } catch (err) {
            protokolliere(abo.chatId, 'ankuendigung', false, err);
            zustellungGescheitert(abo.chatId, err);
            runde.gescheitert(err);
            // Sicher nicht angekommen: im nächsten Takt noch einmal.
            if (nieAngekommen(err)) vergiss(key);
          }
          runde.pruefen();
        }
        if (n > 0) { out.messages++; out.recipients += n; }
      }

      // --- Aufstellung ---
      const imFenster = jetzt - start >= LINEUP_FROM_MS && jetzt - start <= LINEUP_UNTIL_MS;
      if ((m.status === 'scheduled' || m.status === 'live') && imFenster && !schonGeschickt(schluessel('lineup'))) {
        try {
          const lineup = await fetchLineups(m.match_id);
          out.fetches++;
          const seite = eigeneSeite(lineup, team.team_id);
          if (seite && seite.players.length > 0) {
            merke(schluessel('lineup'));
            const n = await rundsenden(textAufstellung(team, m, seite), deps, null, fuerTeam(team.team_id, NUR_ALLES), 'aufstellung');
            out.messages++; out.recipients += n;
          }
        } catch (err) {
          if (err instanceof VersandAbgebrochen) throw err;
          // Nach bestem Bemühen: Ohne Aufstellung kommt der Endstand trotzdem.
          serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Aufstellung nicht abrufbar');
        }
      } else if (jetzt - start > LINEUP_UNTIL_MS && !schonGeschickt(schluessel('lineup'))) {
        // Fenster vorbei, nie gekommen — nicht ewig nachsehen.
        merke(schluessel('lineup'));
      }

      // --- Halbzeit ---
      const imHalbzeitFenster = jetzt - start >= HALFTIME_FROM_MS && jetzt - start <= HALFTIME_UNTIL_MS;
      if ((m.status === 'scheduled' || m.status === 'live') && imHalbzeitFenster && !schonGeschickt(schluessel('halftime'))) {
        // Der Stand steht am Spiel: vom Live-Takt oder aus `halbzeitHolen`.
        if (m.halftime_home !== null && m.halftime_away !== null) {
          merke(schluessel('halftime'));
          const n = await rundsenden(textHalbzeit(team, m, { home: m.halftime_home, away: m.halftime_away }), deps, halbzeitTastatur(), fuerTeam(team.team_id, NUR_ALLES), 'halbzeit');
          out.messages++; out.recipients += n;
        }
      }

      // --- Endstand ---
      const mitStand = m.score_home !== null && m.score_away !== null;
      if (((m.status === 'finished' && mitStand) || m.rated) && !schonGeschickt(schluessel('result'))) {
        merke(schluessel('result'));
        // Gewertet ohne Stand (nur die Tabelle zählt es): ein Satz, keine Karte.
        if (m.rated && !mitStand) {
          if (jetzt - start > RATED_MAX_AGE_MS) continue;
          const n = await rundsenden(textEndstand(team, m, null), deps, endstandTastatur(team.team_id, m), fuerTeam(team.team_id, ALLE), 'endstand');
          out.messages++; out.recipients += n;
          continue;
        }
        // Nur, was frisch ist: Beim ersten Lauf nach dem Einrichten (oder nach
        // einem langen Ausfall) sollen nicht alle Endstände der Saison auf
        // einmal kommen. Der Job fasst bis sechs Stunden nach Anwurf nach —
        // was später erst als beendet auftaucht, ist Vergangenheit.
        if (jetzt - start > (m.rated ? RATED_MAX_AGE_MS : RESULT_MAX_AGE_MS)) continue;
        let seite: HandballLineupSide | null = null;
        // Die Bilanz **vor** diesem Spiel — für „erstes Saisontor" — muss vor dem Ablegen der Aufstellung gelesen werden.
        // Testspieltore zählen nicht zur Saison: Die Zeile käme beim nächsten Pflichtspiel sonst ein zweites Mal.
        const vorher = istTestspiel(m) ? null : playerStats(team.team_id, { excludeMatchId: m.match_id });
        try {
          seite = eigeneSeite(await fetchLineups(m.match_id), team.team_id);
          out.fetches++;
          if (seite) storeLineup(team.team_id, m.match_id, seite);
        } catch { /* Torschützen sind Beiwerk */ }
        const text = textEndstand(team, m, seite, namenAus(team.team_id), { vorher, bewegung: tabellenBewegung(team) });
        const bester = (seite?.players ?? []).filter(p => p.goals > 0).sort((a, b) => b.goals - a.goals || a.number - b.number)[0];
        const extras: EndstandKarteExtras = {
          playerOfMatch: bester ? `${namenAus(team.team_id)(bester.playerId) ?? `Nr. ${bester.number}`} · ${bester.goals} Tor${bester.goals === 1 ? '' : 'e'}` : null,
        };
        let png: Buffer | null = null;
        let gif: Buffer | null = null;
        if (deps.sendPhoto) {
          try {
            png = await svgAlsPng(await endstandBild(team, m, extras));
          } catch (err) {
            serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Endstand als Bild fehlgeschlagen — Textfassung');
          }
          if (png && deps.sendAnimation) {
            try {
              gif = await endstandAnimation(team, m, extras);
            } catch (err) {
              serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Endstand als Animation fehlgeschlagen — Foto');
            }
          }
        }
        // Zum Sieg Konfetti — nur in privaten Chats, siehe `mitEffekt`.
        const effekt = m.won === true ? KONFETTI_EFFECT_ID : null;
        const zustellung = png
          ? await rundsendenBild(png, text, 'endstand.png', deps, endstandTastatur(team.team_id, m), fuerTeam(team.team_id, ALLE), 'endstand', gif, effekt)
          : await anAlle(chatId => mitEffekt(chatId, effekt, x => deps.send(chatId, text, endstandTastatur(team.team_id, m), x)), fuerTeam(team.team_id, ALLE), 'endstand', runde);
        out.messages++; out.recipients += zustellung.count;
        // Ein Sieg bekommt eine Reaktion auf die eigene Nachricht — Beiwerk, das lebendig wirkt.
        if (m.won === true && deps.react) {
          for (const z of zustellung.sent) {
            if (runde.abgebrochen) break;
            runde.start();
            // Scheitert sie, kennt Telegram das Emoji nicht, oder der Chat erlaubt keine Reaktionen.
            try { await deps.react(z.chatId, z.messageId, '🏆'); runde.gelungen(); } catch (err) { runde.gescheitert(err); }
          }
        }
        merke(schluessel('result-sent'));
      }
    }

    // --- Saisonabschluss ---
    // Einmal je Mannschaft und Saison, wenn das letzte Spiel durch ist und
    // höchstens sieben Tage zurückliegt. Später wird nichts gemerkt: Wer den
    // Bot im Sommer einrichtet, bekommt die Karte über /saisonkarte.
    // Dazu eine Tabelle, die alle gespielten Spiele schon zählt: Der Endplatz
    // kommt aus ihr, und eine Tabelle vom Vortag nennte den falschen.
    const ende = saisonVorbei(team, now);
    const saisonKey = `${team.team_id}:${aktuellesSpiel(team.matches)?.season_id ?? 0}:saison`;
    const eigeneZeile = team.standings[0]?.rows.find(r => r.teamId === team.team_id);
    // Nur die Spiele, die diese Tabelle zählt — Test- und Pokalspiele stehen nicht darin.
    const gespieltZahl = team.matches.filter(m => m.phase_id === team.standings[0]?.phase_id && (m.status === 'finished' || m.rated)).length;
    const tabelleAktuell = !!eigeneZeile && eigeneZeile.played >= gespieltZahl;
    if (ende.vorbei && ende.frisch && tabelleAktuell && !schonGeschickt(saisonKey)) {
      merke(saisonKey);
      const text = `🏅 <b>Die Saison ist vorbei.</b>\n${textSaison(team)}`;
      const svg = bildSaison(team);
      let png: Buffer | null = null;
      if (svg && deps.sendPhoto) {
        try { png = await svgAlsPng(svg); } catch (err) {
          serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Saisonkarte fehlgeschlagen — Textfassung');
        }
      }
      const zustellung = png
        ? await rundsendenBild(png, text, 'saison.png', deps, null, fuerTeam(team.team_id, ALLE), 'saison')
        : await anAlle(chatId => deps.send(chatId, text), fuerTeam(team.team_id, ALLE), 'saison', runde);
      out.messages++; out.recipients += zustellung.count;
    }
  }
}
