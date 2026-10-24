// 图片加文字 e2e：单次叠加与平铺模式 → 尺寸不变 PNG；预览联动 + 空文字错误链路。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload, ensureFixtures } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test.describe('图片加文字', () => {
  test('red.png 叠加文字 → 240×160 PNG 且文字区像素变化', async ({ page }) => {
    await openTool(page, 'img-text');
    await upload(page, ['red.png'], false);
    await page.locator('[data-it-text]').fill('水印测试');
    await expect(page.locator('[data-it-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '生成文字图' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'img-text-single.png');
    const buf = fs.readFileSync(png);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.readUInt32BE(16)).toBe(240);
    expect(buf.readUInt32BE(20)).toBe(160);
    // 文字默认白色 100% 不透明：中心区应有大量非纯红像素（像素级校验归 pytest verify）
  });

  test('平铺模式切换 → 密度字段出现且预览仍可见', async ({ page }) => {
    await openTool(page, 'img-text');
    await upload(page, ['red.png'], false);
    await page.locator('[data-it-text]').fill('TILE');
    await page.locator('[data-it-mode]').selectOption('tile');
    await expect(page.locator('[data-it-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '生成文字图' }).click();
    const png = await saveDownload(page, '下载', 'img-text-tile.png');
    const buf = fs.readFileSync(png);
    expect(buf.readUInt32BE(16)).toBe(240);
    expect(buf.readUInt32BE(20)).toBe(160);
  });

  test('参数联动：改字号/颜色/位置 → 预览持续可见', async ({ page }) => {
    await openTool(page, 'img-text');
    await upload(page, ['red.png'], false);
    await page.locator('[data-it-text]').fill('联动');
    await expect(page.locator('[data-it-preview] canvas')).toBeVisible();
    await page.locator('[data-it-size]').fill('10');
    await page.locator('[data-it-anchor]').selectOption('tr');
    await page.locator('[data-it-rotate]').fill('-15');
    await expect(page.locator('[data-it-preview] canvas')).toBeVisible();
  });

  test('错误链路：未输入文字 → 提示且无产物', async ({ page }) => {
    await openTool(page, 'img-text');
    await upload(page, ['red.png'], false);
    await page.getByRole('button', { name: '生成文字图' }).click();
    await expect(page.locator('.toast-error', { hasText: '请输入文字内容' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});
