/**
 * Die Design-Vorschau der Microsite (DESIGN.md → „Agent Prompt Guide“ → Sichtprüfung).
 *
 *   npx tsx scripts/design-vorschau.ts                       # Wölfe-Farben
 *   npx tsx scripts/design-vorschau.ts '#7a1f2b' '#a8323e' '#f2c200'   # andere Vereinsfarben
 *
 * Schreibt `design-vorschau/` (nicht versioniert, nicht im Image): `index.html` zeigt
 * hell und dunkel nebeneinander als zwei Rahmen (`rahmen.html?theme=light|dark`), weil
 * das dunkle Schema an `:root[data-theme=dark]` hängt. Das Stylesheet ist das echte —
 * `siteCss()` aus `src/lib/handballSiteAssets.ts`, also `src/client/site.css` mit den
 * gerechneten Tokens davor und dem dunklen Schema dahinter. Diese Datei kennt nur die
 * **Namen** der Tokens (aus dem erzeugten `:root`-Block); die Werte liest
 * `vorschau.js` zur Laufzeit mit `getComputedStyle`.
 *
 * Kein Dienst liefert diese Seite aus: Es gibt keine Route dafür, `scripts/` steht nur
 * in der Build-Stufe des Images, und `design-vorschau/` ist in `.gitignore` und
 * `.dockerignore`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { siteCss } from '../src/lib/handballSiteAssets';
import { vervollstaendigePalette } from '../src/lib/handballTableImage';

const WURZEL = path.resolve(__dirname, '..');
const ZIEL = path.join(WURZEL, 'design-vorschau');

const [primary, secondary, accent] = process.argv.slice(2);
const palette = vervollstaendigePalette({ primary, secondary, accent });
const css = siteCss(palette);

/** Die Namen der Tokens aus dem ersten `:root{…}`-Block des erzeugten Stylesheets. */
function tokenNamen(text: string): string[] {
  const block = /:root\{([^}]*)\}/.exec(text);
  if (!block) throw new Error('Im erzeugten Stylesheet fehlt der :root-Block mit den Tokens.');
  return [...block[1].matchAll(/(--[a-z0-9-]+):/g)].map(m => m[1]);
}

const namen = tokenNamen(css);
const gruppen = {
  abstand: namen.filter(n => n.startsWith('--space-')),
  schrift: namen.filter(n => n.startsWith('--fs-')),
  radius: namen.filter(n => n.startsWith('--r-')),
  farbe: namen.filter(n => !/^--(space|fs|r)-/.test(n)),
};

const VORSCHAU_CSS = `
main.wrap.vs{display:block;max-width:none;padding:var(--space-4)}
.vs h2{margin:var(--space-6) 0 var(--space-3)}
.vs-hinweis{margin:0 0 var(--space-3);color:var(--muted);font-size:var(--fs-sm)}
.vs-farben{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:var(--space-2)}
.vs-farbe{border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden;background:var(--card);font-size:var(--fs-xs);min-width:0}
.vs-farbe .flaeche{height:44px;border-bottom:1px solid var(--line)}
.vs-farbe code{display:block;padding:var(--space-1) var(--space-2);overflow-wrap:anywhere}
.vs-farbe code+code{color:var(--muted);padding-top:0}
.vs-reihe{display:grid;grid-template-columns:110px minmax(0,1fr) 90px;gap:var(--space-3);align-items:center;padding:var(--space-1) 0;border-bottom:1px solid var(--line);font-size:var(--fs-sm)}
.vs-reihe .balken{height:12px;background:var(--a)}
.vs-reihe .ecke{width:64px;height:40px;border:2px solid var(--p);background:var(--card)}
.vs-reihe .wert{color:var(--muted);text-align:right}
.vs-schrift{font-family:'Barlow',sans-serif}
.vs-schrift.kond{font-family:'Barlow Condensed',sans-serif;font-weight:700;text-transform:uppercase}
.vs-karten{display:grid;gap:var(--space-5);grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))}
`;

