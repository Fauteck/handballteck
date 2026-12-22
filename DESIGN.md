# DESIGN.md — Handballteck

Das Erscheinungsbild der öffentlichen Microsite (Mannschaftsseiten, Startseite „Wölfe live“,
Spielseiten, Tafel) und, knapp, der Einstellungsseite `/settings`. Hier steht, **welche Rolle**
ein Token hat und **welcher Baustein** wofür da ist. Die **Werte** stehen nur im Code:

| Was | Wo |
|---|---|
| Tokens (Farben, Abstände, Schriftstufen, Radien), helles Schema | `src/lib/handballSiteAssets.ts` → `siteCss()` (Wurzelblock `:root{…}`) |
| Dunkles Schema und Kontrast-Tokens | `src/lib/handballSiteAssets.ts` → `DUNKEL`, `KONTRAST`, `vereinsTokens()` |
| Vereinsfarben (Standard: Wölfe) | `src/lib/handballTableImage.ts` → `DEFAULT_PALETTE`, `vervollstaendigePalette()`; überschreibbar mit `PRIMARY_COLOR` / `SECONDARY_COLOR` / `ACCENT_COLOR` |
| Regeln der Bausteine | `src/client/site.css` |
| Markup der Bausteine | `src/lib/handballSite.ts`, `handballSiteBasis.ts`, `handballSiteLive.ts`, `handballSitePages.ts` |
| Einstellungsseite (eigenes, kleines System) | `src/client/settings.css` |
| Guards | `src/__tests__/siteKontrast.test.ts` (Kontrast, Tippflächen, Tokens, eine Mobil-Schwelle) |

Es gibt keine eigene `<app>-design.css`: Die Tokens entstehen zur Laufzeit in TypeScript, weil
die Vereinsfarben aus der Konfiguration kommen. Ansehen lassen sie sich mit der Vorschau
(→ *Agent Prompt Guide* → *Sichtprüfung*).

> **Kurz:** Sportseite fürs Telefon: kräftiger Kopf im Verlauf der Vereinsfarben, helle Karten darunter, das Spiel in einer dunklen Karte, Barlow Condensed in Versalien, hell und dunkel.

## Overview

Eine Sportseite für den Hallenrand und das Telefon in der Hand: Die Frage „Wie stehen wir, wann
ist das nächste Spiel, wie steht es gerade?“ ist beantwortet, bevor jemand scrollt. Oben ein
kräftiger Kopf im Verlauf der Vereinsfarben (`.hero`) mit Kacheln für Platz, Form und nächstes
Spiel, darunter helle Karten mit Tabelle, Spielplan und Statistik. Das Spiel selbst — nächstes,
laufendes, Fazit — steht in einer dunklen Karte (`.card.dark`) im selben Verlauf wie der Kopf.

Die Schrift ist sportlich: **Barlow Condensed** in Versalien für Überschriften, Zahlen und
Etiketten, **Barlow** für Fließtext. Es gibt ein helles und ein dunkles Schema; der Knopf im Kopf
wechselt zwischen automatisch, hell und dunkel. Die Seite kommt ohne Framework und ohne Bundler
aus: Server-gerendertes HTML aus Template-Strings, ein Stylesheet, ein Skript (`site-app.js`),
alles als eigene Routen (CSP ohne Inline-Skript und ohne Inline-Stil).

## Colors

Die Farben kommen in drei Schichten.

### Vereinsfarben (aus der Palette)

| Token | Rolle |
|---|---|
| `--p` (primary) | Grundton des Kopfes und der dunklen Karte, aktive Chips (`.sprung a[aria-current]`, `.filter`/`.sortieren` gedrückt), Rand von „heute“ im Kalender |
| `--s` (secondary) | Endpunkt des Verlaufs im Kopf und in `.card.dark` |
| `--a` (accent) | Akzent als Fläche und Linie: `.badge`, `.btn.primary`, Fokusring, Rand der Bereichskästen, Markierung der eigenen Tabellenzeile. Als **Schrift** auf dem Verlauf nimmt man `--ag` (`.kicker`, `.stat b.a`, Überschriften in `.card.dark`), als Schrift **auf** dem Akzent `--on-a` |
| `--ad` (accentDark) | Akzent, der auf Weiß lesbar sein muss — Grundlage für `--lk` |
| `--g` (Grund) | Sehr dunkle Fassung von `--p`: Anfang des Verlaufs, Grund von `dialog.popup`, `.mini`, `.toast`, Liste der Bereichskästen |

