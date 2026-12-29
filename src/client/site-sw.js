/* Handball-Microsite: Push-Empfang, Offline-Rückfall für die Seite. */
var CACHE = 'handball-site-v1';
var CACHEBAR = ['site.css', 'app.js', 'theme.js', 'logo.png', 'logo-192.png', 'fonts/'];
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (namen) {
    return Promise.all(namen.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var scope = self.registration.scope;
  if (req.url.indexOf(scope) !== 0) return;
  // Die Vorschau geht nie in den Speicher — sonst stünde sie offline in der normalen Seite.
  if (req.url.indexOf('vorab=') >= 0) return;
  var rel = req.url.slice(scope.length).split('?')[0].split('#')[0];
  var seite = req.mode === 'navigate' && rel === '';
  var statisch = CACHEBAR.some(function (p) { return rel.indexOf(p) === 0; });
  if (!seite && !statisch) return;
  event.respondWith(fetch(req).then(function (res) {
    if (res && res.ok) {
      var kopie = res.clone();
      // Ältere Fassungen (anderer ?v=) vorher entfernen, sonst wächst der Speicher mit jedem Update.
      caches.open(CACHE).then(function (c) {
        var schluessel = seite ? scope : req;
        return c.delete(schluessel, { ignoreSearch: true }).then(function () { return c.put(schluessel, kopie); });
      }).catch(function () {});
    }
    return res;
  }).catch(function () {
    return caches.match(seite ? scope : req, { ignoreSearch: !seite }).then(function (hit) { return hit || Response.error(); });
  }));
});
self.addEventListener('push', function (event) {
  var payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) { payload = { title: 'Handball', body: event.data ? event.data.text() : '' }; }
  var scope = self.registration.scope;
  var options = {
    body: payload.body || '',
    icon: new URL('logo.png', scope).href,
    badge: new URL('logo.png', scope).href,
    tag: payload.tag || 'handball',
    renotify: !!payload.renotify,
    data: { url: payload.url ? new URL(payload.url, scope).href : scope }
  };
  if (payload.image) options.image = new URL(payload.image, scope).href;
  if (payload.vibrate) options.vibrate = payload.vibrate;
  event.waitUntil(self.registration.showNotification(payload.title || 'Handball', options));
});
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var neu = function () { return self.clients.openWindow(url); };
    for (var j = 0; j < list.length; j++) {
      if (list[j].url === url && 'focus' in list[j]) return list[j].focus();
    }
    for (var i = 0; i < list.length; i++) {
      var fenster = list[i];
      if (fenster.url.indexOf(self.registration.scope) === 0 && 'focus' in fenster) {
        // navigate() lehnt ab, wenn das Fenster einem anderen Service Worker gehört.
        return fenster.navigate(url).then(function (ziel) { return (ziel || fenster).focus(); }, neu);
      }
    }
    return neu();
  }));
});
