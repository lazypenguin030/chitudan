/* =========================================================
   吃土單查詢：讓網頁可以離線打開（Service Worker）
   - 網頁本體：先試網路（最多等 3 秒），連不上就用存好的
     每次都向 GitHub 確認有沒有新版（不用瀏覽器暫存），所以一般重新整理就會拿到新版
   - 程式庫：存一次就一直用
   - 圖片：看過就存起來，之後直接用存好的
   改版時把 VERSION 改掉，舊的存檔就會自動清掉
   ========================================================= */
const VERSION = 'v6-2';
const SHELL_CACHE = `shell-${VERSION}`;
const LIB_CACHE = 'libs-v1';
const IMG_CACHE = 'images-v1';
const SHELL = ['./', './index.html', './style.css', './config.js', './data.js', './app.js', './excel.js', './manifest.json', './icon-192.png'];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js',
  'https://cdn.jsdelivr.net/npm/sortablejs@1.15.7/Sortable.min.js'
];
const IMG_LIMIT = 600;   // 圖片最多存 600 張，超過就刪最舊的

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
    const libs = await caches.open(LIB_CACHE);
    await Promise.all(LIBS.map(u => libs.match(u).then(hit => hit || libs.add(u)).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('shell-') && k !== SHELL_CACHE) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

const withTimeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(v => { clearTimeout(t); res(v); }, err => { clearTimeout(t); rej(err); }); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 網頁本體（同一個網站的檔案）
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        // no-cache：一定問伺服器有沒有新版（打開網頁的請求不能直接改設定，所以用網址重新發一次）
        const fresh = req.mode === 'navigate' ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(req, { cache: 'no-cache' });
        const res = await withTimeout(fetch(fresh), 3000);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
        return hit || Response.error();
      }
    })());
    return;
  }

  // 程式庫
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith((async () => {
      const cache = await caches.open(LIB_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // Supabase 上的圖片
  if (url.pathname.includes('/storage/v1/object/public/images/')) {
    e.respondWith((async () => {
      const cache = await caches.open(IMG_CACHE);
      const hit = await cache.match(req.url);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') {
          await cache.put(req.url, res.clone());
          trimImages(cache);
        }
        return res;
      } catch (err) { return Response.error(); }
    })());
  }
  // 其他（例如資料庫連線）不處理，交給網頁自己決定
});

async function trimImages(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - IMG_LIMIT; i++) await cache.delete(keys[i]);
}