`--g` rechnet `siteCss()` selbst (Wölfe: fester Wert, sonst `--p`); die Bilder nehmen dafür
`grundton()` aus `handballTableImage.ts`. `vereinsTokens()` prüft den Verlauf `--g`/`--p`/`--s`:
Hält Weiß dort (auch auf Glas) 4,5:1, bleibt `--on-dark` Weiß; bei hellen Vereinsfarben wird es
dunkel (`#10262c`), und Glas, Ringe und `--on-dark-2` folgen. Hält keins von beiden (mittlere
Farben wie Signalrot/Orange), werden `--g`, `--p` und `--s` abgedunkelt, bis Weiß hält.

### Flächen, Text, Ergebnis

| Token | Rolle |
|---|---|
| `--bg` | Seitengrund, Grund der Sprungleiste, neutrale Ergebnis-Chips |
| `--card` | Karten, Knöpfe, Chips; Basis aller `color-mix()`-Tönungen |
| `--text`, `--muted` | Text und Nebentext |
| `--line` | Ränder und Trennlinien |
| `--win`, `--loss`, `--draw` | Sieg, Niederlage, Unentschieden als **Fläche** (Formpunkte, getönte Chips, Live-Badge) |
| `--on-dark`, `--on-dark-2` | Text auf Kopf, dunkler Karte, Dialog; je nach Vereinsfarben Weiß oder dunkel. `--on-dark-2` ist deckend (gedämpfte Schrift, nie `opacity`) |
| `--ag`, `--on-a` | Akzent als Schrift auf dem Verlauf; Schrift auf Akzent-Flächen |
| `--a-ton` | Akzent für die Tönung der eigenen Tabellenzeile und des nächsten Spiels, so weit zur Karte gezogen, dass Text darauf lesbar bleibt |
| `--weiss` | Weiß auf festen Farben (Kanalknöpfe, Bänder, Live-Badge), unabhängig von `--on-dark` |
| `--fokus`, `--fokus-g` | Fokusring (`:focus-visible`): `--a`, gezogen auf 3:1 gegen Karte und Seitengrund je Schema; auf dem Verlauf (`.hero`, `.card.dark`, `dialog.popup`, `.mini`, Bereichsliste) setzt das Stylesheet `--fokus` auf `--fokus-g` |
| `--glass-1`, `--glass-2`, `--glass-line` | Halbtransparente Flächen und Ränder auf dunklem Grund (Kacheln, Kästen, Geisterknöpfe) |
| `--skeleton` | Platzhalter der Spielbilder, solange sie laden |

### Kontrast-Tokens

`--lk` (Links), `--hd` (Überschriften auf hellem Grund), `--btn` (Text des einfachen Knopfs `.btn`),
`--wint` / `--losst` (Sieg und Niederlage als **Text**). Sie sind je Schema so gewählt, dass Text 4,5:1 erreicht — die Rohfarben `--ad`,
`--win`, `--loss` und `--p` tun das nicht überall. `--lk`, `--hd` und `--btn` rechnet
`vereinsTokens()` aus den Vereinsfarben (nötigenfalls zu Schwarz bzw. im Dunklen zu Weiß gezogen),
`--wint`/`--losst` stehen fest in `KONTRAST`. `siteKontrast.test.ts` rechnet das mit den Werten
nach, die `siteCss()` ausgibt: Wölfe, Rot/Gold, Weinrot/Gelb, eine helle (Gold/Rot) und eine
mittlere Palette (Signalrot/Orange).

### Dunkles Schema

