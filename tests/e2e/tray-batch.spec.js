import { test, expect } from '@playwright/test';
import { ensureFixtures, openTool, upload, ARTIFACTS } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test('暂存区重名文件夹打包后保留全部文件，重命名不留下旧目录', async ({ page }) => {
  await openTool(page, 'convert');
  await upload(page, ['multi3.pdf']);
  await page.getByLabel('DPI（72-600）').fill('72');
  const automatic = page.waitForEvent('download');
  await page.getByRole('button', { name: '开始转换' }).click();
  await (await automatic).saveAs(`${ARTIFACTS}/batch-original.zip`);
  const rows = page.locator('.tray-folder-sec [data-tray-item]');
  await expect(rows).toHaveCount(3);
  const names = ['页面.png', '页面.png', '页面(2).png'];
  for (const [index, name] of names.entries()) {
    const row = rows.nth(index);
    await row.hover();
    await row.getByRole('button', { name: /^重命名文件 / }).click();
    const input = row.getByRole('textbox', { name: /^重命名文件 / });
    await input.fill(name);
    await input.press('Enter');
  }
  const folder = page.locator('[data-tray-folder]').first();
  await folder.hover();
  await folder.getByRole('button', { name: /^重命名文件夹 / }).click();
  const rename = folder.getByRole('textbox');
  await rename.fill('图片归档');
  await rename.press('Enter');
  await folder.hover();
  const download = page.waitForEvent('download', { timeout: 5000 });
  await folder.getByRole('button', { name: '打包下载文件夹 图片归档' }).click();
  const archive = await download;
  expect(archive.suggestedFilename()).toBe('图片归档.zip');
  await archive.saveAs(`${ARTIFACTS}/batch-renamed.zip`);
  await page.reload();
  await expect(page.locator('[data-tray-folder]')).toHaveCount(1);
  await expect(folder).toHaveAttribute('data-tray-folder', '图片归档');
});
