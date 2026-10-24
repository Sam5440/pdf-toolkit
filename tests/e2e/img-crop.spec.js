// 图片裁剪 e2e：上传 → 数值精调裁剪框（IHDR = 裁剪尺寸）→ 下载；比例收敛 UI + 纯色识边错误链路。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload, ensureFixtures } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test.describe('图片裁剪', () => {
  test('数值模式裁剪 red.png 左上 120×80 → 导出 120×80 PNG', async ({ page }) => {
    await openTool(page, 'img-crop');
    await upload(page, ['red.png'], false);
    await expect(page.locator('[data-ic-canvas]')).toBeVisible();
    await page.locator('[data-ic-x]').fill('60');
    await page.locator('[data-ic-y]').fill('40');
    await page.locator('[data-ic-w]').fill('120');
    await page.locator('[data-ic-h]').fill('80');
    await page.getByRole('button', { name: '裁剪并导出' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'img-crop-num.png');
    const buf = fs.readFileSync(png);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.readUInt32BE(16)).toBe(120);
    expect(buf.readUInt32BE(20)).toBe(80);
  });

  test('预设比例 1:1：当前框收敛为方框，导出宽高相等', async ({ page }) => {
    await openTool(page, 'img-crop');
    await upload(page, ['red.png'], false);
    await expect(page.locator('[data-ic-canvas]')).toBeVisible();
    // 全图 240×160 → 1:1 收敛为 158×158（图像内最大方框，留 1px 余量）
    await page.locator('[data-ic-ratio]').selectOption('1:1');
    await expect(page.locator('[data-ic-w]')).toHaveValue('158');
    await expect(page.locator('[data-ic-h]')).toHaveValue('158');
    await page.getByRole('button', { name: '裁剪并导出' }).click();
    const png = await saveDownload(page, '下载', 'img-crop-square.png');
    const buf = fs.readFileSync(png);
    expect(buf.readUInt32BE(16)).toBe(158);
    expect(buf.readUInt32BE(20)).toBe(158);
  });

  test('拖拽手柄：右下角内拖 → 裁剪框缩小且导出尺寸联动', async ({ page }) => {
    await openTool(page, 'img-crop');
    await upload(page, ['red.png'], false);
    const canvas = page.locator('[data-ic-canvas]');
    await expect(canvas).toBeVisible();
    // 显示画布 ≤720px；240×160 原图按 1:1 显示（k=1），拖右下角 (-60,0) → 框 180×160
    const box = await canvas.boundingBox();
    const corner = page.locator('[data-ic-corner="br"]');
    const cpos = await corner.boundingBox();
    await page.mouse.move(cpos.x + cpos.width / 2, cpos.y + cpos.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 60, box.y + box.height, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('[data-ic-w]')).toHaveValue('180');
    await page.getByRole('button', { name: '裁剪并导出' }).click();
    const png = await saveDownload(page, '下载', 'img-crop-drag.png');
    const buf = fs.readFileSync(png);
    expect(buf.readUInt32BE(16)).toBe(180);
  });

  test('错误链路：未上传图片点自动识别边框 → 提示先选图片且无产物', async ({ page }) => {
    await openTool(page, 'img-crop');
    await page.getByRole('button', { name: '自动识别边框' }).click();
    await expect(page.locator('.toast-error', { hasText: '请先选择图片' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});