Ein Block (`DUNKEL`), zweimal ausgegeben: unter `prefers-color-scheme: dark` für „automatisch“
(außer `data-theme=light`) und unter `:root[data-theme=dark]` für die Wahl von Hand. Er tauscht
Flächen-, Text- und Kontrast-Tokens und mischt einige Tönungen kräftiger. Die Vereinsfarben
bleiben. Für Knöpfe steht dort **keine** Regel: Ein Selektor wie `:root[data-theme=dark] .btn` ist
spezifischer als `.btn.primary` und `.btn.ghost` und nähme ihnen die Optik. Was ein Baustein im
Dunklen anders braucht, läuft über einen Token (Knopftext: `--btn`); `siteKontrast.test.ts` prüft das. Gesetzt wird `data-theme` vor dem ersten Zeichnen von `site-theme.js` (gespeicherte Wahl
in `localStorage`, Vorgabe der Vereinsseite per `?farbe=dunkel|hell`), danach vom Knopf
`[data-theme-toggle]` in `site-app.js`.

### Feste Farben

Was nicht aus den Vereinsfarben kommt, steht in `FEST` (`handballSiteAssets.ts`) und als Token im
Wurzelblock: `--tg`/`--rss` (Kanalknöpfe, weißes Icon ≥ 3:1, gegenüber den Markenfarben
abgedunkelt), `--tf1`–`--tf4` (Linien und Legende im Torverlauf, ≥ 3:1 auf heller und dunkler
Karte; `.tf0` ist `--lk`), `--karte-gelb`/`--karte-rot` (Strafkarten im Ticker),
`--band-offline`/`--band-vorschau` (weiße Schrift ≥ 4,5:1). Einziger Hex-Wert in `site.css` ist
der Glanz der Lade-Animation. Sie sind Einzelfälle, keine Rollen.

## Typography

- **Barlow** (400, 500, 600) für Fließtext, `body` 16 px / 1.45.
- **Barlow Condensed** (600, 700) für `h1`–`h3`, Kacheln, Etiketten, Ergebnisse, Chips der
  Sprungleiste — meist in Versalien mit höchstens `.04em` Sperrung.
- Beide selbst gehostet: WOFF2 aus `assets/webfonts` für den Browser (Route `/<Team-ID>/fonts/…`),
  TTF aus `assets/fonts` für die Bilder (sharp). Kein CDN.
- Acht Stufen `--fs-xs` … `--fs-3xl`; der Kopf-Titel nimmt `clamp()`, der Monitor-Modus skaliert
  die Wurzelschrift (`html.monitor`).
- Ziffern in Tabellen mit `font-variant-numeric: tabular-nums` (auf `table`).

## Layout

- Inhalt in `.wrap` (höchstens 1180 px, 16 px Rand). Unterseiten: `main.wrap.schmal` (820 px)
  oder `main.wrap.breit`.
- Mannschaftsseite: `main.wrap` ist ein Raster; am Telefon eine Spalte, deren Reihenfolge die
  Klassen `.s-next` … `.s-stats` (`order`) festlegen. Ab 960 px zwei Spalten: `.col.main`
  (Spiel, Tabelle, Team, Statistik) und `.col.side` mit 400 px (Spielplan).
- Abstände aus `--space-05` … `--space-8` (2–48 px); `gap` nimmt ausschließlich diese Tokens.
- Unter dem Kopf klebt die Sprungleiste `.sprung` (ab zwei Abschnitten); beim Scrollen fährt die
  Minileiste `.mini` von oben ein. `section[id]` hält dafür `scroll-margin-top` frei.

## Elevation & Depth

Flach. Karten tragen einen kaum sichtbaren Schatten (`0 1px 2px`), Tiefe entsteht durch den
dunklen Kopf und die dunkle Karte, nicht durch Schatten. Kräftigere Schatten nur für das, was
schwebt: die aufgeklappte Liste eines Bereichskastens, `.toast`, `.mini`. Kein Hover-Lift.

Ebenen (`z-index`), wie sie in `site.css` stehen: 1–2 kleine Überlagerungen im Kopf und in
Listen, 10 `.skip`, 20 `.toast`, 25 `.sprung`, 30 `.mini`, 40 offener `.kasten`. Es gibt dafür
keine Tokens.

