/**
 * Was die Befehle des Bots verschicken: Tabelle, Kader, Torjäger, Saison, Spiele und
 * Halle — als Bild, Album oder Text, für eine Mannschaft oder für alle, die ein Chat
 * verfolgt.
 *
 * Aus `handballBot.ts` gelöst; welcher Befehl was auslöst, steht dort in
 * `antwortAufBefehl`.
 */
import { escapeHtml, TelegramApiError, type InlineKeyboard } from './telegramClient';
import { svgAlsPng } from './bildCache';
import { rosterFor, playerStats } from './handballStatistik';
import { saisonVorbei } from './handballTeam';
import { type HandballMatchView, type HandballTeamView, type HandballStandingsView } from './handballSicht';
import { serviceLog } from './serviceLogger';
import { DATUM, ZEIT, gegnerVon, halleAlsOrt, knopf, routenTastatur, spielTastatur, spielerTastatur, spielerTreffer, textKader, textSaison, textSpiele, textSpieler, textTabelle } from './handballBotTexts';
import { bildKader, bildSaison, bildSpiel, bildSpieler, bildTabelle, bildTorjaeger, bildVerlauf } from './handballBotImages';
import { CAPTION_MAX_CHARS, HandballBotDeps, zeigeAktivitaet, CHAT_WEG } from './handballBotSenden';

async function tabelleSenden(chatId: string, team: HandballTeamView, s: HandballStandingsView, deps: HandballBotDeps): Promise<void> {
  if (deps.sendPhoto) {
    zeigeAktivitaet(chatId, 'upload_photo', deps);
    try {
      const png = await svgAlsPng(bildTabelle(team, s));
      const caption = tabellenUnterschrift(s);
      await deps.sendPhoto(chatId, png, caption, 'tabelle.png');
      return;
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Tabelle als Bild fehlgeschlagen — Textfassung');
    }
  }
  await deps.send(chatId, textTabelle(team, s));
}

/**
 * Der Kader als Bild — derselbe Weg wie die Tabelle, mit `textKader` als
 * Rückfall. Ohne Kader in der Datenbank gibt es nichts zu zeichnen; dann
 * sagt die Textfassung, dass der nächste Tageslauf ihn bringt.
 */
async function kaderSenden(chatId: string, team: HandballTeamView, deps: HandballBotDeps): Promise<void> {
  const svg = deps.sendPhoto ? bildKader(team) : null;
  if (svg && deps.sendPhoto) {
    zeigeAktivitaet(chatId, 'upload_photo', deps);
    try {
      const png = await svgAlsPng(svg);
      const spieler = rosterFor(team.team_id).filter(r => r.role === 'player').length;
      const caption = `<b>${escapeHtml(team.name)}</b> — Kader (${spieler} Spieler)`;
      await deps.sendPhoto(chatId, png, caption, 'kader.png');
      return;
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Kader als Bild fehlgeschlagen — Textfassung');
    }
  }
  await deps.send(chatId, textKader(team));
}

/**
 * Ein Bild mit dem Text als Unterschrift — passt er nicht in eine (1024
 * Zeichen), folgt er als Nachricht. Scheitert das Bild, kommt der Text allein.
 */
async function bildMitText(chatId: string, svg: () => string, text: string, filename: string, deps: HandballBotDeps, keyboard: InlineKeyboard | null = null): Promise<void> {
  if (deps.sendPhoto) {
    zeigeAktivitaet(chatId, 'upload_photo', deps);
    try {
      const png = await svgAlsPng(svg());
      const passt = text.length <= CAPTION_MAX_CHARS;
      await deps.sendPhoto(chatId, png, passt ? text : text.split('\n')[0], filename, keyboard);
      if (!passt) await deps.send(chatId, text);
      return;
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err), filename }, '[handball-bot] Bild fehlgeschlagen — Textfassung');
    }
  }
  await deps.send(chatId, text, keyboard);
}

/**
 * `/saison`: die Bilanz als Text, und sobald der Verlauf zwei Spieltage hat,
 * als Unterschrift unter dem Tabellenplatz-Verlauf (`renderPositionChartSvg`).
 * Die Achse reicht bis zum letzten angesetzten Spieltag der Staffel.
 */
async function saisonSenden(chatId: string, team: HandballTeamView, deps: HandballBotDeps): Promise<void> {
  const text = textSaison(team);
  const svg = bildVerlauf(team);
  const tastatur = saisonTastatur(team);
  if (!svg) { await deps.send(chatId, text, tastatur); return; }
  await bildMitText(chatId, () => svg, text, 'verlauf.png', deps, tastatur);
}

