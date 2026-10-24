// 图片拼接 e2e：双图上传 → 横向拼接（IHDR 尺寸 = 布局精确值）→ 下载 PNG；预览/列表 UI + 错误链路。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload, ensureFixtures } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test.describe('图片拼接', () => {
  test('red+blue 横向拼接 → 504×160 PNG（blue 等高缩到 160）', async ({ page }) => {
    await openTool(page, 'img-stitch');
    await upload(page, ['red.png', 'blue.png']);
    // 图片顺序列表两行；预览画布出现
    await expect(page.locator('[data-stitch-preview] canvas')).toBeVisible();
    // 横向（默认）+ 统一尺寸（默认）+ 间距 8：240 + 8 + 256 = 504 × 160
    await page.getByRole('button', { name: '生成拼接图' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'img-stitch-h.png');
    const buf = fs.readFileSync(png);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.readUInt32BE(16)).toBe(504);
    expect(buf.readUInt32BE(20)).toBe(160);
  });

  test('网格拼图 2 列：画布 = 2×(240+160) + 列间距', async ({ page }) => {
    await openTool(page, 'img-stitch');
    await upload(page, ['red.png', 'blue.png']);
    await page.locator('[data-stitch-dir]').selectOption('grid');
    await expect(page.locator('[data-stitch-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '生成拼接图' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'img-stitch-grid.png');
    const buf = fs.readFileSync(png);
    // 网格 uniform：cell=240×160，2 列 gap 8 → 488 × 160
    expect(buf.readUInt32BE(16)).toBe(488);
    expect(buf.readUInt32BE(20)).toBe(160);
  });

  test('错误链路：仅 1 张图点击 → 提示且无产物', async ({ page }) => {
    await openTool(page, 'img-stitch');
    await upload(page, ['red.png']);
    await page.getByRole('button', { name: '生成拼接图' }).click();
    await expect(page.locator('.toast-error', { hasText: '至少选择 2 张图片' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });

  test('排序联动：下移后预览顺序变化（第二行可再生成）', async ({ page }) => {
    await openTool(page, 'img-stitch');
    await upload(page, ['red.png', 'blue.png']);
    await page.getByRole('button', { name: '下移 red.png' }).click();
    // 交换后 blue 在前：blue 等宽基准（横向仍以第一张高为基准=200）
    await expect(page.locator('[data-stitch-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '生成拼接图' }).click();
    const png = await saveDownload(page, '下载', 'img-stitch-swap.png');
    const buf = fs.readFileSync(png);
    // blue 在前：基准高 200 → red 缩到 240*200/160=300 宽；320 + 8 + 300 = 628 × 200
    expect(buf.readUInt32BE(16)).toBe(628);
    expect(buf.readUInt32BE(20)).toBe(200);
  });
});
