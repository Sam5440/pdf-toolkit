import { test, expect } from '@playwright/test';
import { ensureFixtures, openTool, upload } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test('转换后切换类型不保留旧结果，历史复原保留 JPEG 与页码', async ({ page }) => {
  await openTool(page, 'convert');
  await upload(page, ['multi3.pdf']);
  await page.getByLabel('图片格式').selectOption('jpeg');
  await page.getByLabel('页范围').fill('2');
  await page.getByLabel('DPI（72-600）').fill('98');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '开始转换' }).click();
  const name = (await download).suggestedFilename();
  expect(name).toMatch(/\.jpg$/);
  await expect(page.locator('.result-artifact .ra-name')).toHaveText(name);
  await expect(page.getByText('已自动存入历史')).toBeVisible();
  await page.getByLabel('目标格式').selectOption('docx');
  await expect(page.locator('.result-artifact')).toHaveCount(0, { timeout: 1500 });
  await expect(page.locator('.ws-main [data-pc-stage]')).toHaveCount(0);
  await page.getByRole('button', { name: '历史', exact: true }).click();
  await page.getByRole('button', { name: '一键复原任务：格式转换' }).click();
  await expect(page.getByLabel('图片格式')).toHaveValue('jpeg');
  await expect(page.getByLabel('页范围')).toHaveValue('2');
  await expect(page.getByLabel('DPI（72-600）')).toHaveValue('98');
});

test('混合上传自动跳过不兼容文件，转换名与实际下载一致', async ({ page }) => {
  await openTool(page, 'convert');
  await upload(page, ['alpha.png', 'sample.txt']);
  await expect(page.getByLabel('源格式')).toHaveValue('image', { timeout: 1500 });
  await expect(page.locator('.file-list .t-name')).toHaveText(['alpha.png']);
  await page.getByLabel('目标格式').selectOption('pdf');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '开始转换' }).click();
  const name = (await download).suggestedFilename();
  expect(name).toMatch(/^alpha-.*\.pdf$/);
  await expect(page.locator('.result-artifact .ra-name')).toHaveText(name);
  await expect(page.locator('.tray-rail .ti-name', { hasText: name })).toHaveCount(1);
});
