// 图片编辑簇 5 工具页截图目检：桌面 1280×900 + 手机 375×812（仿真触屏）
// 用法：确保 8137 在跑（python3 scripts/serve.py dist 8137）后 node scripts/imgedit-screenshots.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots', 'imgedit');
const URL = process.env.BASE_URL || 'http://127.0.0.1:8137';
const TOOLS = ['img-stitch', 'img-crop', 'img-edit', 'img-text', 'img-merge'];

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const setups = [
  { name: 'desktop', viewport: { width: 1280, height: 900 } },
  { name: 'mobile', viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
];
for (const s of setups) {
  const ctx = await browser.newContext(s);
  const page = await ctx.newPage();
  for (const id of TOOLS) {
    await page.goto(`${URL}/#/tool/${id}`);
    await page.waitForTimeout(700); // 等工具页渲染
    await page.screenshot({ path: path.join(OUT, `${id}-${s.name}.png`), fullPage: false });
    console.log(`✓ ${id}-${s.name}.png`);
  }
  await ctx.close();
}
await browser.close();
console.log(`输出目录：${OUT}`);
