// 图片调整 e2e：旋转 90 宽高互换（IHDR 精确断言）+ 滤镜预览联动 + 无文件错误链路。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload, ensureFixtures } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test.describe('图片调整', () => {
  test('photo_l 旋转 90° → 900×1200 PNG（宽高互换）', async ({ page }) => {
    await openTool(page, 'img-edit');
    await upload(page, ['photo_l.jpg']);
    await expect(page.locator('[data-ie-preview] canvas')).toBeVisible();
    await page.locator('[data-ie-rotate]').selectOption('90');
    await expect(page.locator('[data-ie-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '开始调整图片' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'img-edit-rot90.png');
    const buf = fs.readFileSync(png);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.readUInt32BE(16)).toBe(900);
    expect(buf.readUInt32BE(20)).toBe(1200);
  });

  test('滤镜与缩放联动预览，等比缩放 50% → 600×450', async ({ page }) => {
    await openTool(page, 'img-edit');
    await upload(page, ['photo_l.jpg']);
    await page.locator('[data-ie-brightness]').fill('130');
    await page.locator('[data-ie-scalemode]').selectOption('percent');
    await page.locator('[data-ie-scaleval]').fill('50');
    await expect(page.locator('[data-ie-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '开始调整图片' }).click();
    const png = await saveDownload(page, '下载', 'img-edit-half.png');
    const buf = fs.readFileSync(png);
    expect(buf.readUInt32BE(16)).toBe(600);
    expect(buf.readUInt32BE(20)).toBe(450);
  });

  test('批量多图 → 多产物 + ZIP 打包按钮出现', async ({ page }) => {
    await openTool(page, 'img-edit');
    await upload(page, ['red.png', 'blue.png']);
    await page.getByRole('button', { name: '开始调整图片' }).click();
    await expect(page.locator('.result-artifact')).toHaveCount(2);
    await expect(page.getByRole('button', { name: '打包下载 ZIP' })).toBeVisible();
  });

  test('错误链路：未选图片点击 → 提示且无产物', async ({ page }) => {
    await openTool(page, 'img-edit');
    await page.getByRole('button', { name: '开始调整图片' }).click();
    await expect(page.locator('.toast-error', { hasText: '请先选择图片' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});
