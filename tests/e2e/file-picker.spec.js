import { test, expect } from '@playwright/test';
import path from 'node:path';
import { ensureFixtures, FIXTURES, openTool } from './helpers.js';

test.describe('Android-style delayed file picker', () => {
  test.use({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });

  test.beforeEach(async ({ page }) => {
    ensureFixtures();
    await openTool(page, 'merge');
  });

  test('still accepts files when the picker returns after 1.5 seconds', async ({ page }) => {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('.dropzone').click();
    const chooser = await chooserPromise;
    await page.waitForTimeout(1600);

    await chooser.setFiles(path.join(FIXTURES, 'multi3.pdf'));

    await expect(page.locator('.file-list')).toContainText('multi3.pdf');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('still accepts files after the browser regains focus while the picker stays open', async ({ page }) => {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('.dropzone').click();
    const chooser = await chooserPromise;

    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await page.waitForTimeout(600);

    await chooser.setFiles(path.join(FIXTURES, 'multi3.pdf'));

    await expect(page.locator('.file-list')).toContainText('multi3.pdf');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('cancelling the picker does not report it as blocked', async ({ page }) => {
    const session = await page.context().newCDPSession(page);
    await session.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true });
    await page.evaluate(() => {
      window.filePickerCancelCount = 0;
      document.addEventListener('cancel', () => { window.filePickerCancelCount += 1; }, true);
    });

    await page.locator('.dropzone').click();
    await expect.poll(() => page.evaluate(() => window.filePickerCancelCount)).toBe(1);
    await page.waitForTimeout(1600);

    await expect(page.locator('.file-list .tag')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