/** Grundbausteine mit den Klassen, die die Render-Funktionen in `src/lib/handballSite*.ts` setzen. */
const BAUSTEINE = `
<header class="hero"><div class="wrap">
  <button type="button" class="theme" aria-label="Farbschema">◐</button>
  <a class="heim" href="#" aria-label="Zur Startseite"><div class="initialen" aria-hidden="true">WV</div></a>
  <div class="verein"><a class="heim titel" href="#"><span class="kicker">Vereinsname (.kicker)</span></a></div>
  <nav class="kaesten flach" aria-label="Mannschaften nach Bereich">
    <a class="kasten alle" href="#"><span class="kopf"><b>Alle</b><small>alle Mannschaften</small></span></a>
    <details class="kasten aktiv"><summary><span class="kopf"><b>Herren</b><small>2 Mannschaften</small></span></summary></details>
    <details class="kasten"><summary><span class="kopf"><b>Damen</b><small>1 Mannschaft</small></span></summary></details>
    <div class="kasten leer" aria-disabled="true"><span class="kopf"><b>Kinder</b><small>keine Mannschaft</small></span></div>
  </nav>
  <div class="teaminfo"><h1>Herren 1</h1><div class="sub">Verbandsliga · Saison 2026/27 (.hero .sub)</div></div>
  <div class="stats">
    <div class="stat"><b class="a">3.<small>von 12</small></b><span>Platz</span></div>
    <div class="stat"><b><span class="form" aria-label="Form"><i class="w"></i><i class="w"></i><i class="l"></i><i></i><i class="w"></i></span></b><span>Form</span></div>
    <div class="stat"><b class="a">in 4 Tagen</b><span>Nächstes Spiel</span></div>
  </div>
</div></header>
<nav class="sprung" aria-label="Abschnitte"><div class="wrap"><ul>
  <li><a href="#" aria-current="true">Nächstes Spiel</a></li><li><a href="#">Tabelle</a></li><li><a href="#">Spielplan</a></li>
</ul></div></nav>
<main class="wrap vs">
  <h2>Farben</h2>
  <p class="vs-hinweis">Je Token: Fläche, Name, berechneter Wert (getComputedStyle), darunter der Ausdruck aus dem Stylesheet.</p>
  <div class="vs-farben" data-vs="farbe"></div>
  <h2>Schrift</h2>
  <div data-vs="schrift"></div>
  <h2>Abstände</h2>
  <div data-vs="abstand"></div>
  <h2>Radien</h2>
  <div data-vs="radius"></div>
  <h2>Grundbausteine</h2>
  <div class="vs-karten">
    <section class="card dark next">
      <h2>Nächstes Spiel <span class="badge">in 4 Tagen</span></h2>
      <div class="info"><b>gegen TV Musterstadt</b><span>Samstag, 12.12.2026, 18:00 Uhr · Heimspiel</span><span class="muted small">Verbandsliga, 11. Spieltag</span></div>
      <p class="livehinweis"><span class="punkt" aria-hidden="true"></span><span><b>Live ab Anwurf:</b> .livehinweis</span></p>
      <div class="row mt-14"><a class="btn ghost" href="#">.btn.ghost</a><a class="btn primary" href="#">.btn.primary</a></div>
      <details class="more"><summary>details.more</summary><p>Inhalt</p></details>
    </section>
    <section class="card dark live">
      <h2>Läuft gerade <span class="badge live">Live</span></h2>
      <div class="livestand"><span class="seite">Wölfe</span><span class="tore-gross">14:12</span><span class="seite">TV Musterstadt</span></div>
      <ul class="livetore"><li class="eigen"><span class="min">28'</span>14:12 <span class="werfer">Nr. 7</span></li><li class="karte"><span class="min">26'</span><span class="strafe gelb"></span>Gelbe Karte</li><li class="phase">Halbzeit</li></ul>
    </section>
    <section class="card result">
      <h2>Letztes Spiel</h2>
      <div class="stand">31:27 <span class="muted stand-zusatz">Sieg</span></div>
      <div class="muted">gegen HSG Beispiel · Samstag, 05.12.2026</div>
      <div class="row mt-3"><a class="btn" href="#">.btn</a><button class="btn" type="button" disabled>.btn[disabled]</button></div>
      <dl class="kenn"><div><dt>Punkte</dt><dd>14:6<small>10 Sp.</small></dd></div><div><dt>Tore</dt><dd>301:270<small>+31</small></dd></div></dl>
    </section>
    <section class="card">
      <h2>Tabelle</h2>
      <div class="rollbar"><table>
        <thead><tr><th>#</th><th class="name">Mannschaft</th><th>Sp</th><th>Diff</th><th>Pkt</th></tr></thead>
        <tbody>
          <tr><td class="pos">1</td><td class="name t">HSG Beispiel<i class="down">▼</i></td><td>10</td><td>+42</td><td class="pkt">18:2</td></tr>
          <tr class="own"><td class="pos">2</td><td class="name t">Wölfe (tr.own)<i class="up">▲</i></td><td>10</td><td>+31</td><td class="pkt">14:6</td></tr>
          <tr><td class="pos">3</td><td class="name t">TV Musterstadt</td><td class="muted">9</td><td>+5</td><td class="pkt">12:6</td></tr>
        </tbody>
      </table></div>
      <p class="legend">.legend · ▲▼ gegenüber dem Stand nach dem 9. Spieltag</p>
    </section>
    <section class="card">
      <h2>Spielplan <span class="muted small h2-zusatz">.h2-zusatz</span></h2>
      <div class="filter" role="group" aria-label="Filter"><button type="button" aria-pressed="true">Alle</button><button type="button" aria-pressed="false">Heim</button><button type="button" class="jump">Zum nächsten Spiel ↓</button></div>
      <ul class="plan">
        <li><span class="d">Sa., 05.12.<small>10. Spieltag</small></span><span class="g"><a class="titel" href="#">HSG Beispiel</a><div class="ha">Heim</div></span><span class="e w">31:27</span></li>
        <li><span class="d">So., 29.11.<small>9. Spieltag</small></span><span class="g"><a class="titel" href="#">SG Nachbarort</a><div class="ha">Auswärts</div></span><span class="e l">24:26</span></li>
        <li class="next"><span class="d">Sa., 12.12.<small>11. Spieltag</small></span><span class="g"><a class="titel" href="#">TV Musterstadt</a><div class="ha">Heim · li.next</div></span><span class="e o">18:00 Uhr</span></li>
      </ul>
    </section>
    <section class="card">
      <h2>Saison</h2>
      <ul class="lines"><li>.lines – Aufzählung mit Akzentpunkt</li><li>Zweite Zeile</li></ul>
      <p class="zahl">.zahl – Überzahl</p><p class="zahl unter">.zahl.unter – Unterzahl</p>
      <p><a href="#">Link (--lk)</a> · <span class="erg w">Sieg (.erg.w)</span> · <span class="erg l">Niederlage (.erg.l)</span></p>
      <div class="sortieren"><button type="button" aria-pressed="true">.sortieren</button><button type="button" aria-pressed="false">aus</button></div>
    </section>
  </div>
</main>
<footer class="wrap"><div>footer.wrap · Daten von handball.net</div><div class="rechtliches">.rechtliches</div></footer>
`;

