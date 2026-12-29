(function () {
  // Die Abschnitte, die sich während eines Spiels ändern, so wie der Server sie geschickt hat — festgehalten,
  // bevor dieses Skript etwas daran ändert. Der Live-Abruf ersetzt nur, was sich dagegen unterscheidet.
  // Mannschaftsseite: Spiel, Letztes, Tabelle, Spielplan; Spielseite: Spiel, Verlauf, Torschützen;
  // Startseite: Läuft gerade, Heim- und Auswärtsspiele, Stand; Tafel.
  var LIVE_ABSCHNITTE = ['naechstes', 'spiel', 'verlauf', 'schuetzen', 'letztes', 'tabelle', 'spielplan', 'live', 'heute', 'heimspiele', 'auswaertsspiele', 'letztes-wochenende', 'stand', 'tafel'];
  function alsText(el) { return el ? el.outerHTML : ''; }
  var vomServer = { kopf: alsText(document.querySelector('.hero .stats')) };
  LIVE_ABSCHNITTE.forEach(function (id) { vomServer[id] = alsText(document.getElementById(id)); });

  // Der Service Worker gehört zur Seite, nicht nur zum Push: Er hält die
  // zuletzt geladene Fassung für den Fall ohne Netz vor.
  // Nur die Mannschaftsseite trägt ein Manifest; Spiel- und Übersichtsseite liegen eine Ebene tiefer und haben keinen eigenen Worker.
  if ('serviceWorker' in navigator && document.querySelector('link[rel=manifest]')) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {});

  // Eingebettet in die Vereinsseite (?kompakt=1, ?farbe=…): beide Angaben wandern mit jedem Verweis innerhalb der Seite.
  var mitnehmen = ['kompakt=1'];
  var farbeVorgabe = /[?&]farbe=(dunkel|hell)(&|$)/.exec(location.search);
  if (farbeVorgabe) mitnehmen.push('farbe=' + farbeVorgabe[1]);
  if (!/[?&]kompakt=1(&|$)/.test(location.search)) mitnehmen.shift();
  function verweiseErgaenzen(wurzel) {
    // Im Rahmen fragt kein Browser nach der Erlaubnis: Verweise auf das Abo-Fenster öffnen wie die Glocke einen eigenen Tab.
    if (window.top !== window.self) Array.prototype.forEach.call(wurzel.querySelectorAll('a[href$="?benachrichtigungen=1"]'), function (a) { a.target = '_blank'; a.rel = 'noopener'; });
    if (mitnehmen.length === 0) return;
    Array.prototype.forEach.call(wurzel.querySelectorAll('a[href]'), function (a) {
      var href = a.getAttribute('href') || '';
      if (/^(https?:|mailto:|webcal:|#)|\?benachrichtigungen=1$/.test(href) || a.hasAttribute('download') || a.hasAttribute('data-install')) return;
      var teile = href.split('#');
      var fehlt = mitnehmen.filter(function (p) { return teile[0].indexOf(p.split('=')[0] + '=') < 0; });
      if (fehlt.length === 0) return;
      a.setAttribute('href', teile[0] + (teile[0].indexOf('?') >= 0 ? '&' : '?') + fehlt.join('&') + (teile[1] ? '#' + teile[1] : ''));
    });
  }
  verweiseErgaenzen(document);

  // UXA-1/UXA-2: Im Rahmen der Vereinsseite meldet die Seite ihre Höhe und jeden Seitenwechsel nach außen.
  // Das Skript der Vereinsseite (README → Einbetten) passt damit den Rahmen an und springt nach
  // einem Klick zum Anfang des Rahmens. Es meldet zurück, welcher Teil des Rahmens gerade zu sehen
  // ist; daran richten sich Fenster, Hinweis und Sprungleiste aus. Ohne dieses Skript bleibt alles wie bisher.
  var imRahmen = true;
  try { imRahmen = window.top !== window.self; } catch (e) {}
  if (imRahmen && window.parent && typeof window.parent.postMessage === 'function') {
    var melden = function (nachricht) { nachricht.quelle = 'woelfe-live'; try { window.parent.postMessage(nachricht, '*'); } catch (e) {} };
    var letzteHoehe = 0, hoeheGeplant = false;
    var hoeheMelden = function () {
      hoeheGeplant = false;
      var hoehe = Math.ceil(document.body.getBoundingClientRect().height);
      if (hoehe > 0 && Math.abs(hoehe - letzteHoehe) >= 2) { letzteHoehe = hoehe; melden({ typ: 'hoehe', hoehe: hoehe }); }
    };
    var hoehePlanen = function () { if (!hoeheGeplant) { hoeheGeplant = true; requestAnimationFrame(hoeheMelden); } };
    if (typeof ResizeObserver === 'function') new ResizeObserver(hoehePlanen).observe(document.body);
    window.addEventListener('load', hoehePlanen);
    melden({ typ: 'seite' });
    hoehePlanen();
    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (ev.source !== window.parent || !d || d.quelle !== 'woelfe-live' || d.typ !== 'sicht') return;
      var oben = Number(d.oben), hoehe = Number(d.hoehe);
      if (!isFinite(oben) || !isFinite(hoehe) || oben < 0 || hoehe < 100 || hoehe > 10000) return;
      var wurzel = document.documentElement;
      wurzel.style.setProperty('--sicht-oben', Math.round(oben) + 'px');
      wurzel.style.setProperty('--sicht-hoehe', Math.round(hoehe) + 'px');
      if (!wurzel.classList.contains('eingebettet')) wurzel.classList.add('eingebettet');
    });
  }

  // Farbschema: automatisch (Gerät) → hell → dunkel → automatisch.
  var THEME_KEY = 'handball-site-theme';
  var themeKnopf = document.querySelector('[data-theme-toggle]');
  var THEMES = { auto: ['◐', 'automatisch'], light: ['☀', 'hell'], dark: ['☾', 'dunkel'] };
  function themeZeigen(wahl) {
    if (wahl === 'light' || wahl === 'dark') document.documentElement.setAttribute('data-theme', wahl);
    else document.documentElement.removeAttribute('data-theme');
    if (!themeKnopf) return;
    var t = THEMES[wahl] || THEMES.auto;
    themeKnopf.textContent = t[0];
    themeKnopf.setAttribute('aria-label', 'Farbschema: ' + t[1]);
    themeKnopf.title = 'Farbschema: ' + t[1] + ' (antippen zum Wechseln)';
  }
  var themeWahl = 'auto';
  try { var gespeichert = localStorage.getItem(THEME_KEY); if (gespeichert === 'light' || gespeichert === 'dark') themeWahl = gespeichert; } catch (e) {}
  if (farbeVorgabe) themeWahl = farbeVorgabe[1] === 'dunkel' ? 'dark' : 'light';
  themeZeigen(themeWahl);
  if (themeKnopf) {
    themeKnopf.hidden = false;
    themeKnopf.addEventListener('click', function () {
      themeWahl = themeWahl === 'auto' ? 'light' : themeWahl === 'light' ? 'dark' : 'auto';
      try { if (themeWahl === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, themeWahl); } catch (e) {}
      themeZeigen(themeWahl);
    });
  }

  // Kurzer Hinweis am unteren Rand (Feed-Adresse kopiert u. Ä.).
  var kurzTimer = null;
  function kurz(text) {
    var t = document.querySelector('.toast.kurz');
    if (!t) {
      t = document.createElement('div');
      t.className = 'toast kurz';
      t.setAttribute('role', 'status');
      t.setAttribute('aria-live', 'polite');
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.hidden = false;
    clearTimeout(kurzTimer);
    kurzTimer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  // Feed-Adresse kopieren (ein Feed lässt sich im Browser nur als rohes XML öffnen).
  Array.prototype.forEach.call(document.querySelectorAll('button[data-copy]'), function (knopf) {
    knopf.addEventListener('click', function () {
      var adresse = knopf.getAttribute('data-copy') || '';
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(adresse).then(function () { kurz('Feed-Adresse kopiert'); }, function () { kurz('Adresse: ' + adresse); });
      else kurz('Adresse: ' + adresse);
    });
  });

  // Heimspiele der Startseite sortieren: Datum, Spielort oder Herren · Damen · Jugend.
  // Ohne Skript bleibt die Tabelle nach Datum stehen; die Chips erscheinen erst mit Skript.
  var sortWahl = {};
  function sortierungEinrichten() {
  Array.prototype.forEach.call(document.querySelectorAll('[data-sorttable]'), function (sortTabelle) {
    if (sortTabelle.hasAttribute('data-sortbereit')) return;
    sortTabelle.setAttribute('data-sortbereit', '');
    var abschnitt = sortTabelle.closest('section');
    var sortLeiste = abschnitt ? abschnitt.querySelector('[data-sortbar]') : null;
    var sortKey = {
      datum: function (z) { return z.getAttribute('data-ts') || ''; },
      ort: function (z) { return z.getAttribute('data-ort') || '￿'; },
      gruppe: function (z) { return z.getAttribute('data-gr') || '9'; }
    };
    var sortieren = function (art) {
      var koerper = sortTabelle.tBodies[0];
      var zeilen = Array.prototype.slice.call(koerper.rows);
      zeilen.sort(function (a, b) {
        var ka = sortKey[art](a), kb = sortKey[art](b);
        if (ka !== kb) return ka < kb ? -1 : 1;
        var ta = a.getAttribute('data-ts') || '', tb = b.getAttribute('data-ts') || '';
        return ta < tb ? -1 : ta > tb ? 1 : 0;
      });
      var davor = null;
      zeilen.forEach(function (z) {
        var k = art === 'datum' ? (z.getAttribute('data-ts') || '').slice(0, 10) : sortKey[art](z);
        z.classList.toggle('neu', art !== 'datum' && davor !== null && k !== davor);
        davor = k;
        koerper.appendChild(z);
      });
      Array.prototype.forEach.call(sortLeiste.querySelectorAll('[data-sort]'), function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-sort') === art ? 'true' : 'false');
      });
    };
    if (sortLeiste) {
      sortLeiste.hidden = false;
      sortLeiste.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-sort]') : null;
        if (b) { sortWahl[abschnitt.id] = b.getAttribute('data-sort'); sortieren(sortWahl[abschnitt.id]); }
      });
      if (sortWahl[abschnitt.id] && sortWahl[abschnitt.id] !== 'datum') sortieren(sortWahl[abschnitt.id]);
    }
  });
  }
  sortierungEinrichten();

  // Teilen: auf dem Telefon das Menü des Geräts (mit dem Bild als Datei, wo es das kann),
  // sonst ein Fenster mit den Zielen und Link kopieren / Bild kopieren / Bild speichern.
  // PRF-3-103: Das Bild lädt erst, wenn der Finger den Knopf berührt, nicht mehr mit der Seite. `no-cache`
  // fragt nach, ob es noch stimmt: Nach einem Live-Tausch zeigt dieselbe Adresse ein anderes Bild.
  var bilder = {};
  function bildLaden(rel) {
    var href = new URL(rel, location.href).href;
    if (!bilder[href]) {
      var laden = bilder[href] = fetch(href, { credentials: 'omit', cache: 'no-cache' }).then(function (r) { return r.ok ? r.blob() : null; }).catch(function () { return null; });
      // Gescheitert: Der nächste Tipp versucht es neu.
      laden.then(function (b) { if (!b && bilder[href] === laden) delete bilder[href]; });
    }
    return bilder[href];
  }
  // Der Browser erlaubt share() nur kurz nach dem Tipp. Ist das Bild bis dahin nicht da, geht der Link
  // allein hinaus; sein Vorschaubild holt sich der Empfänger.
  var TEILEN_WARTET_MS = 900;
  function bildOderNichts(rel) {
    if (!rel) return Promise.resolve(null);
    return Promise.race([bildLaden(rel), new Promise(function (r) { setTimeout(function () { r(null); }, TEILEN_WARTET_MS); })]);
  }
  function teilenVorladen(ev) {
    var k = ev.target && ev.target.closest ? ev.target.closest('[data-teilen]') : null;
    if (k && k.getAttribute('data-bild')) bildLaden(k.getAttribute('data-bild'));
  }
  document.addEventListener('pointerdown', teilenVorladen, { passive: true });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') teilenVorladen(ev); });
  function teilenEinrichten(wurzel, neu) {
    Array.prototype.forEach.call(wurzel.querySelectorAll('[data-teilen]'), function (k) {
      k.hidden = false;
      var rel = k.getAttribute('data-bild');
      if (neu && rel) delete bilder[new URL(rel, location.href).href];
    });
  }
  teilenEinrichten(document);
  // Der Name der Bilddatei aus dem Titel des Geteilten: „HSG Beispiel 30:22 TV Probe“ wird hsg-beispiel-30-22-tv-probe.png.
  function bildName(titel) {
    var name = titel.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-+|-+$/g, '');
    return (name || 'spiel') + '.png';
  }
  var teilDialog = null;
  function teilFenster(k) {
    var url = k.getAttribute('data-url') || location.href;
    var titel = k.getAttribute('data-titel') || document.title;
    var text = k.getAttribute('data-text') || titel;
    var rel = k.getAttribute('data-bild');
    var bildHref = rel ? new URL(rel, location.href).href : null;
    if (!teilDialog) {
      teilDialog = document.createElement('dialog');
      teilDialog.className = 'popup';
      teilDialog.addEventListener('click', function (ev) { if (ev.target === teilDialog) teilDialog.close(); });
      document.body.appendChild(teilDialog);
    }
    teilDialog.textContent = '';
    var h2 = document.createElement('h2'); h2.textContent = 'Teilen'; teilDialog.appendChild(h2);
    var p = document.createElement('p'); p.className = 'lead'; p.textContent = text; teilDialog.appendChild(p);
    var ziele = document.createElement('div'); ziele.className = 'teilziele';
    var enc = encodeURIComponent;
    [['WhatsApp', 'https://wa.me/?text=' + enc(text + ' ' + url)],
     ['Telegram', 'https://t.me/share/url?url=' + enc(url) + '&text=' + enc(text)],
     ['Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + enc(url)],
     ['LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url=' + enc(url)]].forEach(function (z) {
      var a = document.createElement('a'); a.className = 'btn ghost'; a.textContent = z[0]; a.href = z[1];
      a.target = '_blank'; a.rel = 'noopener noreferrer'; ziele.appendChild(a);
    });
    function knopf(beschriftung, tat) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost'; b.textContent = beschriftung;
      b.addEventListener('click', function () { tat(b, beschriftung); }); ziele.appendChild(b);
    }
    function rueckmeldung(b, alt, ok) { b.textContent = ok ? 'Kopiert ✓' : 'Nicht möglich'; setTimeout(function () { b.textContent = alt; }, 2500); }
    knopf('Link kopieren', function (b, alt) {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { rueckmeldung(b, alt, true); }, function () { rueckmeldung(b, alt, false); });
      else rueckmeldung(b, alt, false);
    });
    if (bildHref && window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      knopf('Bild kopieren', function (b, alt) {
        var blob = bildLaden(rel).then(function (x) { if (!x) throw new Error('kein Bild'); return x.type === 'image/png' ? x : new Blob([x], { type: 'image/png' }); });
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () { rueckmeldung(b, alt, true); }, function () { rueckmeldung(b, alt, false); });
      });
    }
    if (bildHref) {
      var sp = document.createElement('a'); sp.className = 'btn ghost'; sp.textContent = 'Bild speichern'; sp.href = bildHref; sp.setAttribute('download', bildName(titel)); ziele.appendChild(sp);
    }
    teilDialog.appendChild(ziele);
    var hinweis = document.createElement('p'); hinweis.className = 'muted small';
    hinweis.textContent = 'Signal und Instagram haben keinen Teilen-Link für Webseiten: Link kopieren oder Bild speichern und dort einfügen. Auf dem Telefon öffnet „Teilen“ direkt das Menü des Geräts.';
    teilDialog.appendChild(hinweis);
    var zu = document.createElement('form'); zu.method = 'dialog'; zu.className = 'schliessen';
    var zub = document.createElement('button'); zub.className = 'btn ghost'; zub.type = 'submit'; zub.textContent = 'Schließen'; zu.appendChild(zub); teilDialog.appendChild(zu);
    if (typeof teilDialog.showModal === 'function') teilDialog.showModal(); else teilDialog.setAttribute('open', '');
  }
  document.addEventListener('click', function (ev) {
    var k = ev.target && ev.target.closest ? ev.target.closest('[data-teilen]') : null;
    if (!k) return;
    var url = k.getAttribute('data-url') || location.href;
    var titel = k.getAttribute('data-titel') || document.title;
    var text = k.getAttribute('data-text') || titel;
    var rel = k.getAttribute('data-bild');
    if (!navigator.share) { teilFenster(k); return; }
    bildOderNichts(rel).then(function (blob) {
      var datei = null;
      try { datei = blob ? new File([blob], bildName(titel), { type: 'image/png' }) : null; } catch (e) {}
      var mitBild = datei && navigator.canShare && navigator.canShare({ files: [datei] });
      // Mit Datei geht der Link in den Text: Viele Ziele verwerfen url, sobald eine Datei dabei ist.
      return navigator.share(mitBild ? { files: [datei], title: titel, text: text + ' ' + url } : { title: titel, text: text, url: url });
    }).catch(function (e) { if (!e || e.name !== 'AbortError') teilFenster(k); });
  });

  // Countdown: „In 2 Std. 14 Min." für das nächste Spiel, solange es weniger als 36 Stunden sind;
  // in der letzten Stunde zählt er sekundengenau („In 42:17 Min."), danach steht „Gleich los".
  function zwei(n) { return (n < 10 ? '0' : '') + n; }
  function countdown() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-countdown]'), function (el) {
      var ms = Date.parse(el.getAttribute('data-countdown')) - Date.now();
      var text;
      if (ms <= 0 && ms > -300000) text = 'Gleich los';
      else if (!(ms > 0) || ms > 36 * 3600000) return;
      else if (ms <= 3600000) { var s = Math.ceil(ms / 1000); text = 'In ' + zwei(Math.floor(s / 60)) + ':' + zwei(s % 60) + ' Min.'; }
      else { var min = Math.ceil(ms / 60000); text = 'In ' + Math.floor(min / 60) + ' Std. ' + (min % 60) + ' Min.'; }
      if (el.textContent !== text) el.textContent = text;
    });
  }
  countdown();
  setInterval(countdown, 1000);

  // Offline-Hinweis.
  var offline = document.querySelector('[data-offline]');
  function netz() { if (offline) offline.hidden = navigator.onLine !== false; }
  window.addEventListener('online', netz);
  window.addEventListener('offline', netz);
  netz();

  // Spielplan: Liste oder Monatskalender, filtern und zum nächsten Spiel springen.
  var filterWahl = 'alle';
  var ansicht = 'liste';
  try { if (localStorage.getItem('handball-site-ansicht') === 'kalender') ansicht = 'kalender'; } catch (e) {}
  var monatWahl = null;
  function monateZeigen() {
    var monate = Array.prototype.slice.call(document.querySelectorAll('#spielplan [data-monat]'));
    if (!monate.length) return;
    var vorhanden = monate.some(function (m) { return m.getAttribute('data-monat') === monatWahl; });
    if (!vorhanden) {
      var start = document.querySelector('#spielplan [data-monat][data-aktuell]') || monate[monate.length - 1];
      monatWahl = start.getAttribute('data-monat');
    }
    monate.forEach(function (m, i) {
      var an = m.getAttribute('data-monat') === monatWahl;
      m.hidden = !an;
      if (an) {
        m.querySelector('[data-monat-zurueck]').disabled = i === 0;
        m.querySelector('[data-monat-weiter]').disabled = i === monate.length - 1;
      }
    });
  }
  function planAnwenden() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter-bar]'), function (leiste) { leiste.hidden = false; });
    Array.prototype.forEach.call(document.querySelectorAll('#spielplan .plan li'), function (li) {
      li.hidden = !(filterWahl === 'alle' || li.getAttribute('data-ha') === filterWahl || li.getAttribute('data-st') === filterWahl);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-filter') === filterWahl ? 'true' : 'false');
    });
    var plan = document.getElementById('spielplan');
    if (plan) plan.setAttribute('data-ansicht', document.querySelector('#spielplan [data-kalender]') ? ansicht : 'liste');
    Array.prototype.forEach.call(document.querySelectorAll('[data-ansicht]'), function (b) {
      if (b.tagName !== 'BUTTON') return;
      b.hidden = !document.querySelector('#spielplan [data-kalender]');
      b.setAttribute('aria-pressed', b.getAttribute('data-ansicht') === ansicht ? 'true' : 'false');
    });
    monateZeigen();
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-filter],[data-jump],button[data-ansicht],[data-monat-zurueck],[data-monat-weiter]') : null;
    if (!t) return;
    if (t.hasAttribute('data-ansicht')) {
      ansicht = t.getAttribute('data-ansicht') === 'kalender' ? 'kalender' : 'liste';
      try { localStorage.setItem('handball-site-ansicht', ansicht); } catch (e) {}
      planAnwenden();
      return;
    }
    if (t.hasAttribute('data-monat-zurueck') || t.hasAttribute('data-monat-weiter')) {
      var monate = Array.prototype.slice.call(document.querySelectorAll('#spielplan [data-monat]'));
      var i = monate.findIndex(function (m) { return m.getAttribute('data-monat') === monatWahl; });
      var ziel = monate[i + (t.hasAttribute('data-monat-weiter') ? 1 : -1)];
      if (ziel) { monatWahl = ziel.getAttribute('data-monat'); monateZeigen(); }
      return;
    }
    if (t.hasAttribute('data-filter')) { filterWahl = t.getAttribute('data-filter'); planAnwenden(); return; }
    var next = document.querySelector('#spielplan .plan li.next');
    if (!next) return;
    if (next.hidden) { filterWahl = 'alle'; planAnwenden(); }
    next.scrollIntoView({ block: 'center' });
  });
  planAnwenden();

  // Gegner-Steckbrief: Ein Tipp auf eine Tabellenzeile öffnet ihn als Fenster (Enter und Leertaste auch).
  function steckbriefOeffnen(zeile) {
    var d = zeile && document.getElementById(zeile.getAttribute('data-sb'));
    if (!d) return;
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  }
  document.addEventListener('click', function (ev) {
    var z = ev.target && ev.target.closest ? ev.target.closest('tr[data-sb]') : null;
    if (z) steckbriefOeffnen(z);
    var d = ev.target;
    if (d && d.tagName === 'DIALOG' && d.classList.contains('steckbrief') && typeof d.close === 'function') d.close();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var z = ev.target && ev.target.closest ? ev.target.closest('tr[data-sb]') : null;
    if (!z) return;
    ev.preventDefault();
    steckbriefOeffnen(z);
  });

  // Kleiner Kopf, der mitläuft, sobald der große aus dem Bild ist: Mannschaft, Platz, nächstes Spiel, Weg nach oben.
  (function () {
    var mini = document.querySelector('[data-mini]');
    var hero = document.querySelector('.hero');
    if (!mini || !hero || !('IntersectionObserver' in window)) return;
    mini.hidden = false;
    var zeige = function (an) { mini.classList.toggle('sichtbar', an); if (an) mini.removeAttribute('inert'); else mini.setAttribute('inert', ''); };
    new IntersectionObserver(function (eintraege) { zeige(!eintraege[0].isIntersecting); }, { threshold: 0 }).observe(hero);
    var hoch = mini.querySelector('[data-nach-oben]');
    if (hoch) hoch.addEventListener('click', function () { window.scrollTo({ top: 0 }); });
  })();

  // Nebenabschnitte zunächst eingeklappt: eine Zeile Vorschau, ein Knopf zum Aufklappen. Der Zustand
  // bleibt je Abschnitt im Browser; ein Anker auf einen eingeklappten Abschnitt klappt ihn auf.
  function klappeSchluessel(sec) { return 'handball-site-klappe:' + sec.getAttribute('data-klappe'); }
  function klappeSetzen(sec, zu, merken) {
    sec.classList.toggle('zu', zu);
    var v = sec.querySelector(':scope > .vorschau');
    if (v) v.hidden = !zu;
    var knopf = sec.querySelector(':scope > h2 > .klappe');
    if (knopf) {
      knopf.setAttribute('aria-expanded', zu ? 'false' : 'true');
      knopf.textContent = sec.id === 'spielplan' ? (zu ? 'Ganzer Spielplan' : 'Kürzer') : (zu ? 'Aufklappen' : 'Zuklappen');
    }
    if (merken) { try { localStorage.setItem(klappeSchluessel(sec), zu ? 'zu' : 'auf'); } catch (e) {} }
  }
  function klappenAnwenden() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-klappe]'), function (sec) {
      var h2 = sec.querySelector(':scope > h2');
      // Schon eingerichtet: Nach einem Live-Abruf sind nur die ersetzten Abschnitte neu.
      if (h2 && h2.querySelector('.klappe')) return;
      if (h2) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'klappe';
        if (sec.id) b.setAttribute('aria-controls', sec.id);
        h2.appendChild(b);
      }
      var gemerkt = null;
      try { gemerkt = localStorage.getItem(klappeSchluessel(sec)); } catch (e) {}
      klappeSetzen(sec, gemerkt !== 'auf', false);
    });
    ankerOeffnen(location.hash);
  }
  function ankerOeffnen(hash) {
    if (!hash || hash.length < 2) return;
    var el = null;
    try { el = document.getElementById(decodeURIComponent(hash.slice(1))); } catch (e) {}
    var sec = el && el.closest ? el.closest('[data-klappe]') : null;
    if (sec && sec.classList.contains('zu')) klappeSetzen(sec, false, false);
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('.klappe, [data-klappe] > .vorschau, a[href^="#"]') : null;
    if (!t) return;
    if (t.tagName === 'A') { ankerOeffnen(t.getAttribute('href')); return; }
    var sec = t.closest('[data-klappe]');
    klappeSetzen(sec, !sec.classList.contains('zu'), true);
    if (sec.id === 'spielplan' && typeof planAnwenden === 'function') planAnwenden();
  });
  window.addEventListener('hashchange', function () { ankerOeffnen(location.hash); });
  klappenAnwenden();

  // Bereichskästen im Kopf: Die Liste liegt als Overlay über der Seite — ein Klick daneben oder Esc schließt sie.
  function kaestenSchliessen(ausser) {
    Array.prototype.forEach.call(document.querySelectorAll('details.kasten[open]'), function (d) { if (d !== ausser) d.open = false; });
  }
  document.addEventListener('click', function (ev) {
    kaestenSchliessen(ev.target && ev.target.closest ? ev.target.closest('details.kasten') : null);
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    var offen = document.querySelector('details.kasten[open]');
    if (!offen) return;
    offen.open = false;
    var s = offen.querySelector('summary');
    if (s) s.focus();
  });

  // Sprungleiste: klebt oben (unter dem Mini-Kopf, wenn der zu sehen ist) und markiert den Abschnitt, in dem man gerade liest.
  (function () {
    var leiste = document.querySelector('[data-sprung]');
    if (!leiste) return;
    var liste = leiste.querySelector('ul');
    var links = Array.prototype.slice.call(leiste.querySelectorAll('a[href^="#"]'));
    var mini = document.querySelector('[data-mini]');
    if (mini && 'IntersectionObserver' in window) document.documentElement.classList.add('mit-mini');
    var aktiv = null;
    var setzen = function (a) {
      if (a === aktiv) return;
      if (aktiv) aktiv.removeAttribute('aria-current');
      aktiv = a;
      if (!a) return;
      a.setAttribute('aria-current', 'true');
      var li = a.parentNode;
      if (li.offsetLeft < liste.scrollLeft || li.offsetLeft + li.offsetWidth > liste.scrollLeft + liste.clientWidth) liste.scrollLeft = li.offsetLeft - 16;
    };
    var markieren = function () {
      var oben = mini && mini.classList.contains('sichtbar') ? mini.offsetHeight : 0;
      document.documentElement.style.setProperty('--oben', oben + 'px');
      var grenze = oben + leiste.offsetHeight + 32;
      var treffer = null, bester = -Infinity;
      links.forEach(function (a) {
        var el = document.getElementById(a.getAttribute('href').slice(1));
        if (!el) return;
        var top = el.getBoundingClientRect().top;
        if (top <= grenze && top > bester) { bester = top; treffer = a; }
      });
      // Ganz unten zählt der letzte Abschnitt, auch wenn er nicht bis nach oben reicht.
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) treffer = links[links.length - 1];
      setzen(treffer);
    };
    var geplant = false;
    var spaeter = function () { if (geplant) return; geplant = true; requestAnimationFrame(function () { geplant = false; markieren(); }); };
    window.addEventListener('scroll', spaeter, { passive: true });
    window.addEventListener('resize', spaeter);
    links.forEach(function (a) { a.addEventListener('click', function () { setzen(a); }); });
    markieren();
  })();

  // Bilder laden mit einem ruhigen Platzhalter statt mit Alt-Text: Die Fläche schimmert, bis das Bild da ist; geht es schief, bleibt sie still und leer.
  // Den Schimmer schaltet erst dieses Skript ein (Klasse „laedt“) — ohne Skript läuft nichts endlos.
  Array.prototype.forEach.call(document.querySelectorAll('.card img.bild, .portraets img'), function (img) {
    var fertig = function () { img.classList.remove('laedt'); img.classList.add('fertig'); };
    var fehler = function () { img.classList.remove('laedt'); img.classList.add('fehler'); };
    if (img.complete) { if (img.naturalWidth > 0) fertig(); else fehler(); return; }
    img.classList.add('laedt');
    img.addEventListener('load', fertig);
    img.addEventListener('error', fehler);
  });

  // Live-Modus: Läuft ein Spiel, holt die Seite alle 15 Sekunden ihren eigenen
  // Stand und tauscht aus, was sich geändert hat. Ohne Spiel wartet sie auf das
  // nächste Live-Fenster (data-live-ab) und schaltet dann von selbst um; im
  // Hintergrund ruht sie. Fällt ein Tor, zeigt ein kurzer Hinweis den neuen
  // Stand und das Gerät vibriert (wo es das kann) — ohne Ton, solange die Seite
  // offen ist. Eine Seite ohne data-live-ab (der Hallenmonitor) bleibt, wie sie ist.
  if (document.body.hasAttribute('data-live-ab')) {
    var hinweis = document.createElement('div');
    hinweis.className = 'toast';
    hinweis.setAttribute('role', 'status');
    hinweis.setAttribute('aria-live', 'polite');
    hinweis.hidden = true;
    document.body.appendChild(hinweis);
    var hinweisTimer = null;
    // Alle laufenden Stände einer Seite: auf der Mannschaftsseite der eine, auf der Startseite einer je Mannschaft.
    var staende = function (wurzel) {
      var out = {};
      Array.prototype.forEach.call(wurzel.querySelectorAll('#naechstes [data-stand], #live [data-stand]'), function (el, i) {
        var m = /^(\d+):(\d+)$/.exec(el.getAttribute('data-stand') || '');
        // Der Stand steht klassisch als Heim:Gast; data-heim sagt, welche Seite die eigene ist.
        var heim = el.getAttribute('data-heim') !== '0';
        if (m) out[el.getAttribute('data-key') || String(i)] = { label: el.getAttribute('data-label') || '', eigene: heim ? +m[1] : +m[2], gegner: heim ? +m[2] : +m[1], text: m[0] };
      });
      return out;
    };
    // Was dieses Gerät meldet: Vibration an/aus und welche Mannschaften stumm sind — nur im Browser gemerkt.
    var merkLesen = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
    var merkSchreiben = function (k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} };
    var vibrationAn = function () { return merkLesen('hb-vibration') !== 'aus'; };
    var stummeTeams = function () { return (merkLesen('hb-stumm') || '').split(',').filter(Boolean); };
    // Die Knöpfe tragen beide Zustände (Icon und Text) und zeigen den passenden.
    var zustand = function (b, an) {
      var x = b.querySelector('[data-an]'), y = b.querySelector('[data-aus]');
      if (x) x.hidden = !an;
      if (y) y.hidden = an;
    };
    var steuerungAnwenden = function () {
      var an = vibrationAn();
      var kannVibrieren = typeof navigator.vibrate === 'function';
      Array.prototype.forEach.call(document.querySelectorAll('[data-vibration]'), function (b) {
        b.hidden = !kannVibrieren;
        b.setAttribute('aria-pressed', an ? 'true' : 'false');
        zustand(b, an);
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-vibration-text]'), function (t) { t.hidden = !kannVibrieren; });
      var stumm = stummeTeams();
      var knoepfe = document.querySelectorAll('[data-stumm]');
      Array.prototype.forEach.call(knoepfe, function (b) {
        var aus = stumm.indexOf(b.getAttribute('data-stumm')) >= 0;
        b.hidden = knoepfe.length < 2;
        b.setAttribute('aria-pressed', aus ? 'false' : 'true');
        zustand(b, !aus);
      });
      var stummHinweis = document.querySelector('[data-stumm-hinweis]');
      if (stummHinweis) stummHinweis.hidden = knoepfe.length < 2;
    };
    document.addEventListener('click', function (ev) {
      var ziel = ev.target && ev.target.closest ? ev.target.closest('[data-vibration], [data-stumm]') : null;
      if (!ziel) return;
      if (ziel.hasAttribute('data-vibration')) {
        merkSchreiben('hb-vibration', vibrationAn() ? 'aus' : null);
      } else {
        var id = ziel.getAttribute('data-stumm');
        var liste = stummeTeams();
        var pos = liste.indexOf(id);
        if (pos >= 0) liste.splice(pos, 1); else liste.push(id);
        merkSchreiben('hb-stumm', liste.length ? liste.join(',') : null);
      }
      steuerungAnwenden();
    });
    steuerungAnwenden();
    var torHinweis = function (alt, neu) {
      var zeilen = [];
      var eigenes = false;
      var stumm = stummeTeams();
      Object.keys(neu).forEach(function (k) {
        if (stumm.indexOf(k) >= 0) return;
        var a = alt[k], n = neu[k];
        if (!a || (a.eigene === n.eigene && a.gegner === n.gegner)) return;
        var tor = n.eigene > a.eigene;
        if (tor) eigenes = true;
        zeilen.push((tor ? 'Tor! ' : n.gegner > a.gegner ? 'Gegentor ' : 'Neuer Stand ') + (n.label ? n.label + ' ' : '') + n.text);
      });
      if (!zeilen.length) return;
      hinweis.textContent = zeilen.join(' · ');
      hinweis.hidden = false;
      clearTimeout(hinweisTimer);
      hinweisTimer = setTimeout(function () { hinweis.hidden = true; }, 6000);
      try { if (navigator.vibrate && vibrationAn()) navigator.vibrate(eigenes ? [120, 80, 120] : [220]); } catch (e) {}
    };
    // Der Stand im Tab-Titel: Wer in einem anderen Tab ist, sieht ihn in der Tab-Leiste.
    var titelOriginal = document.title;
    var titelSetzen = function () {
      var s = staende(document), k = Object.keys(s);
      document.title = k.length === 0 ? titelOriginal : k.length === 1 ? '● ' + s[k[0]].text + ' · ' + titelOriginal : '● ' + k.length + ' Spiele live · ' + titelOriginal;
    };
    titelSetzen();
    // PRF-4: Im Rahmen der Vereinsseite zählt auch, ob der Rahmen gerade zu sehen ist; weggescrollt ruht die Abfrage.
    var imBild = true;
    if (typeof IntersectionObserver === 'function') {
      new IntersectionObserver(function (eintraege) {
        var vorher = imBild;
        imBild = eintraege[eintraege.length - 1].isIntersecting;
        if (imBild && !vorher) nachsehen(ZURUECK_MS);
      }).observe(document.body);
    }
    // Außerhalb des Live-Fensters fragt die Seite nur selten nach (eine Verlegung kann den Anwurf vorziehen),
    // nach der Rückkehr in den Tab schon ab einer Minute.
    // LIVE_MS entspricht LIVE_ABFRAGE_S auf dem Server; ein Test hält beide gleich.
    var LIVE_MS = 15000, RUHE_MS = 600000, ZURUECK_MS = 60000;
    var zuletztGeholt = Date.now();
    var unterwegsSeit = 0;
    var imLiveFenster = function () {
      var ab = Date.parse(document.body.getAttribute('data-live-ab') || '');
      return document.body.hasAttribute('data-live') || ab <= Date.now();
    };
    function nachsehen(hoechstalter) {
      if (imLiveFenster() || Date.now() - zuletztGeholt >= hoechstalter) liveHolen();
    }
    setInterval(function () { nachsehen(RUHE_MS); standHinweis(); }, LIVE_MS);

    // PRF-3-106: Bremst der Server (429, 503), fragt die Seite seltener und versetzt nach, statt mit allen anderen
    // in der Halle weiter im Takt zu klopfen. Jede Antwort halbiert den Abstand wieder, bis der normale Takt gilt.
    var BREMSE_MAX_MS = 60000;
    var abstand = LIVE_MS;
    var fruehestens = 0;
    function warten(ms) {
      fruehestens = Date.now() + ms;
      setTimeout(function () { nachsehen(RUHE_MS); }, ms);
    }
    function bremsen(retryAfter) {
      abstand = Math.min(BREMSE_MAX_MS, abstand * 2);
      var verlangt = Math.min(BREMSE_MAX_MS, (Number(retryAfter) || 0) * 1000);
      warten(Math.max(abstand, verlangt) + Math.floor(Math.random() * LIVE_MS));
    }
    function lockern() {
      abstand = Math.max(LIVE_MS, abstand / 2);
      if (abstand > LIVE_MS) warten(abstand);
    }

    // Kommt während eines Spiels nichts mehr an, sagt die Seite, von wann ihr Stand ist.
    var VERALTET_MS = 40000;
    var letzterErfolg = Date.now();
    // Vor dem ersten gelungenen Abruf ist das Alter unbekannt: Die Seite kann aus dem Offline-Speicher kommen.
    var standBekannt = false;
    var gescheitert = false;
    var standZeile = null;
    function standHinweis() {
      if (!gescheitert || !imLiveFenster()) {
        if (standZeile) {
          // Nur die eigene Ansage löschen: Ein Tor aus demselben Abruf soll zu hören sein.
          if (ansage.textContent === standZeile.textContent) ansage.textContent = '';
          standZeile.remove();
          standZeile = null;
        }
        return;
      }
      if (standZeile || document.hidden || Date.now() - letzterErfolg < VERALTET_MS) return;
      var abschnitt = document.querySelector('#naechstes, #spiel, #live, #tafel');
      if (!abschnitt) return;
      standZeile = document.createElement('p');
      standZeile.className = 'offline stand-alt';
      standZeile.textContent = !standBekannt ? 'Aktualisierung stockt — der Stand kann veraltet sein.' : 'Aktualisierung stockt — Stand von ' + new Date(letzterErfolg).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) + ' Uhr.';
      abschnitt.prepend(standZeile);
      ansage.textContent = standZeile.textContent;
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) nachsehen(ZURUECK_MS); });
    window.addEventListener('pageshow', function (ev) { if (ev.persisted) nachsehen(0); });
    // Die Spieluhr zählt zwischen zwei Abrufen weiter — höchstens bis data-uhr-max Sekunden nach dem letzten Ereignis.
    setInterval(function () {
      document.querySelectorAll('[data-uhr]').forEach(function (el) {
        var basis = Number(el.getAttribute('data-uhr')), seit = Number(el.getAttribute('data-uhr-seit')), max = Number(el.getAttribute('data-uhr-max'));
        if (!isFinite(basis) || !isFinite(seit)) return;
        var weiter = Math.max(0, Math.min(max, (Date.now() - seit) / 1000));
        var sek = Math.floor(basis + weiter);
        el.textContent = (weiter > 0 ? 'ca. ' : '') + Math.floor(sek / 60) + ':' + String(sek % 60).padStart(2, '0') + ' Min.';
      });
    }, 1000);
    // „Nur Tore“: blendet Strafen, Auszeiten und Trennzeilen aus; gemerkt je Gerät.
    var filterAnwenden = function () {
      var an = merkLesen('hb-nur-tore') === '1';
      var box = document.getElementById('naechstes');
      if (box) box.classList.toggle('nur-tore', an);
      document.querySelectorAll('[data-tickerfilter]').forEach(function (b) { b.hidden = false; b.setAttribute('aria-pressed', an ? 'true' : 'false'); b.textContent = an ? 'Alle Ereignisse' : 'Nur Tore'; });
    };
    document.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-tickerfilter]') : null;
      if (!b) return;
      merkSchreiben('hb-nur-tore', merkLesen('hb-nur-tore') === '1' ? null : '1');
      filterAnwenden();
    });
    filterAnwenden();
    // Neue Ereignisse für Screenreader: eine feste Ansage-Zeile außerhalb der Box, die bei jedem Abruf ersetzt wird.
    var ansage = document.getElementById('live-ansage');
    if (!ansage) { ansage = document.createElement('p'); ansage.id = 'live-ansage'; ansage.className = 'sr-only'; ansage.setAttribute('aria-live', 'polite'); document.body.appendChild(ansage); }
    var ansageText = function () { var b = document.getElementById('naechstes'); return b ? b.getAttribute('data-ansage') || '' : ''; };
    var letzteAnsage = ansageText();
    var letzteStaende = staende(document);

    // UXA-2-103: Der Fokus soll einen Tausch überstehen. Der Knoten ist danach ein anderer; wiedergefunden
    // wird er an dem, was ihn ausmacht, und bei mehreren gleichen an seiner Stelle unter ihnen.
    var FOKUSZIELE = 'a[href], button, input, select, summary, [tabindex]';
    function kennung(el) {
      return [el.tagName, el.id, el.className, el.getAttribute('href'), el.getAttribute('data-sb'), el.getAttribute('data-stumm'), el.getAttribute('data-sort'), el.getAttribute('value')].join('|');
    }
    function gleiche(abschnitt, k) {
      return Array.prototype.filter.call(abschnitt.querySelectorAll(FOKUSZIELE), function (el) { return kennung(el) === k; });
    }
    function fokusMerken() {
      var el = document.activeElement;
      var abschnitt = el && el.closest ? el.closest(LIVE_ABSCHNITTE.map(function (id) { return '#' + id; }).join(',')) : null;
      if (!abschnitt) return null;
      var k = kennung(el);
      return { el: el, abschnitt: abschnitt.id, kennung: k, stelle: gleiche(abschnitt, k).indexOf(el) };
    }
    function fokusZurueck(f) {
      if (!f || f.el.isConnected) return;
      // Die Spielseite wechselt beim Anwurf und nach dem Abpfiff zwischen diesen beiden.
      var abschnitt = document.getElementById(f.abschnitt) || document.getElementById({ spiel: 'naechstes', naechstes: 'spiel' }[f.abschnitt] || '');
      if (!abschnitt) return;
      var treffer = gleiche(abschnitt, f.kennung);
      var ziel = treffer[f.stelle] || treffer[0];
      if (!ziel) { ziel = abschnitt; ziel.setAttribute('tabindex', '-1'); }
      ziel.focus({ preventScroll: true });
    }

    /** Ein Abschnitt, den es vorher nicht gab (erstes Ergebnis, erster Spieltag): hinter seinen Vorgänger, sonst an den Anfang. */
    function einfuegen(neu, vorlage) {
      for (var v = vorlage.previousElementSibling; v; v = v.previousElementSibling) {
        var anker = v.id ? document.getElementById(v.id) : null;
        if (anker) { anker.after(neu); return; }
      }
      (document.querySelector('#inhalt > .col.main') || document.getElementById('inhalt')).prepend(neu);
    }

    /** Ersetzt einen Abschnitt, wenn der Server etwas anderes schickt als beim letzten Mal; sagt, ob etwas getauscht wurde. */
    function abschnittTauschen(id, doc) {
      var vorlage = doc.getElementById(id);
      var text = alsText(vorlage);
      if (text === vomServer[id]) return false;
      var alt = document.getElementById(id);
      // Im Spielplan liest gerade jemand ein aufgeklapptes Spiel: später.
      if (id === 'spielplan' && alt && alt.querySelector('details[open]')) return false;
      vomServer[id] = text;
      if (!vorlage) { if (alt) alt.remove(); return true; }
      var neu = document.importNode(vorlage, true);
      if (alt) alt.replaceWith(neu); else einfuegen(neu, vorlage);
      verweiseErgaenzen(neu);
      teilenEinrichten(neu, true);
      return true;
    }

    /** Übernimmt den neuen Stand. Was man aufgeklappt, gewählt oder angesteuert hat, bleibt. */
    function uebernehmen(doc) {
      var fokus = fokusMerken();
      var tickerOffen = !!document.querySelector('#naechstes details.ticker[open]');
      var reiterWahl = document.querySelector('#naechstes input.reiter-wahl:checked');
      var reiterId = reiterWahl ? reiterWahl.id : null;
      var saisonOffen = !!document.querySelector('#saison[open]');
      var aufgeklappt = Array.prototype.map.call(document.querySelectorAll('[data-klappe]:not(.zu)'), function (sec) { return sec.id; });

      var getauscht = LIVE_ABSCHNITTE.filter(function (id) { return abschnittTauschen(id, doc); });
      var kopfNeu = doc.querySelector('.hero .stats'), kopfAlt = document.querySelector('.hero .stats');
      if (kopfNeu && kopfAlt && kopfNeu.outerHTML !== vomServer.kopf) {
        vomServer.kopf = kopfNeu.outerHTML;
        kopfAlt.replaceWith(document.importNode(kopfNeu, true));
      }
      // Die Sprungleiste nennt den ersten Abschnitt „Nächstes Spiel“ oder „Läuft gerade“.
      Array.prototype.forEach.call(document.querySelectorAll('[data-sprung] a[href^="#"]'), function (a) {
        var neu = doc.querySelector('[data-sprung] a[href="' + a.getAttribute('href') + '"]');
        if (neu && neu.textContent !== a.textContent) a.textContent = neu.textContent;
      });
      // Der mitlaufende Mini-Kopf: nur den Text setzen, Knoten und Knopf bleiben.
      var miniNeu = doc.querySelector('[data-mini] .minfo'), miniAlt = document.querySelector('[data-mini] .minfo');
      if (miniNeu && miniAlt && miniNeu.textContent !== miniAlt.textContent) miniAlt.textContent = miniNeu.textContent;
      if (!getauscht.length) return;

      sortierungEinrichten();
      klappenAnwenden();
      getauscht.forEach(function (id) {
        var sec = document.getElementById(id);
        if (sec && sec.hasAttribute('data-klappe') && aufgeklappt.indexOf(id) >= 0) klappeSetzen(sec, false, false);
      });
      if (getauscht.indexOf('spielplan') >= 0) planAnwenden();
      var ticker = document.querySelector('#naechstes details.ticker');
      if (ticker && tickerOffen) ticker.open = true;
      var reiterNeu = reiterId ? document.getElementById(reiterId) : null;
      if (reiterNeu) reiterNeu.checked = true;
      var saison = document.querySelector('details#saison');
      if (saison && saisonOffen) saison.open = true;
      filterAnwenden();
      steuerungAnwenden();
      countdown();
      fokusZurueck(fokus);
      var neueAnsage = ansageText();
      if (neueAnsage && neueAnsage !== letzteAnsage) ansage.textContent = neueAnsage;
      letzteAnsage = neueAnsage;
    }

    function liveHolen() {
      if (document.hidden || !imBild || Date.now() < fruehestens) return;
      // Hängt ein Abruf, darf ihn nach einer halben Minute der nächste ablösen.
      if (unterwegsSeit && Date.now() - unterwegsSeit < 30000) return;
      if (unterwegsSeit) gescheitert = true;
      var start = unterwegsSeit = Date.now();
      // Bedingt nachfragen: Ohne neuen Stand antwortet der Server mit 304 statt der ganzen Seite (PRF-1-002).
      fetch(location.pathname + location.search, { cache: 'no-cache', credentials: 'omit' })
        .then(function (res) {
          if (res.ok) return res.text();
          if (start === unterwegsSeit && (res.status === 429 || res.status === 503)) bremsen(res.headers.get('Retry-After'));
          throw new Error('HTTP ' + res.status);
        })
        .then(function (html) {
          if (start !== unterwegsSeit) return;
          var doc = new DOMParser().parseFromString(html, 'text/html');
          // Eine Antwort ohne diese Angabe ist nicht diese Seite (Wartungsseite eines Proxys).
          if (!doc.body.hasAttribute('data-live-ab')) throw new Error('andere Seite');
          zuletztGeholt = start;
          gescheitert = false;
          lockern();
          var neueStaende = staende(doc);
          torHinweis(letzteStaende, neueStaende);
          letzteStaende = neueStaende;
          document.body.toggleAttribute('data-live', doc.body.hasAttribute('data-live'));
          document.body.setAttribute('data-live-ab', doc.body.getAttribute('data-live-ab'));
          // Ist ein Fenster offen (Steckbrief, Teilen, Benachrichtigungen), bleibt die Seite dahinter stehen,
          // bis es zu ist: Der Tausch risse es weg oder nähme dem Fokus sein Ziel nach dem Schließen.
          if (document.querySelector('dialog[open]')) zuletztGeholt = 0;
          else { uebernehmen(doc); letzterErfolg = start; standBekannt = true; }
          titelOriginal = doc.title;
          titelSetzen();
        })
        .catch(function () { if (start === unterwegsSeit) gescheitert = true; })
        .then(function () {
          if (start !== unterwegsSeit) return;
          unterwegsSeit = 0;
          standHinweis();
        });
    }
  }

  // Als App installieren. Im iFrame der Vereinsseite bietet kein Browser die Installation an:
  // Dort öffnet der Knopf die volle Seite in einem eigenen Tab (?installieren=1), und die
  // zeigt gleich das Fenster. Chrome und Co. melden mit beforeinstallprompt, dass sie
  // installieren können; Safari auf iPhone und iPad kann das nur über „Teilen“.
  var eingebettet = true;
  try { eingebettet = window.top !== window.self; } catch (e) {}
  var installKnopf = document.querySelector('[data-install]');
  var installFenster = document.getElementById('installieren');
  if (installKnopf && installFenster && document.querySelector('link[rel=manifest]')) {
    var installiert = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    var apfel = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var angebot = null;
    var teil = function (name, an) { var el = installFenster.querySelector('[data-install-' + name + ']'); if (el) el.hidden = !an; };
    var installStand = function () {
      teil('prompt', !installiert && angebot !== null);
      teil('ios', !installiert && angebot === null && apfel);
      teil('menu', !installiert && angebot === null && !apfel);
      teil('done', installiert);
    };
    var installOeffnen = function () {
      installStand();
      if (typeof installFenster.showModal === 'function') installFenster.showModal(); else installFenster.setAttribute('open', '');
    };
    window.addEventListener('beforeinstallprompt', function (ev) {
      ev.preventDefault();
      angebot = ev;
      if (!eingebettet) installKnopf.hidden = false;
      installStand();
    });
    window.addEventListener('appinstalled', function () {
      angebot = null;
      installiert = true;
      installKnopf.hidden = true;
      installStand();
    });
    if (eingebettet || (apfel && !installiert)) installKnopf.hidden = false;
    installKnopf.addEventListener('click', function (ev) {
      if (eingebettet) return;
      ev.preventDefault();
      installOeffnen();
    });
    var installLos = installFenster.querySelector('[data-install-go]');
    if (installLos) installLos.addEventListener('click', function () {
      if (!angebot) return;
      var a = angebot;
      angebot = null;
      a.prompt();
      a.userChoice.then(function () { installStand(); if (typeof installFenster.close === 'function') installFenster.close(); }, function () {});
    });
    installFenster.addEventListener('click', function (ev) { if (ev.target === installFenster && typeof installFenster.close === 'function') installFenster.close(); });
    try {
      var hier = new URL(location.href);
      if (hier.searchParams.get('installieren') === '1' && !eingebettet) {
        hier.searchParams.delete('installieren');
        history.replaceState(null, '', hier.pathname + hier.search + hier.hash);
        installOeffnen();
      }
    } catch (e) {}
  }

  // Das Benachrichtigungsfenster: Die Glocke im Kopf öffnet es, ein Klick daneben oder Esc schließt es.
  var root = document.getElementById('push');
  if (!root) return;
  var glocke = document.querySelector('[data-dialog-open=push]');
  var pushOeffnen = function () {
    if (typeof root.showModal === 'function') root.showModal(); else root.setAttribute('open', '');
  };
  if (glocke) {
    glocke.hidden = false;
    // Im iFrame der Vereinsseite fragt kein Browser nach der Erlaubnis für Benachrichtigungen:
    // Dort öffnet die Glocke die volle Seite in einem eigenen Tab (?benachrichtigungen=1),
    // und die zeigt gleich das Fenster.
    glocke.addEventListener('click', function () {
      if (!eingebettet) { pushOeffnen(); return; }
      window.open(location.pathname + '?benachrichtigungen=1', '_blank', 'noopener');
    });
  }
  try {
    var seite = new URL(location.href);
    if (seite.searchParams.get('benachrichtigungen') === '1' && !eingebettet) {
      seite.searchParams.delete('benachrichtigungen');
      history.replaceState(null, '', seite.pathname + seite.search + seite.hash);
      pushOeffnen();
    }
  } catch (e) {}
  root.addEventListener('click', function (ev) { if (ev.target === root && typeof root.close === 'function') root.close(); });
  var status = root.querySelector('[data-status]');
  var form = root.querySelector('[data-form]');
  var btnOn = root.querySelector('[data-subscribe]');
  var btnOff = root.querySelector('[data-unsubscribe]');
  var iosHint = root.querySelector('[data-ios]');
  var aktiv = document.querySelector('[data-aktiv]');
  var say = function (text) { status.textContent = text; };
  var isIos = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  if (root.getAttribute('data-push') !== '1') return;
  if (!supported) {
    if (isIos && !standalone) { say('Auf diesem Gerät geht das nur vom Home-Bildschirm aus.'); iosHint.hidden = false; }
    else say('Dieser Browser kann keine Benachrichtigungen — der Kalender unten geht trotzdem.');
    return;
  }

  var club = root.getAttribute('data-scope') === 'club';
  var teamId = root.getAttribute('data-team') || '*';
  var PREFIX = 'handball-site-push:';
  var KEY = PREFIX + (club ? '*' : teamId);
  var leadBlock = form.querySelector('[data-lead]');
  var zusammen = form.querySelector('[data-zusammen]');
  function gemerkt() {
    try {
      // Ältere Fassungen merkten eine Wahl für alle Mannschaften unter einem Schlüssel.
      return JSON.parse(localStorage.getItem(KEY) || (club ? 'null' : localStorage.getItem('handball-site-push') || 'null'));
    } catch (e) { return null; }
  }
  function merken(v) {
    v.label = root.getAttribute('data-label') || '';
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
    andere();
  }
  function vergessen() { try { localStorage.removeItem(KEY); } catch (e) {} andere(); }
  // Was dieses Gerät sonst noch abonniert hat (jede Seite hat ihren eigenen Worker, also eine eigene Anmeldung).
  var andereZeile = root.querySelector('[data-andere]');
  function andere() {
    if (!andereZeile) return;
    var rest = [], hatVerein = false;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(PREFIX) !== 0 || k === KEY) continue;
        if (k === PREFIX + '*') { hatVerein = true; continue; }
        var w = JSON.parse(localStorage.getItem(k) || 'null');
        if (w && w.label) rest.push(w.label);
      }
    } catch (e) {}
    var text = '';
    if (club) {
      if (rest.length) text = 'Auf diesem Gerät zusätzlich eingeschaltet: ' + rest.join(', ') + '.';
    } else {
      if (hatVerein) text = 'Auf diesem Gerät sind schon alle Heimspiele des Vereins eingeschaltet. Hier lohnt sich vor allem das, was sie nicht abdecken: die Auswärtsspiele dieser Mannschaft.';
      if (rest.length) text += (text ? ' ' : '') + 'Außerdem eingeschaltet: ' + rest.join(', ') + '.';
    }
    andereZeile.textContent = text;
    andereZeile.hidden = !text;
  }
  andere();
  function boxen() { return Array.prototype.slice.call(form.querySelectorAll('input[name=thema]')); }
  function wahl() {
    var lead = form.querySelector('input[name=lead]:checked');
    var topics = boxen().filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
    return { lead: lead ? lead.value : '1h', topics: topics };
  }
  // Was man ankreuzt, in einem Satz — dasselbe, was die Bestätigung auf dem Gerät nennt.
  function satz(w) {
    var t = w.topics, n = [];
    if (t.indexOf('upcoming') >= 0) n.push(w.lead === 'abend' ? 'Ankündigung am Vorabend' : 'Ankündigung ' + (w.lead === '3h' ? '3 Stunden' : '1 Stunde') + ' vorher');
    if (t.indexOf('halftime') >= 0) n.push('Halbzeitstand');
    if (t.indexOf('result') >= 0) n.push('Endstand');
    if (t.indexOf('change') >= 0) n.push('Verlegungen und Absagen');
    if (t.indexOf('preview') >= 0) n.push('Wochenvorschau am Donnerstag');
    if (!n.length) return '';
    return n.length === 1 ? n[0] : n.slice(0, -1).join(', ') + ' und ' + n[n.length - 1];
  }
  function auffrischen() {
    var w = wahl();
    if (leadBlock) leadBlock.hidden = w.topics.indexOf('upcoming') < 0;
    zusammen.textContent = w.topics.length ? 'Du bekommst: ' + satz(w) + '.' : 'Nichts angekreuzt — so kommt nichts an.';
    btnOn.disabled = w.topics.length === 0;
  }
  form.addEventListener('change', auffrischen);
  function setzeWahl(v) {
    if (!v) { auffrischen(); return; }
    var l = form.querySelector('input[name=lead][value="' + v.lead + '"]');
    if (l) l.checked = true;
    // Ältere Fassungen merkten nur den Modus.
    var topics = v.topics || (v.mode === 'results' ? ['result', 'change'] : ['upcoming', 'halftime', 'result', 'change']);
    boxen().forEach(function (b) { b.checked = topics.indexOf(b.value) >= 0; });
    auffrischen();
  }
  function bytes(base64) {
    var padding = '='.repeat((4 - (base64.length % 4)) % 4);
    var raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function zeige(sub) {
    form.hidden = false;
    if (aktiv) aktiv.hidden = !sub;
    if (sub) {
      btnOn.textContent = 'Auswahl speichern';
      btnOff.hidden = false;
      say('Eingeschaltet auf diesem Gerät: ' + (satz(wahl()) || 'nichts') + '.');
    } else {
      btnOn.textContent = 'Benachrichtigungen einschalten';
      btnOff.hidden = true;
      say(Notification.permission === 'denied'
        ? 'Benachrichtigungen sind für diese Seite blockiert — in den Browser-Einstellungen wieder erlauben.'
        : 'Noch nicht eingeschaltet.');
    }
  }

  // UXA-2-106: Der Browser behält seine Anmeldung auch, wenn der Server sie nicht (mehr) hat. „Eingeschaltet“
  // steht hier deshalb nur, wenn beide sie kennen.
  function senden(pfad, methode, daten) {
    return fetch(pfad, { method: methode, headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify(daten) });
  }
  function eintragen(sub, w) {
    return senden('./push', 'POST', { subscription: sub.toJSON(), lead: w.topics.indexOf('upcoming') >= 0 ? w.lead : 'aus', topics: w.topics }).then(function (res) {
      if (res.ok) { merken(w); return; }
      return res.json().catch(function () { return {}; }).then(function (antwort) {
        var fehler = new Error(antwort.message || 'Das hat nicht geklappt — bitte noch einmal versuchen.');
        fehler.vomServer = true;
        // Bei diesen beiden hat der Server sicher keine Anmeldung für dieses Gerät.
        fehler.nichtEingetragen = antwort.error === 'push_failed' || antwort.error === 'push_full';
        throw fehler;
      });
    });
  }
  function verwerfen(sub) {
    return sub.unsubscribe().catch(function () {}).then(function () { vergessen(); zeige(null); });
  }
  // Kennt der Server die Anmeldung dieses Geräts nicht, trägt die Seite sie mit der gemerkten Wahl neu ein;
  // ohne gemerkte Wahl ist sie nie zustande gekommen. Ohne Antwort bleibt alles, wie es ist.
  function abgleichen(sub) {
    if (!sub) return Promise.resolve(null);
    return senden('./push/status', 'POST', { endpoint: sub.endpoint })
      .then(function (res) { return res.ok ? res.json() : null; })
      .catch(function () { return null; })
      .then(function (antwort) {
        if (!antwort || antwort.known !== false) return sub;
        // Scheitert das, steht hier „nicht eingeschaltet“; die Wahl bleibt gemerkt, der nächste Besuch versucht es wieder.
        if (gemerkt()) return eintragen(sub, wahl()).then(function () { return sub; }, function () { return null; });
        return verwerfen(sub).then(function () { return null; });
      });
  }

  var reg = null;
  var config = null;
  navigator.serviceWorker.register('./sw.js', { scope: './' })
    .then(function (r) { reg = r; return fetch('./push', { credentials: 'omit' }); })
    .then(function (res) { return res.json(); })
    .then(function (cfg) {
      config = cfg;
      if (!cfg.enabled || !cfg.public_key) { say('Benachrichtigungen sind auf diesem Server nicht eingerichtet — der Kalender geht trotzdem.'); return null; }
      return navigator.serviceWorker.ready.then(function () { return reg.pushManager.getSubscription(); });
    })
    .then(function (sub) {
      if (!config || !config.enabled) return;
      setzeWahl(gemerkt());
      return abgleichen(sub).then(function (gueltig) { zeige(gueltig); auffrischen(); });
    })
    .catch(function () { say('Benachrichtigungen lassen sich gerade nicht einrichten.'); });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!reg || !config) return;
    btnOn.disabled = true;
    say('Einen Moment …');
    Promise.resolve(Notification.permission === 'granted' ? 'granted' : Notification.requestPermission())
      .then(function (perm) {
        if (perm !== 'granted') { zeige(null); throw new Error('abgelehnt'); }
        return reg.pushManager.getSubscription();
      })
      .then(function (vorhanden) {
        return Promise.resolve(vorhanden || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(config.public_key) })).then(function (sub) {
          return eintragen(sub, wahl()).then(function () { zeige(sub); }, function (err) {
            // Eine gerade erst angelegte Anmeldung ohne Eintrag auf dem Server wieder wegnehmen — sonst zeigte
            // die Seite nach dem Neuladen „Eingeschaltet“, und es käme nie etwas an.
            if (vorhanden && !err.nichtEingetragen) throw err;
            return verwerfen(sub).then(function () { throw err; });
          });
        });
      })
      .catch(function (err) {
        if (err && err.message === 'abgelehnt') return;
        say(err && err.vomServer ? err.message : 'Das hat nicht geklappt — bitte noch einmal versuchen.');
      })
      .then(function () { btnOn.disabled = false; });
  });

  btnOff.addEventListener('click', function () {
    if (!reg) return;
    btnOff.disabled = true;
    reg.pushManager.getSubscription().then(function (sub) {
      if (!sub) return null;
      return senden('./push', 'DELETE', { endpoint: sub.endpoint })
        .catch(function () {})
        .then(function () { return sub.unsubscribe(); });
    }).then(function () { vergessen(); zeige(null); say('Ausgeschaltet.'); }).catch(function () { say('Abmelden hat nicht geklappt.'); })
      .then(function () { btnOff.disabled = false; });
  });
})();
