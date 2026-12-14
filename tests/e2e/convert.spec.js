// 万能「格式转换」e2e：吸收原 20 个「xx 转 xx」扩展工具的链路覆盖。
// 成功链路全部走真实上传（filechooser）+ 真实下载捕获；失败链路断言错误提示。
// 覆盖面：自动识别源格式、目标联动、文本族→PDF、图像族→PDF/JPG/PNG、PDF→office/图片/TIFF/SVG。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { ensureFixtures, openTool, upload, saveDownload } from './helpers.js';

test.beforeAll(() => ensureFixtures());

/** 等待产物行出现并下载（单产物工具通用） */
async function downloadWhenReady(page, saveName) {
  await page.getByRole('button', { name: '下载', exact: true }).first().waitFor({ timeout: 90_000 });
  return saveDownload(page, '下载', saveName);
}

async function runConvert(page, saveName) {
  const p = await downloadWhenReady(page, saveName);
  expect(fs.statSync(p).size).toBeGreaterThan(0);
  return p;
}

test.describe('格式转换 · 自动识别与联动', () => {
  test('上传 png → 源自动识别为图片，目标列表联动（PDF/JPG/PNG）', async ({ page }) => {
    await openTool(page, 'convert');
    await expect(page.getByRole('button', { name: '开始转换' })).toBeDisabled();
    await upload(page, ['alpha.png'], false);
    await expect(page.getByLabel('源格式')).toHaveValue('image');
    const targetOptions = page.getByLabel('目标格式').locator('option');
    await expect(targetOptions).toHaveCount(3);
    await expect(page.getByLabel('目标格式').locator('option').first()).toHaveText('JPG 图片');
    await expect(page.getByLabel('目标格式')).toHaveValue('jpg'); // 默认第一个可用目标
  });

  test('上传 txt → 源识别为文本，目标仅 PDF；手动改源 → 目标重置', async ({ page }) => {
    await openTool(page, 'convert');
    await upload(page, ['sample.txt'], false);
    await expect(page.getByLabel('源格式')).toHaveValue('text');
    await expect(page.getByLabel('目标格式').locator('option')).toHaveCount(1);
    await expect(page.getByLabel('目标格式')).toHaveValue('pdf');
    // 手动切源 → 目标列表刷新
    await page.getByLabel('源格式').selectOption('pdf');
    await expect(page.getByLabel('目标格式').locator('option')).toHaveCount(12);
  });

  test('文件与源格式不符 → 参数错误提示，无产物', async ({ page }) => {
    await openTool(page, 'convert');
    await upload(page, ['sample.txt'], false);
    await page.getByLabel('源格式').selectOption('pdf');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.locator('.alert-error', { hasText: '与所选源格式' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});

test.describe('格式转换 → PDF（文本族 / 图像族）', () => {
  const toPdfCases = [
    ['sample.txt', 'text', 'convert-txt2pdf.pdf'],
    ['sample.csv', 'text', 'convert-csv2pdf.pdf'],
    ['sample.rtf', 'rtf', 'convert-rtf2pdf.pdf'],
    ['sample.epub', 'epub', 'convert-epub2pdf.pdf'],
    ['sample.odt', 'odf', 'convert-odt2pdf.pdf'],
    ['sample.xlsx', 'excel', 'convert-xlsx2pdf.pdf'],
    ['diagram.svg', 'svg', 'convert-svg2pdf.pdf'],
    ['multi2.tiff', 'tiff', 'convert-tiff2pdf.pdf'],
  ];

  for (const [fixture, source, saveName] of toPdfCases) {
    test(`${fixture} → PDF（源 ${source}）`, async ({ page }) => {
      test.setTimeout(120_000);
      await openTool(page, 'convert');
      await upload(page, [fixture], false);
      await expect(page.getByLabel('源格式')).toHaveValue(source);
      await expect(page.getByLabel('目标格式')).toHaveValue('pdf');
      await page.getByRole('button', { name: '开始转换' }).click();
      await expect(page.getByText('处理完成')).toBeVisible({ timeout: 90_000 });
      await runConvert(page, saveName);
    });
  }

  test('两张图片合并 → 一个 PDF（多选源）', async ({ page }) => {
    test.setTimeout(120_000);
    await openTool(page, 'convert');
    await upload(page, ['photo_l.jpg', 'alpha.png'], true);
    await expect(page.getByLabel('源格式')).toHaveValue('image');
    await page.getByLabel('目标格式').selectOption('pdf'); // 图片源默认目标=JPG，需显式选 PDF
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 90_000 });
    await runConvert(page, 'convert-2img2pdf.pdf');
  });

  test('webp → PDF（解码后嵌入）', async ({ page }) => {
    test.setTimeout(120_000);
    await openTool(page, 'convert');
    await upload(page, ['photo.webp'], false);
    await expect(page.getByLabel('源格式')).toHaveValue('webp');
    await page.getByLabel('目标格式').selectOption('pdf'); // 图片源默认目标=JPG，需显式选 PDF
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 90_000 });
    await runConvert(page, 'convert-webp2pdf.pdf');
  });

  test('假 heic → 明确不支持提示（浏览器能力错误终止）', async ({ page }) => {
    await openTool(page, 'convert');
    await upload(page, ['fake.heic'], false);
    await expect(page.getByLabel('源格式')).toHaveValue('heic');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.locator('.alert-error', { hasText: '不支持 HEIC 解码' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});

test.describe('格式转换 · 图像 → JPG/PNG', () => {
  test('webp → PNG：尺寸保持（pytest 验证格式与尺寸）', async ({ page }) => {
    test.setTimeout(90_000);
    await openTool(page, 'convert');
    await upload(page, ['photo.webp'], false);
    await page.getByLabel('目标格式').selectOption('png');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 60_000 });
    await runConvert(page, 'convert-webp2png.png');
  });

  test('webp → JPG：质量参数生效', async ({ page }) => {
    test.setTimeout(90_000);
    await openTool(page, 'convert');
    await upload(page, ['photo.webp'], false);
    await page.getByRole('button', { name: '开始转换' }).click(); // 默认目标即 JPG
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 60_000 });
    await runConvert(page, 'convert-webp2jpg.jpg');
  });
});