/**
 * Unter `/saison`: der Knopf zur Karte — nur, wenn es etwas zu zeichnen gibt.
 * Mitten in der Saison heißt er „Zwischenbilanz", danach „Saisonkarte".
 */
export function saisonTastatur(team: HandballTeamView, now = new Date()): InlineKeyboard | null {
  if (!team.matches.some(m => (m.status === 'finished' || m.rated) && m.score_home !== null)) return null;
  const titel = saisonVorbei(team, now).vorbei ? '🏅 Saisonkarte' : '📊 Zwischenbilanz';
  return { inline_keyboard: [[knopf(titel, 'saisonkarte')]] };
}

/** `/saisonkarte`: die Karte mit der Bilanz als Unterschrift; ohne Spiel die Textfassung. */
async function saisonkarteSenden(chatId: string, team: HandballTeamView, deps: HandballBotDeps): Promise<void> {
  const text = textSaison(team);
  const svg = bildSaison(team);
  if (!svg) { await deps.send(chatId, text); return; }
  await bildMitText(chatId, () => svg, text, 'saison.png', deps);
}

/** `/torjaeger`: die Torschützen als Balken, die Liste als Unterschrift; ohne Tor die Textfassung. */
async function torjaegerSenden(chatId: string, team: HandballTeamView, deps: HandballBotDeps): Promise<void> {
  const stats = playerStats(team.team_id);
  const text = textSpieler(team, stats, '');
  const tastatur = spielerTastatur(stats);
  const svg = bildTorjaeger(team, stats);
  if (!svg) { await deps.send(chatId, text, tastatur); return; }
  await bildMitText(chatId, () => svg, text, 'torjaeger.png', deps, tastatur);
}

/**
 * `/spieler Name`: trifft der Name genau einen Spieler mit mindestens zwei
 * Spielen, kommt seine Bilanz als Unterschrift unter den Toren je Spiel
 * (`renderPlayerChartSvg`); sonst, und ohne Namen, der Text.
 */
export async function spielerSenden(chatId: string, team: HandballTeamView, suche: string, deps: HandballBotDeps, now = new Date()): Promise<void> {
  const stats = playerStats(team.team_id);
  const text = textSpieler(team, stats, suche);
  const treffer = spielerTreffer(stats, suche);
  const svg = treffer.length === 1 ? bildSpieler(team, treffer[0], now) : null;
  if (!svg) { await deps.send(chatId, text); return; }
  await bildMitText(chatId, () => svg, text, 'spieler.png', deps);
}

/** Das früheste nächste Spiel über alle Mannschaften — die Reihenfolge der Mannschaften zählt nicht. */
function naechstesSpiel(teams: HandballTeamView[]): { team: HandballTeamView; m: HandballMatchView } | null {
  return teams.flatMap(team => (team.next_match ? [{ team, m: team.next_match }] : []))
    .sort((a, b) => Date.parse(a.m.starts_at) - Date.parse(b.m.starts_at))[0] ?? null;
}

/**
 * `/halle` und der Knopf „📍 Halle": die Halle als Ort. Mit Spiel-ID die
 * dieses Spiels, sonst die des nächsten. Ohne Koordinaten (oder ohne
 * Ort-Weg) die Anschrift als Text mit dem Routen-Knopf.
 */
export async function halleSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps, matchId = ''): Promise<void> {
  const alle = teams.flatMap(t => t.matches);
  const m = (matchId ? alle.find(x => x.match_id === matchId) : undefined)
    ?? naechstesSpiel(teams)?.m ?? null;
  if (!m) { await deps.send(chatId, 'Es ist gerade kein Spiel angesetzt.'); return; }
  const ort = halleAlsOrt(m);
  if (ort && deps.sendVenue) {
    zeigeAktivitaet(chatId, 'find_location', deps);
    try {
      await deps.sendVenue(chatId, ort);
      return;
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Halle als Ort nicht zustellbar — Textfassung');
    }
  }
  const halle = [m.venue_name, m.venue_address].filter(Boolean).join(', ');
  await deps.send(chatId, halle
    ? `📍 ${escapeHtml(halle)}\n${m.is_home ? 'Heimspiel gegen' : 'Auswärts bei'} ${escapeHtml(gegnerVon(m))}, ${DATUM.format(new Date(m.starts_at))} ${ZEIT.format(new Date(m.starts_at))} Uhr`
    : 'Zu diesem Spiel nennt handball.net keine Halle.', routenTastatur(m));
}