## Shapes

Radien nur aus `--r-sm` (8 px: Ergebnis-Chips, Kalendertage), `--r-md` (12 px: Knöpfe, Kacheln,
Bilder), `--r-lg` (16 px: Karten, Kästen, Dialoge, Toast) und `--r-pill` (Chips, Filter, Badges)
sowie `50%` für Logos und Punkte. Der Guard in `siteKontrast.test.ts` lässt keinen anderen Wert zu.

**Bewusste Abweichung vom geteilten Standard:** Die übrigen Fauteck-Apps zeichnen Knöpfe mit 8 px
(Android 8 dp). Handballteck bleibt bei **12 px** (`--r-md`) — die Microsite hat ein eigenes,
sportliches Erscheinungsbild (Barlow, Karten 16 px, Knöpfe 12 px), das zum Verein passt und nicht
zur App-Familie. Nicht auf 8 px „angleichen“.
Der Kopf trägt als Ornament feine Diagonalstreifen und einen großen Kreisring rechts oben
(`.hero::before`, `.hero::after`).

## Motion

- Kurz: Pfeile von `details` drehen in 0,15 s, `.mini` fährt in 0,2 s ein, Sprungmarken scrollen
  weich (`scroll-behavior: smooth`).
- Endlos nur, wo wirklich etwas läuft oder lädt: `.badge.live` pulsiert, Spielbilder zeigen beim
  Laden einen Glanz (`skel`).
- `prefers-reduced-motion: reduce` schaltet alle Animationen und Übergänge ab.
- `.toast` verschwindet nach einigen Sekunden von selbst (`site-app.js`).

## Components

| Baustein | Klassen | Erzeugt von |
|---|---|---|
| Kopf der Mannschafts- und Spielseite | `header.hero`, `.kicker`, `.teaminfo`, `.stats`/`.stat`, `.form`, `.theme`, `.initialen` | `heroHtml()` (`handballSite.ts`) |
| Kopf der Start- und Tafelseite (im Hallenmonitor ohne Farbschalter und Bereichskästen) | `header.hero.start` | `renderStartHtml()`, `renderTafelHtml()` (`handballSitePages.ts`) |
| Bereichskästen (Navigation) | `nav.kaesten(.flach)`, `.kasten`, `.kasten.alle`, `.kasten.leer`, `.liste` | `gruppenKaesten()` |
| Minileiste beim Scrollen | `.mini` | `heroHtml()`, gesteuert von `site-app.js` |
| Sprungleiste | `nav.sprung` | `sprungleisteHtml()` (`handballSiteBasis.ts`) |
| Karte / dunkle Spielkarte | `section.card`, `section.card.dark` (`.next`, `.live`, `.fazit`) | die `*Html()`-Funktionen je Abschnitt |
| Kader und Torschützen als Text unter dem Bild | `ul.kaderliste`, `ol.schuetzen` (`.nr`) | `kaderListeHtml()`, `torschuetzenListeHtml()` |
| Einklappen | `[data-klappe]`, `.vorschau`, `.klappe` | `klappe()` + `site-app.js` |
| Knöpfe | `.btn`, `.btn.primary`, `.btn.ghost` (auf dunklem Grund), `.btn.teilen` | `teilenHtml()`, direkt im Markup |
| Badge | `.badge`, `.badge.live` | im Markup |
| Tabelle | `table`, `tr.own`, `td.pos`, `td.pkt`, `.t i.up/.down`, `.legend`, `dl.kenn`, `.rollbar` | `tabelleHtml()` |
| Steckbrief / Dialoge | `dialog.popup` (`.steckbrief`), `.thema`, `.opts`, `.teilziele` | `tabelleHtml()`, `verpassenHtml()` |
| Spielplan und Kalender | `ul.plan` (`.d`, `.g`, `.e.w/.l/.o`, `li.next`), `.filter`, `.kal` | `spielplanHtml()`, `kalenderHtml()` |
| Spielseite vor und nach dem Spiel | `#spiel` mit `.spielstand` (`.tore-gross` oder `.gegen`), `.info`, `.ort` (Symbol und Halle in einer Zeile) | `renderSpielHtml()` |
| Live und Fazit | `.livestand`, `.tore-gross`, `.livetore`, `.reiter` (Reiter nur mit CSS), `.livehinweis` (mit rotem Punkt, erst ab 24 Stunden vor Anwurf) | `liveSpielHtml()`, `fazitHtml()` (`handballSiteLive.ts`) |
| Wege, nichts zu verpassen | `.verpassen`, `.vicon` | `verpassenHtml()` |
| Listen der Start- und Tafelseite | `table.heim`, `table.stand`, `table.tafel`, `.mannschaften` | `handballSitePages.ts` |
| Hinweise | `.toast`, `.offline`, `.vorschau-band`, `.skip` | `site-app.js`, Seitenrahmen |
| Veralteter Stand (über 36 Stunden) am Anfang des ersten Abschnitts | `.stand-hinweis` | `standHinweisHtml()` (`handballSiteBasis.ts`) |
| Kleine Abstände statt `style="…"` | `.mt-3`, `.mt-14`, `.abs-*`, `.zwischen`, `.h2-zusatz` | im Markup |
| Icons | `svg.ico` | `ico()` / `ICON` (`handballSiteBasis.ts`) |