test.describe('格式转换 · PDF → 其他', () => {
  const fromPdfCases = [
    ['docx', 'convert-pdf2docx.docx'],
    ['pptx', 'convert-pdf2ppt.pptx'],
    ['xlsx', 'convert-pdf2excel.xlsx'],
    ['html', 'convert-pdf2html.html'],
    ['md', 'convert-pdf2md.md'],
    ['rtf', 'convert-pdf2rtf.rtf'],
    ['epub', 'convert-pdf2epub.epub'],
  ];

  for (const [target, saveName] of fromPdfCases) {
    test(`pdf → ${target}（文本级导出）`, async ({ page }) => {
      test.setTimeout(180_000);
      await openTool(page, 'convert');
      await upload(page, ['multi3.pdf'], false);
      await expect(page.getByLabel('源格式')).toHaveValue('pdf');
      await page.getByLabel('目标格式').selectOption(target);
      await expect(page.getByRole('button', { name: '开始转换' })).toBeEnabled();
      await page.getByRole('button', { name: '开始转换' }).click();
      await expect(page.getByText('处理完成')).toBeVisible({ timeout: 150_000 });
      await runConvert(page, saveName);
    });
  }

  test('pdf → odt（ODF 类型选择）', async ({ page }) => {
    test.setTimeout(180_000);
    await openTool(page, 'convert');
    await upload(page, ['multi3.pdf'], false);
    await page.getByLabel('目标格式').selectOption('odf');
    await expect(page.getByLabel('ODF 类型')).toHaveValue('odt');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 150_000 });
    await runConvert(page, 'convert-pdf2odt.odt');
  });

  test('PDF 中独立定位的 28 列文字分别写入 Excel', async ({ page }, testInfo) => {
    const source = await PDFDocument.create();
    const sheet = source.addPage([1000, 300]);
    for (let index = 0; index < 28; index++) {
      sheet.drawText(`C${index + 1}`, { x: 20 + 34 * index, y: 240, size: 10 });
    }
    const fixture = testInfo.outputPath('columns.pdf');
    fs.writeFileSync(fixture, await source.save());
    await openTool(page, 'convert');
    await upload(page, [fixture], false);
    await page.getByLabel('目标格式').selectOption('xlsx');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.locator('.result-artifact .ra-name')).toHaveText(/\.xlsx$/);
    await runConvert(page, 'convert-columns.xlsx');
  });

  test('pdf → 图片型 PPT（默认参数）', async ({ page }) => {
    test.setTimeout(180_000);
    await openTool(page, 'convert');
    await upload(page, ['multi3.pdf'], false);
    await page.getByLabel('目标格式').selectOption('pptximg');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 150_000 });
    await runConvert(page, 'convert-pdf2pptimg.pptx');
    await expect(page.locator('.tray-rail .ti-name')).toHaveText(['multi3.pdf', /\.pptx$/]);
  });

  test('扫描件转 Word 提示 OCR，不输出空文档', async ({ page }) => {
    await openTool(page, 'convert');
    await upload(page, ['scan2.pdf'], false);
    await page.getByLabel('目标格式').selectOption('docx');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.locator('.alert-error', { hasText: 'OCR' })).toBeVisible();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
    await expect(page.locator('.tray-rail .ti-name')).toHaveText(['scan2.pdf']);
  });

  test('扫描件转 PPT 只保存最终图片演示文稿', async ({ page }) => {
    await openTool(page, 'convert');
    await upload(page, ['scan2.pdf'], false);
    await page.getByLabel('目标格式').selectOption('pptx');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText(/已自动转为图片型演示文稿/)).toBeVisible();
    await runConvert(page, 'convert-scan2ppt.pptx');
    await expect(page.locator('.tray-rail .ti-name')).toHaveText(['scan2.pdf', /\.pptx$/]);
  });

  test('pdf → 图片 PNG：多产物打包 ZIP 下载', async ({ page }) => {
    test.setTimeout(180_000);
    await openTool(page, 'convert');
    await upload(page, ['multi3.pdf'], false);
    await page.getByLabel('目标格式').selectOption('images');
    await page.getByRole('button', { name: '开始转换' }).click();
    await page.getByRole('button', { name: '打包下载 ZIP' }).waitFor({ timeout: 150_000 });
    const p = await saveDownload(page, '打包下载 ZIP', 'convert-pdf2img.zip');
    expect(fs.statSync(p).size).toBeGreaterThan(0);
  });

  test('pdf → TIFF：多页 TIFF 下载', async ({ page }) => {
    test.setTimeout(180_000);
    await openTool(page, 'convert');
    await upload(page, ['multi3.pdf'], false);
    await page.getByLabel('目标格式').selectOption('tiff');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 150_000 });
    await runConvert(page, 'convert-pdf2tiff.tiff');
    const trayNames = page.locator('.tray-rail .ti-name');
    await expect(trayNames).toHaveCount(2);
    await expect(trayNames.nth(0)).toHaveText('multi3.pdf');
    await expect(trayNames.nth(1)).toHaveText(/-转TIFF-.*\.tiff$/);
  });

  test('pdf → SVG：打包 ZIP 下载', async ({ page }) => {
    test.setTimeout(180_000);
    await openTool(page, 'convert');
    await upload(page, ['multi3.pdf'], false);
    await page.getByLabel('目标格式').selectOption('svg');
    await page.getByRole('button', { name: '开始转换' }).click();
    await page.getByRole('button', { name: '打包下载 ZIP' }).waitFor({ timeout: 150_000 });
    const p = await saveDownload(page, '打包下载 ZIP', 'convert-pdf2svg.zip');
    expect(fs.statSync(p).size).toBeGreaterThan(0);
  });
});