export function halbzeitTastatur(): InlineKeyboard {
  return { inline_keyboard: [[knopf('⏱ Zwischenstand', 'live')]] };
}

/**
 * Ein Bild eines Albums, noch ungerendert: das SVG, die Unterschrift und,
 * falls das Einzelbild Knöpfe trug, diese samt kurzem Text — ein Album kann
 * keine Knöpfe tragen, sie kommen dann als Folgenachricht.
 */
interface AlbumTeil {
  svg: string;
  caption: string;
  filename: string;
  knoepfe?: { text: string; keyboard: InlineKeyboard } | null;
}

/**
 * Mehrere Bilder an **einen** Chat als Album statt als einzelne Nachrichten
 * (seit 27.09.2026): zwei Tabellen, zwei Mannschaften, Verlauf und
 * Saisonkarte. Gibt `false` zurück, wenn es kein Album wird — unter zwei
 * Bildern, ohne Album-Weg, oder wenn das Rendern scheitert —, dann schickt
 * der Aufrufer wie bisher einzeln. Gerendert wird erst, wenn feststeht,
 * dass es ein Album wird: Der häufige Fall ist ein Bild, und das soll nicht
 * zweimal entstehen.
 *
 * Die Unterschriften stehen gesammelt am ersten Foto; passen sie nicht in
 * eine, steht dort die erste Zeile und der Text folgt. Lehnt Telegram das
 * Album ab (400, Format), gehen die schon gerenderten Bilder einzeln — ein
 * 403 bleibt ein 403.
 */
async function alsAlbum(chatId: string, teile: AlbumTeil[], deps: HandballBotDeps): Promise<boolean> {
  if (teile.length < 2 || !deps.sendMediaGroup || !deps.sendPhoto) return false;
  zeigeAktivitaet(chatId, 'upload_photo', deps);
  let pngs: Buffer[];
  try {
    pngs = await Promise.all(teile.map(t => svgAlsPng(t.svg)));
  } catch (err) {
    serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Album nicht gerendert — einzeln');
    return false;
  }
  const sendPhoto = deps.sendPhoto;
  const unterschriften = teile.map(t => t.caption).filter(Boolean);
  const gesamt = unterschriften.join('\n\n');
  const passt = gesamt.length <= CAPTION_MAX_CHARS;
  const einzeln = async () => {
    for (const [i, t] of teile.entries()) {
      const kurz = t.caption.length <= CAPTION_MAX_CHARS;
      await sendPhoto(chatId, pngs[i], kurz ? t.caption : t.caption.split('\n')[0], t.filename, t.knoepfe?.keyboard ?? null);
      if (!kurz) await deps.send(chatId, t.caption);
    }
  };
  // Je zehn ein Album (Telegrams Grenze); ein einzelner Rest geht als Foto.
  for (let start = 0; start < teile.length; start += 10) {
    const stueck = teile.slice(start, start + 10);
    const erstes = start === 0;
    try {
      if (stueck.length === 1) {
        await sendPhoto(chatId, pngs[start], stueck[0].caption.split('\n')[0], stueck[0].filename);
      } else {
        await deps.sendMediaGroup(chatId, stueck.map((t, i) => ({
          png: pngs[start + i], filename: t.filename,
          caption: erstes && i === 0 ? (passt ? gesamt : (unterschriften[0] ?? '').split('\n')[0]) || undefined : undefined,
        })));
      }
    } catch (err) {
      if (err instanceof TelegramApiError && (err.status === 403 || (err.status === 400 && CHAT_WEG.test(err.message)))) throw err;
      if (!erstes) throw err;
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Album abgelehnt — Einzelbilder');
      await einzeln();
      return true;
    }
  }
  if (!passt && gesamt) await deps.send(chatId, gesamt);
  for (const t of teile) if (t.knoepfe) await deps.send(chatId, t.knoepfe.text, t.knoepfe.keyboard);
  return true;
}

function tabellenUnterschrift(s: HandballStandingsView): string {
  const spieltag = s.rows[0]?.round;
  return `<b>${escapeHtml(s.competition_name)}</b>${spieltag ? ` — nach dem ${spieltag}. Spieltag` : ''}`;
}