const VORSCHAU_JS = `
(function () {
  var q = new URLSearchParams(location.search);
  var thema = q.get('theme');
  if (thema === 'light' || thema === 'dark') document.documentElement.setAttribute('data-theme', thema);

  // Ohne ?theme: die Hülle mit zwei Rahmen; sie wachsen mit der Höhe, die der Rahmen meldet.
  if (!thema) {
    window.addEventListener('message', function (e) {
      var d = e.data || {};
      var f = document.querySelector('iframe[data-theme="' + d.theme + '"]');
      if (f && typeof d.hoehe === 'number') f.style.height = d.hoehe + 'px';
    });
    return;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var namen = JSON.parse(document.getElementById('tokens').textContent);
    var wurzel = getComputedStyle(document.documentElement);
    var roh = function (n) { return wurzel.getPropertyValue(n).trim(); };
    var el = function (tag, klasse, text) { var e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e; };

    var farben = document.querySelector('[data-vs=farbe]');
    namen.farbe.forEach(function (n) {
      var k = el('div', 'vs-farbe');
      var f = el('div', 'flaeche'); f.style.background = 'var(' + n + ')';
      k.appendChild(f);
      k.appendChild(el('code', '', n));
      farben.appendChild(k);
      var wert = getComputedStyle(f).backgroundColor;
      k.appendChild(el('code', '', wert));
      if (roh(n) && roh(n) !== wert) k.appendChild(el('code', '', roh(n)));
    });

    function reihen(art, bauen) {
      var ziel = document.querySelector('[data-vs=' + art + ']');
      namen[art].forEach(function (n) {
        var r = el('div', 'vs-reihe');
        r.appendChild(el('code', '', n));
        var muster = bauen(n);
        r.appendChild(muster);
        r.appendChild(el('span', 'wert', ''));
        ziel.appendChild(r);
        r.lastChild.textContent = art === 'schrift' ? getComputedStyle(muster).fontSize
          : art === 'abstand' ? getComputedStyle(muster).width : getComputedStyle(muster).borderTopLeftRadius;
      });
    }
    reihen('schrift', function (n) {
      var d = el('div');
      var a = el('div', 'vs-schrift', 'Barlow – Spielplan 31:27'); a.style.fontSize = 'var(' + n + ')';
      var b = el('div', 'vs-schrift kond', 'Barlow Condensed 31:27'); b.style.fontSize = 'var(' + n + ')';
      d.appendChild(a); d.appendChild(b); d.style.fontSize = 'var(' + n + ')';
      return d;
    });
    reihen('abstand', function (n) { var b = el('div', 'balken'); b.style.width = 'var(' + n + ')'; return b; });
    reihen('radius', function (n) { var b = el('div', 'ecke'); b.style.borderRadius = 'var(' + n + ')'; return b; });

    function melden() { parent.postMessage({ theme: thema, hoehe: document.documentElement.scrollHeight }, '*'); }
    melden();
    window.addEventListener('load', melden);
    if (document.fonts) document.fonts.ready.then(melden);
  });
})();
`;

