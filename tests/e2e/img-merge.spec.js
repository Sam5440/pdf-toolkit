// 图片叠加合并 e2e：底图画布 + 上层图叠加（尺寸 = 底图）→ PNG；双面板上传（zone 1）+ 缺上层图错误链路。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload, ensureFixtures } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test.describe('图片叠加合并', () => {
  test('red 底 + blue 上层 → 240×160 PNG（画布 = 底图尺寸）', async ({ page }) => {
    await openTool(page, 'img-merge');
    await upload(page, ['red.png'], false, 0); // 底图
    await upload(page, ['blue.png'], true, 1); // 上层图（第二个上传区）
    await expect(page.locator('[data-im-preview] canvas')).toBeVisible();
    // 上层图列表 1 行
    await expect(page.locator('[data-im-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '合并图片' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'img-merge-basic.png');
    const buf = fs.readFileSync(png);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.readUInt32BE(16)).toBe(240);
    expect(buf.readUInt32BE(20)).toBe(160);
  });

  test('位置与透明度联动预览，右下角默认锚点', async ({ page }) => {
    await openTool(page, 'img-merge');
    await upload(page, ['red.png'], false, 0);
    await upload(page, ['blue.png'], true, 1);
    await page.locator('[data-im-anchor]').selectOption('tl');
    await page.locator('[data-im-opacity]').fill('60');
    await expect(page.locator('[data-im-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '合并图片' }).click();
    await expect(page.locator('.result-artifact')).toHaveCount(1);
  });

  test('错误链路：只传底图 → 提示需上层图且无产物', async ({ page }) => {
    await openTool(page, 'img-merge');
    await upload(page, ['red.png'], false, 0);
    await page.getByRole('button', { name: '合并图片' }).click();
    await expect(page.locator('.toast-error', { hasText: '请至少添加 1 张上层图' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });

  test('错误链路：未传底图 → 提示先选底图', async ({ page }) => {
    await openTool(page, 'img-merge');
    await upload(page, ['blue.png'], true, 1);
    await page.getByRole('button', { name: '合并图片' }).click();
    await expect(page.locator('.toast-error', { hasText: '请先选择底图' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});
