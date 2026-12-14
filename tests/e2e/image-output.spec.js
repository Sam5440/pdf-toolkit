import { test, expect } from '@playwright/test';
import { ensureFixtures, openTool, upload, saveDownload } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test('图片调整按比例缩放图像内容并保留透明度', async ({ page }) => {
  await openTool(page, 'img-edit');
  await upload(page, ['border.png', 'alpha.png']);
  await page.locator('[data-ie-scalemode]').selectOption('percent');
  await page.locator('[data-ie-scaleval]').fill('50');
  await page.getByRole('button', { name: '开始调整图片' }).click();
  await expect(page.locator('.result-artifact')).toHaveCount(2);
  await saveDownload(page, '打包下载 ZIP', 'img-edit-content.zip');
});

test('拼接 PNG 可选透明背景，切换 JPG 恢复背景色', async ({ page }) => {
  await openTool(page, 'img-stitch');
  await upload(page, ['alpha.png', 'red.png']);
  const transparent = page.getByRole('checkbox', { name: '透明背景' });
  await expect(transparent).toBeVisible({ timeout: 2000 });
  await transparent.check();
  await expect(page.locator('[data-stitch-bg]')).toBeHidden();
  await page.getByRole('button', { name: '生成拼接图' }).click();
  await saveDownload(page, '下载', 'img-stitch-transparent.png');
  await page.locator('[data-stitch-fmt]').selectOption('jpg');
  await expect(transparent).toBeHidden();
  await expect(page.locator('[data-stitch-quality]')).toBeVisible();
});

test('自动识别白边时忽略预览上的框和尺寸标注', async ({ page }) => {
  await openTool(page, 'img-crop');
  await upload(page, ['border.png']);
  await page.getByRole('button', { name: '自动识别边框' }).click();
  await expect(page.locator('[data-ic-w]')).toHaveValue('200', { timeout: 2000 });
  await expect(page.locator('[data-ic-h]')).toHaveValue('120');
  await page.getByRole('button', { name: '裁剪并导出' }).click();
  await saveDownload(page, '下载', 'img-crop-auto.png');
});

test('零宽裁剪框不能导出上一个框的图片', async ({ page }) => {
  await openTool(page, 'img-crop');
  await upload(page, ['border.png']);
  await page.locator('[data-ic-w]').fill('0');
  await expect(page.locator('[data-ic-go]')).toBeDisabled({ timeout: 2000 });
  await page.locator('[data-ic-w]').fill('120');
  await expect(page.locator('[data-ic-go]')).toBeEnabled();
});

for (const [tool, formatSelector, action] of [
  ['convert', null, '开始转换'],
  ['img-crop', '[data-ic-fmt]', '裁剪并导出'],
  ['img-text', '[data-it-fmt]', '生成文字图'],
  ['img-merge', '[data-im-fmt]', '合并图片'],
]) {
  test(`${tool} 导出 JPG 为透明区域添加白底`, async ({ page }) => {
    await openTool(page, tool);
    await upload(page, ['alpha.png']);
    if (tool === 'img-text') await page.locator('[data-it-text]').fill('TEST');
    if (tool === 'img-merge') await upload(page, ['blue.png'], true, 1);
    if (formatSelector) await page.locator(formatSelector).selectOption('jpg');
    else await page.getByLabel('目标格式').selectOption('jpg');
    await page.getByRole('button', { name: action }).click();
    await expect(page.locator('.result-artifact .ra-name')).toHaveText(/\.jpg$/i);
    await saveDownload(page, '下载', `${tool}-alpha.jpg`);
  });
}

test('图片合成 PDF 保持 EXIF 方向', async ({ page }) => {
  await openTool(page, 'images2pdf');
  await upload(page, ['oriented.jpg']);
  await page.getByRole('button', { name: '开始转换' }).click();
  await expect(page.getByText('转换完成')).toBeVisible();
  await saveDownload(page, '下载 PDF', 'photo-oriented.pdf');
});

test('图片合成 PDF 在 cover 模式下保留四边页边距', async ({ page }) => {
  await openTool(page, 'images2pdf');
  await upload(page, ['red.png']);
  await page.getByLabel('纸张', { exact: true }).selectOption('a4');
  await page.getByLabel('适应方式').selectOption('cover');
  await page.getByLabel('页边距（pt，仅固定纸张生效）').fill('24');
  await page.getByRole('button', { name: '开始转换' }).click();
  await expect(page.getByText('转换完成')).toBeVisible();
  await saveDownload(page, '下载 PDF', 'photo-margin.pdf');
});

test('图片合成 PDF 拦截超过纸张短边一半的页边距', async ({ page }) => {
  await openTool(page, 'images2pdf');
  await upload(page, ['blue.png']);
  await page.getByLabel('纸张', { exact: true }).selectOption('a5');
  await page.getByLabel('页边距（pt，仅固定纸张生效）').fill('240');
  await page.getByRole('button', { name: '开始转换' }).click();
  await expect(page.locator('.toast-error', { hasText: '页边距' })).toBeVisible({ timeout: 3000 });
  await expect(page.getByText('转换完成')).toHaveCount(0);
});

test('PDF 转图移除输入后清空页数并禁止导出旧文档', async ({ page }) => {
  await openTool(page, 'pdf2images');
  await upload(page, ['multi3.pdf']);
  await expect(page.getByText('全部 3 页')).toBeVisible();
  await page.locator('.file-list .t-x').click();
  await expect(page.getByText('全部 3 页')).toHaveCount(0, { timeout: 2000 });
  await expect(page.getByRole('button', { name: '开始转换' })).toBeDisabled();
});

test('格式转换中仅 JPEG 启用质量，超出 DPI 范围时提示', async ({ page }) => {
  await openTool(page, 'convert');
  await upload(page, ['multi3.pdf']);
  await page.getByLabel('目标格式').selectOption('images');
  await expect(page.getByLabel(/JPEG 质量/)).toBeHidden({ timeout: 2000 });
  await page.getByLabel('图片格式').selectOption('jpeg');
  await expect(page.getByLabel(/JPEG 质量/)).toBeVisible();
  await page.getByLabel('DPI（72-600）').fill('60');
  await page.getByRole('button', { name: '开始转换' }).click();
  await expect(page.locator('.alert-error', { hasText: '72-600' })).toBeVisible();
  await expect(page.locator('.result-artifact')).toHaveCount(0);
});