Die Einstellungsseite hat eigene, schlichte Regeln (`settings.css`): Systemschrift, eigene Tokens
(`--accent` u. a.), Dunkelmodus nur über `prefers-color-scheme`, Schalter `.schalter` (48 × 28 px, auch in `.zeile`),
Ankreuzliste `.wahl`, feste Aktionsleiste `.leiste`; auch hier kein `style="…"`. Die Fehlerseite (`fehlerSeite.ts`) steht ganz für sich und nimmt nur
Systemfarben (`Canvas`/`CanvasText`).

## Responsive Behavior

Eine Mobil-Schwelle, eine Spalten-Schwelle — beide am Fenster gemessen.

| Breite | Verhalten |
|---|---|
| ≤ 640 px | Telefon: Kopf ordnet Logo, Verein und Wege neu, Logo 72 px; `table.heim` wird zur Liste mit Etiketten aus `data-label`, die Tafel (`table.tafel`, außer im Hallenmonitor) zur kompakten Zeile ohne Etiketten; `.hide-sm` verschwindet; Spielplan-Datum schmaler; Kalender und Spielstand kleiner |
| ≥ 900 px | Startseite: laufende Spiele (`#live .plan.mehrere`) in zwei Spalten |
| ≥ 960 px | Zwei Spalten (`.col.main` + 400 px `.col.side`), Kopf dreispaltig mit Kacheln daneben, Logo 120 px, Karten mit mehr Innenabstand |

- **Tippflächen mindestens 44 px** (`.btn`, Chips, Filter, Icons im Kopf, Listeneinträge); der
  Guard prüft die wichtigsten Selektoren.
- **Nur eine `max-width`-Schwelle (640 px)** — der Guard schlägt bei einer zweiten an.
- Modi über die Adresse: `?kompakt=1` (eingebettet in die Vereinsseite: ohne Logo, Vereinsnamen
  und Minileiste), `?monitor=1` (Tafel als Hallenmonitor, große Schrift, volle Breite),
  `html.eingebettet` (setzt `site-app.js`, sobald die Vereinsseite den sichtbaren Teil des
  Rahmens meldet: Sprungleiste, Toast und Dialog richten sich danach).
- Fest positionierte Teile rechnen mit `env(safe-area-inset-*)` (`.mini`, `.toast`).
- Breite Tabellen scrollen in `.rollbar` / `.tabelle-rahmen` waagerecht.

## Do's and Don'ts

### Colors

- **Do** nimm Farben nur als Token; Text auf hellem Grund in Vereinsfarbe über `--lk`/`--hd`,
  Sieg und Niederlage als Text über `--wint`/`--losst`, als Fläche über `--win`/`--loss`.
