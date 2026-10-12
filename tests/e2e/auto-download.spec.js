// 任务产物自动下载 e2e：设置默认开启（任务结束即自动下载，无需点下载按钮；
// 单产物直接下载、多产物打包 ZIP）→ 设置关闭后不再自动下载、手动下载仍可用
import { test, expect } from '@playwright/test';
import { ensureFixtures, openTool, upload, saveDownload } from './helpers.js';

async function openSettings(page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(page.locator('.modal-box')).toBeVisible();
}

test.describe('任务产物自动下载', () => {
  test.beforeEach(() => ensureFixtures());

  test('默认开启：任务结束自动下载产物，无需点任何下载按钮', async ({ page }) => {
    await openTool(page, 'text');
    await upload(page, ['multi3.pdf'], false);
    const dlP = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: '开始提取' }).click();
    const dl = await dlP; // 事件由任务完成自动触发，而非手动点击
    expect(dl.suggestedFilename()).toMatch(/\.txt$/);
  });

  test('设置关闭：任务结束不再自动下载，手动下载仍可用，开关持久', async ({ page }) => {
    await openTool(page, 'text');
    // 先关掉开关再跑任务
    await openSettings(page);
    const cb = page.getByRole('checkbox', { name: /任务结束后自动下载/ });
    await expect(cb).toBeChecked(); // 默认开启
    await cb.uncheck();
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: /任务结束后自动下载/ })).not.toBeChecked();
    await page.keyboard.press('Escape');

    await openTool(page, 'text');
    await upload(page, ['multi3.pdf'], false);
    await page.getByRole('button', { name: '开始提取' }).click();
    await expect(page.getByRole('button', { name: '下载 TXT' })).toBeVisible({ timeout: 60_000 });
    // 结果已就绪：短窗口内不应出现任何自动下载
    const stray = await page.waitForEvent('download', { timeout: 4000 }).catch(() => null);
    expect(stray).toBeNull();
    // 手动下载按钮不受影响
    const saved = await saveDownload(page, '下载 TXT', 'auto-download-manual.txt');
    await expect.poll(() => import('node:fs').then((fs) => fs.existsSync(saved))).toBe(true);
  });

  test('多产物任务自动打包 ZIP（PDF 转图片 3 页）', async ({ page }) => {
    test.setTimeout(180_000);
    await openTool(page, 'pdf2images');
    await upload(page, ['multi3.pdf']);
    const dlP = page.waitForEvent('download', { timeout: 150_000 });
    await page.getByRole('button', { name: '开始转换' }).click();
    const dl = await dlP;
    expect(dl.suggestedFilename()).toBe('PDF 转图片 · multi3.zip');
  });
});
