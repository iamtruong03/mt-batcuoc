// Service worker của MT BắtCuốc: nhận thông báo đẩy và xử lý nút bấm trên thông báo.
'use strict';

var ICON = '/logo.svg';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data.json(); } catch (e) { /* tin không có nội dung */ }
  event.waitUntil(self.registration.showNotification(d.title || 'MT BắtCuốc', {
    body: d.body || '',
    tag: d.id || 'mt-batcuoc',
    renotify: true,
    icon: ICON,
    badge: ICON,
    data: d,
    requireInteraction: !!d.pending,
    vibrate: [200, 100, 200],
    actions: d.pending
      ? [{ action: 'accept', title: 'NHẬN CUỐC' }, { action: 'skip', title: 'Bỏ qua' }]
      : []
  }));
});

function openApp() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('/');
  });
}

self.addEventListener('notificationclick', function (event) {
  var d = event.notification.data || {};
  var action = event.action;
  event.notification.close();

  if ((action !== 'accept' && action !== 'skip') || !d.id) {
    event.waitUntil(openApp());
    return;
  }

  function result(title, body) {
    return self.registration.showNotification(title, { body: body || '', tag: d.id, icon: ICON, badge: ICON });
  }

  event.waitUntil(
    fetch('/api/rides/' + encodeURIComponent(d.id) + '/' + action, { method: 'POST', credentials: 'same-origin' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (action === 'skip') return res.ok ? undefined : result('Chưa bỏ qua được', j.error);
          if (res.ok && j.ok) return result('Đã nhận cuốc', j.statusText);
          return result('Chưa nhận được cuốc', j.statusText || j.error);
        });
      })
      .catch(function () { return result('Chưa nhận được cuốc', 'Không kết nối được máy chủ.'); })
  );
});
