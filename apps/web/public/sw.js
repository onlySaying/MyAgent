// 노이·시안 서비스 워커: 휴대폰 푸시 알림만 다룬다(화면 파일을 캐시하지 않는다. 새 버전 확인은 update-check.ts가)
//   push: 서버가 보낸 알림을 띄운다. 지금 노이·시안 화면을 보고 있으면 띄우지 않는다(화면에 이미 보이니까)
//   notificationclick: 열려 있는 화면으로 가거나 새로 연다

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let d = {}
  try {
    d = event.data ? event.data.json() : {}
  } catch {
    d = { title: '노이·시안', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (list.some((c) => c.visibilityState === 'visible' && c.focused !== false)) return // 보고 있으면 생략
      return self.registration.showNotification(d.title || '노이·시안', {
        body: d.body || '',
        tag: d.tag,
        renotify: !!d.tag,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { url: d.url || '/' },
      })
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => 'focus' in c)
      return open ? open.focus() : self.clients.openWindow(url)
    }),
  )
})
