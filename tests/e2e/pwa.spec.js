// PWA 主套件验证：Service Worker 安装接管、预缓存齐备、断网（网络仿真）整页重载可启动。
// 严格的进程级断网证明（服务真被杀掉）见 pwa-offline.spec.js；本测试还锁 manifest 挂载。
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

test('SW 安装接管 + 预缓存齐备 + 断网整页重载可启动', async ({ page, context }) => {
  await page.goto('/');
  await page.locator('a.side-link').first().waitFor();

  // SW 激活并接管页面（activate 中 clients.claim）
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });

  // 全量预缓存落盘：sw-precache.json 里每个 URL 都能从壳缓存命中
  const precacheUrls = await page.evaluate(async () => {
    const res = await fetch('sw-precache.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('sw-precache.json 缺失（构建 pwaPlugin 未生效）');
    return res.json();
  });
  expect(precacheUrls.includes('/')).toBe(true);
  await page.waitForFunction(async (urls) => {
    const keys = await caches.keys();
    const shell = keys.find((k) => k.startsWith('pdftk-') && k.endsWith('-shell'));
    if (!shell) return false;
    const c = await caches.open(shell);
    for (const u of urls) if (!(await c.match(u))) return false;
    return true;
  }, precacheUrls, { timeout: 60_000 });

  // manifest 已挂载且可解析
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  const manifest = await page.evaluate(async () => (await (await fetch('manifest.webmanifest')).json()));
  expect(manifest.name).toContain('PDF');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

  // 断网整页重载：导航与全部启动资产必须来自 SW 缓存
  await context.setOffline(true);
  try {
    await page.reload();
    await page.locator('a.side-link[href="#/tool/merge"]').waitFor({ timeout: 30_000 });
  } finally {
    await context.setOffline(false);
  }
});
