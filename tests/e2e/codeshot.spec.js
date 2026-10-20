// 代码截图 e2e：编辑 → 实时预览 → PNG/SVG 下载链路 + 参数错误提示 + 文件导入联动
// PNG 产物校验读 IHDR 头（宽高为画布布局值），SVG 产物直接断言文本结构。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openTool, saveDownload, ARTIFACTS } from './helpers.js';

const CODE = [
  'def greet(name):',
  '    return f"Hello, {name}!"',
  '',
  'print(greet("codeshot"))  # 注释',
].join('\n');

async function fillCode(page, text) {
  await page.locator('[data-codeshot-code]').fill(text);
}

test.describe('代码截图', () => {
  test('编辑代码 → 实时预览 → 生成 PNG → 下载产物为合法 PNG', async ({ page }) => {
    await openTool(page, 'codeshot');
    await fillCode(page, CODE);
    await expect(page.locator('[data-codeshot-preview] canvas')).toBeVisible();
    // 行高亮带生效：预览持续可见
    await page.locator('[data-codeshot-hl]').fill('1,3');
    await expect(page.locator('[data-codeshot-preview] canvas')).toBeVisible();
    // 关行号 → 预览重绘仍可见
    await page.getByRole('checkbox', { name: '显示行号' }).uncheck();
    await expect(page.locator('[data-codeshot-preview] canvas')).toBeVisible();

    await page.getByRole('button', { name: '生成 PNG 图片' }).click();
    const row = page.locator('.result-artifact', { hasText: '.png' });
    await expect(row).toHaveCount(1);
    const png = await saveDownload(page, '下载', 'codeshot-sample.png');
    const buf = fs.readFileSync(png);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // PNG IHDR：宽高均为正且合理（外边距 48×2 + 卡片）
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    expect(w).toBeGreaterThan(200);
    expect(h).toBeGreaterThan(80);
  });

  test('导出 SVG → 下载产物为含 tspan 的矢量文本', async ({ page }) => {
    await openTool(page, 'codeshot');
    await fillCode(page, CODE);
    await page.getByRole('button', { name: '导出 SVG 图片' }).click();
    const row = page.locator('.result-artifact', { hasText: '.svg' });
    await expect(row).toHaveCount(1);
    const svg = await saveDownload(page, '下载', 'codeshot-sample.svg');
    const text = fs.readFileSync(svg, 'utf8');
    expect(text.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(text).toContain('<tspan');
    expect(text).toContain('greet');
  });

  test('参数错误链路：空代码与非法行号均有提示且无产物', async ({ page }) => {
    await openTool(page, 'codeshot');
    await fillCode(page, '');
    await page.getByRole('button', { name: '生成 PNG 图片' }).click();
    await expect(page.locator('.toast-error', { hasText: '请输入源代码' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);

    await fillCode(page, CODE);
    await page.locator('[data-codeshot-hl]').fill('5-2');
    await page.getByRole('button', { name: '生成 PNG 图片' }).click();
    await expect(page.locator('.toast-error', { hasText: '起止颠倒' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });

  test('从文件导入：真实 filechooser → 标题/语言自动联动 → 可生成', async ({ page }) => {
    await openTool(page, 'codeshot');
    const samplePath = path.join(ARTIFACTS, 'codeshot-import-sample.py');
    fs.writeFileSync(samplePath, CODE + '\n', 'utf8');
    const fcP = page.waitForEvent('filechooser');
    await page.locator('[data-codeshot-import]').click();
    await (await fcP).setFiles([samplePath]);
    await expect(page.locator('[data-codeshot-title]')).toHaveValue('codeshot-import-sample.py');
    await expect(page.locator('[data-codeshot-lang]')).toHaveValue('python');
    await expect(page.locator('[data-codeshot-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '生成 PNG 图片' }).click();
    const row = page.locator('.result-artifact', { hasText: 'codeshot-import-sample.png' });
    await expect(row).toHaveCount(1);
  });
});
