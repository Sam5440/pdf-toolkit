// PWA 严格离线验证：自起 8097 静态服务 → 在线预热（SW 接管 + 全量预缓存）→
// 杀掉服务进程（进程级断网，非网络仿真）→ 整页重载 → 应用必须从 SW 缓存完整
// 启动，并用新上传的文件离线完成一次真实处理与下载。
// 运行前提：npx vite build（主配置 webServer 会自动构建；单跑本文件请先手动构建）。
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureFixtures, upload, saveDownload, ROOT } from './helpers.js';

test.use({ serviceWorkers: 'allow' });

const PORT = 8097;
const BASE = `http://127.0.0.1:${PORT}/`;
let server = null;

function stopServer() {
  if (server) { server.kill('SIGTERM'); server = null; }
}

test.afterEach(() => { stopServer(); });

test('进程级断网后整页重载：PWA 完整启动并离线完成真实处理', async ({ page }) => {
  test.setTimeout(300_000);
  ensureFixtures();
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist 缺失：先 npx vite build');
  }
  server = spawn('python3', ['scripts/serve.py', 'dist', String(PORT)], { cwd: ROOT, stdio: 'ignore' });

  // 等静态服务就绪（spawn 是异步的）
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    try { const r = await fetch(BASE); up = r.ok; } catch { await page.waitForTimeout(250); }
  }
  if (!up) throw new Error('本地静态服务 8097 启动失败');

  // 在线预热：SW 安装接管 + 全量预缓存落盘
  await page.goto(BASE);
  await page.locator('a.side-link').first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
  const precacheUrls = await page.evaluate(async () => {
    const res = await fetch('sw-precache.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('sw-precache.json 缺失（构建 pwaPlugin 未生效）');
    return res.json();
  });
  await page.waitForFunction(async (urls) => {
    const keys = await caches.keys();
    const shell = keys.find((k) => k.startsWith('pdftk-') && k.endsWith('-shell'));
    if (!shell) return false;
    const c = await caches.open(shell);
    for (const u of urls) if (!(await c.match(u))) return false;
    return true;
  }, precacheUrls, { timeout: 60_000 });

  // 进程级断网：杀掉静态服务器
  stopServer();
  await page.waitForTimeout(400);

  // 整页重载（真实断网）：应用必须从 SW 缓存完整启动
  await page.reload();
  await page.locator('a.side-link[href="#/tool/merge"]').waitFor({ timeout: 30_000 });

  // 断网完成真实处理 + 下载
  await page.locator('a.side-link[href="#/tool/merge"]').click();
  await page.waitForTimeout(250);
  await upload(page, ['multi3.pdf', 'multi3.pdf']);
  await page.getByRole('button', { name: '开始合并' }).click();
  const p = await saveDownload(page, '下载合并结果', 'pwa-offline-reload.pdf');
  expect(fs.statSync(p).size).toBeGreaterThan(0);

  // 防假绿：服务确实已死（任何网络请求都不可能成功）
  let alive = true;
  try { await fetch(BASE, { signal: AbortSignal.timeout(2000) }); } catch { alive = false; }
  expect(alive).toBe(false);
});
