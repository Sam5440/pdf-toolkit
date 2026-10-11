// 生成 PWA 应用图标（public/icons/*.png）：真实 Chromium 渲染品牌图样后截图
// 用法: node scripts/gen-pwa-icons.mjs   （产物已入库，仅在改版式后需要重跑）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'icons');
fs.mkdirSync(OUT, { recursive: true });

// 与 boot-logo/侧边栏 logo 同一图样：深色圆角方块 + 白色 PDF 字标
// maskable 变体：安全区（直径 80%）外留白，Android 圆形裁切不切字
const ICONS = [
  { file: 'pwa-192.png', size: 192, scale: 1 },
  { file: 'pwa-512.png', size: 512, scale: 1 },
  { file: 'pwa-maskable-512.png', size: 512, scale: 0.62 },
  { file: 'pwa-180.png', size: 180, scale: 1 },
];

const html = (size, scale) => `<!doctype html><html><head><style>
  html, body { margin: 0; }
  .bg {
    width: ${size}px; height: ${size}px; background: #18181b;
    display: flex; align-items: center; justify-content: center;
  }
  .logo {
    color: #ffffff; font-weight: 800; letter-spacing: ${(size * scale * 0.5) / 19 / 20}px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", Arial, sans-serif;
    font-size: ${Math.round(size * scale * (19 / 64))}px;
  }
</style></head><body><div class="bg"><span class="logo">PDF</span></div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const { file, size, scale } of ICONS) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(html(size, scale));
  await page.screenshot({ path: path.join(OUT, file) });
  console.log('icon:', file, `${size}x${size}`);
}
await browser.close();
