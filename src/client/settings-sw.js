self.addEventListener('push', function (ev) {
  var d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch (e) { d = {}; }
  ev.waitUntil(self.registration.showNotification(d.title || 'Handballteck', { body: d.body || '', tag: d.tag || 'settings-test' }));
});