/** `/tabelle`: je Staffel ein Bild — ab zwei als Album. */
export async function tabellenSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps): Promise<void> {
  const paare = teams.flatMap(team => team.standings.map(s => ({ team, s })));
  if (paare.length === 0) { await deps.send(chatId, 'Noch keine Tabelle geholt — der nächste Lauf bringt sie.'); return; }
  const teile = paare.map(({ team, s }) => ({ svg: bildTabelle(team, s), caption: tabellenUnterschrift(s), filename: 'tabelle.png' }));
  if (await alsAlbum(chatId, teile, deps)) return;
  for (const { team, s } of paare) await tabelleSenden(chatId, team, s, deps);
}

/** `/kader`: je Mannschaft ein Bild — ab zwei als Album; ohne Kader der Text. */
export async function kaderAlleSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps): Promise<void> {
  const teile = teams.flatMap(team => {
    const svg = bildKader(team);
    const spieler = rosterFor(team.team_id).filter(r => r.role === 'player').length;
    return svg ? [{ svg, caption: `<b>${escapeHtml(team.name)}</b> — Kader (${spieler} Spieler)`, filename: 'kader.png' }] : [];
  });
  if (teile.length === teams.length && await alsAlbum(chatId, teile, deps)) return;
  for (const team of teams) await kaderSenden(chatId, team, deps);
}

/** `/torjaeger` (und `/spieler` ohne Namen): ab zwei Mannschaften mit Toren ein Album, die Spieler-Knöpfe folgen. */
export async function torjaegerAlleSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps): Promise<void> {
  const teile = teams.flatMap(team => {
    const stats = playerStats(team.team_id);
    const svg = bildTorjaeger(team, stats);
    const tastatur = spielerTastatur(stats);
    return svg ? [{
      svg, caption: textSpieler(team, stats, ''), filename: 'torjaeger.png',
      knoepfe: tastatur ? { text: `🥇 <b>${escapeHtml(team.name)}</b> — Spieler antippen für die Bilanz:`, keyboard: tastatur } : null,
    }] : [];
  });
  if (teile.length === teams.length && await alsAlbum(chatId, teile, deps)) return;
  for (const team of teams) await torjaegerSenden(chatId, team, deps);
}

/**
 * `/saison`: je Mannschaft der Verlauf mit der Bilanz als Unterschrift und
 * dem Knopf zur Karte. **Kein Album und keine Karte von selbst** (seit dem
 * 27.09.2026 abends): Die erste Fassung legte Verlauf und Saisonkarte immer
 * zusammen in ein Album — mitten in der Saison stand dann eine Abschlusskarte
 * mit „Meister" da, und weil beide Bilder verschiedene Seitenverhältnisse
 * haben, schnitt Telegram die Karte im Album links und rechts ab. Nach dem
 * letzten Spieltag kommt die fertige Saisonkarte als eigenes Foto dazu.
 */
export async function saisonAlleSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps, now = new Date()): Promise<void> {
  for (const team of teams) {
    await saisonSenden(chatId, team, deps);
    if (saisonVorbei(team, now).vorbei) await saisonkarteSenden(chatId, team, deps);
  }
}

/** `/saisonkarte`: ab zwei Mannschaften ein Album. */
export async function saisonkartenSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps): Promise<void> {
  const teile = teams.flatMap(team => {
    const svg = bildSaison(team);
    return svg ? [{ svg, caption: textSaison(team), filename: 'saison.png' }] : [];
  });
  if (teile.length === teams.length && await alsAlbum(chatId, teile, deps)) return;
  for (const team of teams) await saisonkarteSenden(chatId, team, deps);
}

/** Das nächste Spiel als Karte, die Liste der nächsten fünf als Unterschrift; ohne Bild-Weg der Text. */
export async function spieleSenden(chatId: string, teams: HandballTeamView[], deps: HandballBotDeps, now = new Date()): Promise<void> {
  const text = textSpiele(teams, now);
  const naechstes = naechstesSpiel(teams);
  if (deps.sendPhoto && naechstes && !naechstes.m.is_live) {
    const { team, m } = naechstes;
    zeigeAktivitaet(chatId, 'upload_photo', deps);
    try {
      const png = await svgAlsPng(await bildSpiel(m));
      const passt = text.length <= CAPTION_MAX_CHARS;
      await deps.sendPhoto(chatId, png, passt ? text : text.split('\n\n')[0], 'spiel.png', spielTastatur(team.team_id, m));
      if (!passt) await deps.send(chatId, text);
      return;
    } catch (err) {
      serviceLog.warn({ err: err instanceof Error ? err.message : String(err) }, '[handball-bot] Spiel-Karte fehlgeschlagen — Textfassung');
    }
  }
  await deps.send(chatId, text);
}
