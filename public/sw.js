/*
 * Polaris 游乐场 · 大厅 Service Worker（作用域 /）
 *
 * 只接管大厅自己的页面与静态资源；/bluff/ 等游戏路径、/lobby-api/、旧版 /socket.io 一律不碰，
 * 直接走网络（各游戏在自己的子路径下注册自己的 Service Worker）。
 *
 * 这个文件同时替换掉「吹牛扑克还在根路径时」留在玩家浏览器里的旧 SW：
 * 激活时删除旧 SW 的缓存，旧页面会因 controllerchange 自动刷新一次，然后落到新地址。
 */
const VERSION = 'lobby-v1';
const SHELL = ['/', '/styles.css?v=1', '/app.js?v=1', '/manifest.webmanifest', '/favicon.svg', '/covers/bluff.svg', '/icons/icon-192.png'];
const LOBBY_ASSET = /^\/(styles\.css|app\.js|manifest\.webmanifest|favicon\.svg|games\.public\.json|covers\/|icons\/)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const scope = self.registration.scope; // https://域名/
    for (const name of await caches.keys()) {
      const oldLobby = name.startsWith('lobby-') && name !== VERSION;
      // 旧版吹牛扑克（根路径）的 workbox 缓存名以作用域结尾；/bluff/ 下的新缓存不会被误删
      const oldRootWorkbox = name.startsWith('workbox-') && name.endsWith(scope);
      if (oldLobby || oldRootWorkbox) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 大厅首页：网络优先，离线时用缓存
  if (req.mode === 'navigate') {
    if (url.pathname !== '/' && url.pathname !== '/index.html') return;
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(VERSION)).put('/', res.clone());
        return res;
      } catch {
        return (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // 大厅静态资源：先给缓存，后台更新
  if (LOBBY_ASSET.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(req);
      const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
      return hit || (await net) || Response.error();
    })());
  }
});
