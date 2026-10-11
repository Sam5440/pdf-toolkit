/* PDF 万能工具箱 Service Worker — 离线可用（PWA）。
 * 本文件是「模板」（src/sw.js）：构建时 vite.config.js pwaPlugin 把其中的
 * BUILD_ID 占位符替换为 commit+日期 写入 dist/sw.js —— 每次部署 sw.js 字节必变，
 * 浏览器自动更新 SW，activate 时清理旧版本缓存。手动改动本文件无需手动升版本号。
 *
 * 接管范围（仅同源 GET；跨域/非 GET/Range 分段请求一律直通不缓存）：
 *  - 页面导航：network-first，断网回退缓存的壳（index.html，SPA hash 路由恒为 /）
 *  - /assets/*：cache-first —— 构建产物文件名带 hash、内容不可变
 *  - /fonts/ /tessdata/ /pdfjs/*：cache-first 运行时缓存 —— 内置中文字体、OCR
 *    训练数据、pdf.js 资源（cmaps/standard_fonts），体积大、按需加载，用过的
 *    工具断网后仍可用；首次访问不在预缓存内（体积考量），走运行时缓存
 *  - /engines/*：直通 —— pandoc/typst wasm 由 src/core/asset-cache.js 持久化到
 *    Cache Storage（pdftoolkit-assets-v1），SW 若再缓存会双份占存储
 *  - changelog.json：network-first（每次构建都变），断网回退旧副本
 *  - 其余同源小文件（favicon、manifest、icons）：cache-first
 *
 * 预缓存清单 dist/sw-precache.json 由 pwaPlugin 生成（/ + assets 非 wasm 产物 +
 * 根部小文件，不含 engines/fonts/tessdata/pdfjs 大资产）。安装时同 URL 优先从
 * 旧版本缓存复制，避免每次部署重新下载全量预缓存。
 * 注意：路径判断假设站点部署在域名根路径（Vercel 现状），子路径部署需同步调整。
 */
const BUILD_ID = '__BUILD_ID__';
const VERSION = BUILD_ID.startsWith('__') ? 'dev' : BUILD_ID;
const SHELL_CACHE = `pdftk-${VERSION}-shell`;
const DATA_CACHE = `pdftk-${VERSION}-data`;
const PRECACHE_MANIFEST = 'sw-precache.json';
const NAV_FALLBACK = '/';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    let urls = [];
    try {
      const res = await fetch(PRECACHE_MANIFEST, { cache: 'no-store' });
      if (res.ok) urls = await res.json();
    } catch { /* 清单缺失按无预缓存处理，运行时缓存兜底 */ }
    // 壳必须成功（失败则安装失败，浏览器稍后重试）；其余单条失败容忍
    await cache.add(NAV_FALLBACK);
    const oldKeys = (await caches.keys()).filter((k) => k.startsWith('pdftk-') && k !== SHELL_CACHE);
    await Promise.all(urls.map(async (url) => {
      if (url === NAV_FALLBACK) return;
      // changelog.json 每次构建都变，跳过迁移强制下载新副本
      if (url !== '/changelog.json') {
        try {
          for (const key of oldKeys) {
            const hit = await (await caches.open(key)).match(url);
            if (hit) { await cache.put(url, hit); return; }
          }
        } catch { /* 迁移失败走网络下载 */ }
      }
      try { await cache.add(url); } catch { /* 单条失败不阻断安装 */ }
    }));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('pdftk-') && k !== SHELL_CACHE && k !== DATA_CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
    // 重资产（字体/引擎/tessdata 合计 >100MB）申请持久化，降低被配额逐出的概率
    try { await navigator.storage.persist(); } catch { /* 不支持则忽略 */ }
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.headers.has('range')) return; // pdf.js 分段请求：206 不可写入 Cache API，直通
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, SHELL_CACHE, NAV_FALLBACK));
    return;
  }
  const p = url.pathname;
  if (p.startsWith('/engines/')) return; // asset-cache.js 负责，直通避免双份存储
  if (p === '/changelog.json') {
    event.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }
  if (p.startsWith('/assets/')) {
    event.respondWith(cacheFirst(req, SHELL_CACHE));
    return;
  }
  if (p.startsWith('/fonts/') || p.startsWith('/tessdata/') || p.startsWith('/pdfjs/')) {
    event.respondWith(cacheFirst(req, DATA_CACHE, false));
    return;
  }
  event.respondWith(cacheFirst(req, SHELL_CACHE));
});

/** 只缓存同源 200 完整响应（basic；206/304/ opaque 拒绝入缓存） */
function shouldCache(res) {
  return res && res.status === 200 && res.type === 'basic';
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (shouldCache(res)) cache.put(req, res.clone()).catch(() => { /* 配额/隐私模式 */ });
    return res;
  } catch (err) {
    // 新版本缓存未命中时回退任意旧版本缓存：部署后断网场景下，
    // 旧字体/旧资产好过功能不可用
    const stale = await staleFromOldCaches(req, cacheName);
    if (stale) return stale;
    throw err;
  }
}

async function networkFirst(req, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (shouldCache(res)) cache.put(req, res.clone()).catch(() => { /* 同上 */ });
    return res;
  } catch (err) {
    const cached = (await cache.match(req))
      || (fallbackUrl ? await cache.match(fallbackUrl) : null);
    if (cached) return cached;
    throw err;
  }
}

async function staleFromOldCaches(req, currentCache) {
  try {
    const keys = await caches.keys();
    for (const key of keys) {
      if (!key.startsWith('pdftk-') || key === currentCache) continue;
      const hit = await (await caches.open(key)).match(req);
      if (hit) return hit;
    }
  } catch { /* 忽略 */ }
  return null;
}