- **Do** töne Flächen mit `color-mix(in srgb, <Token> N%, var(--card))`; muss die Tönung im
  Dunklen kräftiger sein, kommt die Regel in `DUNKEL` (`handballSiteAssets.ts`).
- **Don't** schreib Farben für ein Schema doppelt — `DUNKEL` wird zweimal ausgegeben, nicht
  zweimal gepflegt.
- **Don't** lass Farbe allein etwas tragen: Tendenz mit ▲/▼, Heim/Auswärts als Wort oder Buchstabe.
- **Don't** schreib Text in `--win`/`--loss`: `--win` erreicht auf Weiß nur 3,5:1. Text nimmt
  `--wint`/`--losst`; Weiß auf Fläche nur auf `--loss` (Live-Badge, 4,9:1).
- **Do** setz Punkte und kleine Marken auf dem dunklen Verlauf (Formpunkte, Live- und
  Unterzahl-Punkt, Strafkarten) in einen Ring aus `--on-dark`: `--win`, `--loss` und `--draw`
  erreichen auf `--p`/`--s` keine 3:1, der Ring tut es mit jeder Vereinsfarbe.
- **Don't** dämpfe Schrift mit `opacity` (auch nicht im Puls): Halbtransparente Schrift verliert
  auf hellen Stellen des Verlaufs den Kontrast. Gedämpft wird über `--on-dark-2`.
- **Don't** nimm `--a` oder `--g` als Schriftfarbe — `--ag` auf dem Verlauf, `--on-a` auf dem Akzent.
- **Don't** nimm `--a` oder `--p` für einen Fokusring — `--fokus` (Zeilen innen: `--hd`). Die Rechnerei
  (`kontrast`, `bisLesbar`, `schriftFuerVerlauf`) liegt in `src/lib/farbkontrast.ts`; die Bilder
  (`themeFor()` in `handballTableImage.ts`) nutzen sie genauso, `bildKontrast.test.ts` prüft sie.

### Typography

- **Do** Überschriften, Zahlen und Etiketten in Barlow Condensed, Fließtext in Barlow.
- **Don't** Schriftgrößen außerhalb von `--fs-*` (außer `clamp()` im Kopf), keine Sperrung über
  `.04em`, keine fremde Schriftquelle.

### Layout

- **Do** Abschnitte als `section.card` mit `id` (Sprungleiste) und `.s-*`-Klasse (Reihenfolge am
  Telefon).
- **Don't** `style="…"` im Markup — die CSP lässt keinen Inline-Stil zu; nimm eine der kleinen
  Abstandsklassen oder lege eine Regel in `site.css` an.

### Motion

- **Do** jede neue Animation unter `prefers-reduced-motion` stoppen lassen (die Sammelregel
  am Ende von `site.css` erledigt das).
- **Don't** pulsieren lassen, was nicht live ist.

### Components

- **Do** fremde Texte (Namen von handball.net) immer durch `h()` schicken.
- **Do** eine neue Datei unter `src/client` in `NAMEN` von `clientDatei.ts` eintragen und als
  Route ausliefern — kein Inline-Skript.
- **Don't** einen zweiten Knopf-, Karten- oder Chip-Stil bauen, wenn `.btn`, `.card`, `.filter`
  oder `.sprung` passt.

## Agent Prompt Guide

Kurzfassung für Coding-Agenten. Die Werte stehen in `src/lib/handballSiteAssets.ts`, die Regeln in
`src/client/site.css`; hier steht nur, **welchen Baustein** man nimmt.

### Bausteine statt eigener Optik