const RAHMEN_HTML = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Design-Vorschau (Rahmen) · Handballteck</title>
<script src="vorschau.js"></script>
<link rel="stylesheet" href="site.css">
<link rel="stylesheet" href="vorschau.css">
<script type="application/json" id="tokens">${JSON.stringify(gruppen)}</script>
</head>
<body>
${BAUSTEINE}
</body>
</html>
`;

const INDEX_HTML = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Design-Vorschau · Handballteck</title>
<script src="vorschau.js"></script>
<style>
body{margin:0;font:14px/1.4 system-ui,sans-serif;background:#888}
.kopf{padding:8px 16px;background:#222;color:#fff}
.rahmen{display:grid;grid-template-columns:1fr 1fr;gap:2px}
.rahmen figure{margin:0;display:grid}
.rahmen figcaption{padding:4px 12px;background:#333;color:#fff;font-weight:600}
iframe{width:100%;height:2400px;border:0;display:block}
</style>
</head>
<body>
<div class="kopf">Design-Vorschau der Microsite · Palette ${palette.primary} / ${palette.secondary} / ${palette.accent} · erzeugt mit scripts/design-vorschau.ts aus dem echten Stylesheet (siteCss)</div>
<div class="rahmen">
<figure><figcaption>Hell (data-theme=light)</figcaption><iframe data-theme="light" src="rahmen.html?theme=light" title="Hell"></iframe></figure>
<figure><figcaption>Dunkel (data-theme=dark)</figcaption><iframe data-theme="dark" src="rahmen.html?theme=dark" title="Dunkel"></iframe></figure>
</div>
</body>
</html>
`;

fs.rmSync(ZIEL, { recursive: true, force: true });
fs.mkdirSync(path.join(ZIEL, 'fonts'), { recursive: true });
// `site.css` lädt die Schriften relativ (`./fonts/…`), wie unter `/<Team-ID>/fonts/…` im Dienst.
for (const f of fs.readdirSync(path.join(WURZEL, 'assets/webfonts'))) {
  fs.copyFileSync(path.join(WURZEL, 'assets/webfonts', f), path.join(ZIEL, 'fonts', f));
}
fs.writeFileSync(path.join(ZIEL, 'site.css'), css);
fs.writeFileSync(path.join(ZIEL, 'vorschau.css'), VORSCHAU_CSS);
fs.writeFileSync(path.join(ZIEL, 'vorschau.js'), VORSCHAU_JS);
fs.writeFileSync(path.join(ZIEL, 'rahmen.html'), RAHMEN_HTML);
fs.writeFileSync(path.join(ZIEL, 'index.html'), INDEX_HTML);
console.log(`Design-Vorschau geschrieben: ${path.join(ZIEL, 'index.html')}`);
