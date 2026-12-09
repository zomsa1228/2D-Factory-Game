// サービスワーカー（オフライン用）。tools/make-sw.py が tools/sw.template.js から生成する。直接編集しない。
//
// - 初回に開いたとき、ゲームが読むファイルを全部キャッシュする（PRECACHE）。
// - 2回目以降もまずネットから取りに行き（最新版を優先）、取れたらキャッシュを更新する。
//   ネットにつながらないとき・応答が遅いときはキャッシュから返すので、オフラインでも遊べる。
// - セーブデータは localStorage にあり、このキャッシュとは関係ない（消えない）。
const VERSION = '__VERSION__';
const CACHE = `factory-game-${VERSION}`;
const NETWORK_TIMEOUT_MS = 4000;
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 1つ失敗しても残りは入れる（失敗した分は遊ぶ間に読み込んだときに入る）
    await Promise.all(PRECACHE.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch((err) => console.warn('[sw] キャッシュ失敗', url, err))
    ));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('factory-game-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  if (request.mode === 'navigate') return (await cache.match('./')) || cache.match('index.html');
  return undefined;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.searchParams.has('bench')) return; // ベンチマークの通信速度測定はキャッシュを通さない

  event.respondWith((async () => {
    const network = fetch(request).then(async (response) => {
      if (response && response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    });
    // 遅いときはキャッシュを先に返す（ネットの分は裏でキャッシュを更新する）
    const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, 'timeout'));
    try {
      const first = await Promise.race([network, timeout]);
      if (first !== 'timeout') return first;
      const cached = await fromCache(request);
      if (cached) { event.waitUntil(network.catch(() => {})); return cached; }
      return await network;
    } catch (err) {
      const cached = await fromCache(request);
      if (cached) return cached;
      throw err;
    }
  })());
});