| Wenn du … baust | nimm | nicht |
|---|---|---|
| einen neuen Abschnitt der Mannschaftsseite | `section.card` mit `id`, `.s-*`-Ordnung und Eintrag in `sprungleisteHtml()` | ein `div` mit eigenem Rand, Schatten oder Radius |
| etwas zum laufenden oder nächsten Spiel | `section.card.dark` (wie `naechstesSpielHtml()`, `liveSpielHtml()`) | einen eigenen Verlauf |
| einen Knopf | `.btn`; auf dunklem Grund `.btn.ghost`; Teilen über `teilenHtml()` | eigene `background`/`border-radius`-Kombination |
| eine Auswahl aus mehreren Ansichten | `.filter button[aria-pressed]` bzw. `.sortieren` | Radio-Gruppen mit eigenem Stil |
| einen Status oder Zähler | `.badge` (live: `.badge.live`) | einen eigenen pulsierenden Punkt |
| eine Tabelle | `table` in `.rollbar`, eigene Zeile `tr.own`, Fußnote `.legend` | eigene Zebra- oder Markierungsfarben |
| eine Liste von Spielen | `ul.plan` mit `.d`, `.g`, `.e.w/.l/.o` | eigene Ergebnis-Chips |
| Kennzahlen | `.stat` im Kopf, `dl.kenn` in einer Karte | große Zahlen mit Inline-Stil |
| ein Fenster | `dialog.popup` mit `form[method=dialog]` zum Schließen | ein eigenes `position:fixed`-Overlay |
| einen einklappbaren Abschnitt | `klappe()` (`data-klappe`) oder `details.more` | eigenes Skript zum Ein- und Ausblenden |
| ein Icon | `ico('…')` aus `ICON` (`handballSiteBasis.ts`) | eine Icon-Bibliothek oder ein Bild |

### Regeln in einem Satz

1. **Farbe nur über Tokens** — Vereinsfarben `--p`/`--s`/`--a`/`--g`, Text in Vereinsfarbe über
   `--lk`/`--hd`, Ergebnis-Text über `--wint`/`--losst`, nie Text in `--win`/`--loss`; kein Hex im
   Markup, neue feste Farben in `FEST`.
2. **Dunkelmodus nur über `data-theme` und den Block `DUNKEL`** — nie eine eigene
   `prefers-color-scheme`-Regel in `site.css`.
3. **Schriftgrößen, Radien und `gap` nur aus den Tokens**, eine Mobil-Schwelle (640 px) —
   `siteKontrast.test.ts` schlägt sonst an.
4. **Tippflächen mindestens 44 px**, auch für Chips und Icons.
5. **Kein Inline-Skript, kein `style="…"`** — die CSP verbietet beides; Stil in `site.css`,
   Verhalten in `site-app.js`.
6. **Schatten flach**, kräftig nur für Schwebendes; kein Hover-Lift.
7. **Barlow Condensed in Versalien** für Überschriften, Zahlen, Etiketten; Barlow für Text.
8. **Texte deutsch mit Umlauten**, fremde Namen immer durch `h()`.

### Prompt-Bausteine

- > *„Neuer Abschnitt auf der Mannschaftsseite: `section.card` mit `id` und `.s-*`-Klasse, in
  > `sprungleisteHtml()` eintragen, Knöpfe als `.btn`, Farben nur über die Tokens aus DESIGN.md;
  > prüfe hell und dunkel mit `npx tsx scripts/design-vorschau.ts`.“*
- > *„Baue die Anzeige in die dunkle Spielkarte (`section.card.dark`): Text in `--on-dark`/`--on-dark-2`,
  > Knöpfe `.btn.ghost`, Zahlen in Barlow Condensed; keine neue Farbe, kein Inline-Stil.“*
- > *„Wenn ein Token fehlt, schlage ihn in `siteCss()` vor (und, falls nötig, in `DUNKEL` und
  > `KONTRAST`), statt einen Hex-Wert in `site.css` zu setzen.“*

### Sichtprüfung

```bash
npx tsx scripts/design-vorschau.ts                                  # Wölfe-Farben
npx tsx scripts/design-vorschau.ts '#7a1f2b' '#a8323e' '#f2c200'    # andere Vereinsfarben
```

Dann `design-vorschau/index.html` im Browser öffnen: hell und dunkel nebeneinander, je ein
Rahmen mit allen Tokens (Werte zur Laufzeit per `getComputedStyle` gelesen) und den
Grundbausteinen mit dem echten Stylesheet aus `siteCss()`. Der Ordner ist nicht versioniert und
kommt nicht ins Image; der Dienst kennt keine Route dafür.
