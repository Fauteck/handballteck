try { var t = localStorage.getItem('handball-site-theme'); if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); } catch (e) {}
if (/[?&]kompakt=1(&|$)/.test(location.search)) document.documentElement.className += ' kompakt';
// Die Abfahrtstafel als Hallenmonitor (?monitor=1): große Schrift, nur die Tafel.
if (/[?&]monitor=1(&|$)/.test(location.search)) document.documentElement.className += ' monitor';
// UXA-2: Die Vereinsseite legt das Farbschema fest (?farbe=dunkel|hell); das schlägt Gerät und gespeicherte Wahl.
var farbe = /[?&]farbe=(dunkel|hell)(&|$)/.exec(location.search);
if (farbe) document.documentElement.setAttribute('data-theme', farbe[1] === 'dunkel' ? 'dark' : 'light');
