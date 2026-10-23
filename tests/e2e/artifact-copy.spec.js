// 产物「复制」按钮 e2e：PNG 一键写入系统剪贴板（Chromium 原生仅接受 image/png）；
// PDF 等类型浏览器拒绝写入时优雅降级 toast 引导下载，不留静默失败。
// 「分享」按钮（Web Share API）e2e：无头 Chromium 无系统分享面板，用 addInitScript
// mock navigator.canShare/share 验证按钮显隐、左右次序与转交的 File 内容。
import { test, expect } from '@playwright/test';
import { openTool, upload, ensureFixtures, FIXTURES } from './helpers.js';

test.beforeAll(() => ensureFixtures());

/** 无头环境 mock Web Share API：canShare 对带 files 的请求放行，share 记录到 window.__lastShare */
function mockWebShare(page) {
  return page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (d) => !!(d && Array.isArray(d.files) && d.files.length),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d) => { window.__lastShare = { files: [...d.files], title: d.title }; return Promise.resolve(); },
    });
  });
}

test.describe('产物复制按钮', () => {
  // 授予剪贴板读写权限（无头 Chromium 需显式授权，否则 write/read 被拒）
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('二维码 PNG：复制 → toast 成功 → 剪贴板读出 image/png', async ({ page }) => {
    await openTool(page, 'qrcode');
    await page.locator('[data-qr-text]').fill('https://example.com/copy-e2e-42');
    await page.getByRole('button', { name: '生成二维码' }).click();
    await expect(page.locator('[data-qr-preview] canvas')).toBeVisible();
    const row = page.locator('.result-artifact').first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: '复制' }).click();
    await expect(page.locator('.toast').filter({ hasText: '已复制到剪贴板' })).toBeVisible();
    const types = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      return items.flatMap((i) => [...i.types]);
    });
    expect(types).toContain('image/png');
  });

  test('图片转 PDF：复制 PDF → 浏览器拒绝 → toast 引导下载（优雅降级）', async ({ page }) => {
    await openTool(page, 'images2pdf');
    await upload(page, ['photo_l.jpg'], false);
    await page.getByRole('button', { name: '开始转换' }).click();
    // images2pdf 结果卡是自定义 kv+actions 布局（无 .result-artifact 行），直接定位复制按钮
    const cp = page.getByRole('button', { name: '复制' }).first();
    await expect(cp).toBeVisible({ timeout: 60_000 });
    await cp.click();
    await expect(page.locator('.toast-error')).toHaveText(/application\/pdf.*暂不支持复制/, { timeout: 5_000 });
    // 产物未被错误写入：剪贴板仍可正常用于 PNG（降级不污染剪贴板状态）
    await page.evaluate(() => navigator.clipboard.writeText('sentinel'));
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toBe('sentinel');
  });

  test('暂存区条目：复制 PNG 成功（详情视图入口旁的复制按钮）', async ({ page }) => {
    await page.goto('/');
    const rail = page.locator('.tray-rail');
    const chooserP = page.waitForEvent('filechooser');
    await rail.locator('[data-tray-upload]').click();
    (await chooserP).setFiles([`${FIXTURES}/alpha.png`]);
    await expect(rail.locator('[data-tray-item]')).toHaveCount(1);
    const item = rail.locator('[data-tray-item]').first();
    // 列表行动作条 hover 出现
    await item.hover();
    const cp = item.getByRole('button', { name: `复制文件 alpha.png` });
    await expect(cp).toBeVisible();
    await cp.click();
    // 上传时可能同时有「已添加…暂存区」toast，按文本过滤避免 strict 冲突
    await expect(page.locator('.toast').filter({ hasText: '已复制到剪贴板' })).toBeVisible();
    const types = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      return items.flatMap((i) => [...i.types]);
    });
    expect(types).toContain('image/png');
  });
});

test.describe('产物分享按钮（Web Share API）', () => {
  test('支持环境：分享按钮在复制左侧，点击经系统分享面板转交 File 并 toast', async ({ page }) => {
    await mockWebShare(page);
    await openTool(page, 'qrcode');
    await page.locator('[data-qr-text]').fill('https://example.com/share-e2e-7');
    await page.getByRole('button', { name: '生成二维码' }).click();
    const row = page.locator('.result-artifact').first();
    await expect(row).toBeVisible();
    // 分享在复制左侧
    const names = await page.evaluate(() => {
      const r = document.querySelector('.result-artifact');
      return [...r.querySelectorAll('button')].map((b) => b.textContent.trim() || b.getAttribute('aria-label'));
    });
    expect(names.indexOf('分享')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('分享')).toBeLessThan(names.indexOf('复制'));
    // 点击 → share({files:[File]})，类型/名称为产物本体
    await row.getByRole('button', { name: '分享' }).click();
    await expect(page.locator('.toast').filter({ hasText: '已通过系统分享面板发送' })).toBeVisible();
    const info = await page.evaluate(() => {
      const f = window.__lastShare?.files?.[0];
      return f ? { name: f.name, type: f.type, size: f.size, title: window.__lastShare.title } : null;
    });
    expect(info).toBeTruthy();
    expect(info.type).toBe('image/png');
    expect(info.name).toMatch(/\.png$/);
    expect(info.size).toBeGreaterThan(0);
  });

  test('不支持环境：分享按钮隐藏，复制按钮不受影响', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
    });
    await openTool(page, 'qrcode');
    await page.locator('[data-qr-text]').fill('https://example.com/share-e2e-off');
    await page.getByRole('button', { name: '生成二维码' }).click();
    const row = page.locator('.result-artifact').first();
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: '分享' })).toBeHidden();
    await expect(row.getByRole('button', { name: '复制' })).toBeVisible();
  });

  test('暂存区条目：hover 动作条含分享按钮，点击转交暂存文件', async ({ page }) => {
    await mockWebShare(page);
    await page.goto('/');
    const rail = page.locator('.tray-rail');
    const chooserP = page.waitForEvent('filechooser');
    await rail.locator('[data-tray-upload]').click();
    (await chooserP).setFiles([`${FIXTURES}/alpha.png`]);
    await expect(rail.locator('[data-tray-item]')).toHaveCount(1);
    const item = rail.locator('[data-tray-item]').first();
    await item.hover();
    const sh = item.getByRole('button', { name: '分享文件 alpha.png' });
    await expect(sh).toBeVisible();
    await sh.click();
    await expect(page.locator('.toast').filter({ hasText: '已通过系统分享面板发送' })).toBeVisible();
    const info = await page.evaluate(() => {
      const f = window.__lastShare?.files?.[0];
      return f ? { name: f.name, type: f.type } : null;
    });
    expect(info).toBeTruthy();
    expect(info.name).toBe('alpha.png');
  });
});
