// 最小Service Worker：アプリ本体（HTML/CSS/JS）だけをキャッシュする。
// カメラ映像やモデルファイルはキャッシュ対象にしない。
const CACHE = 'face-avatar-v3';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'niramekko.html', 'niramekko.js', 'manifest.webmanifest', 'icon.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
