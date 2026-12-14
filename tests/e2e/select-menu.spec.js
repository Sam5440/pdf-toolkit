import { test, expect } from '@playwright/test';
import { ensureFixtures, openTool } from './helpers.js';

test.beforeAll(() => ensureFixtures());

test('输出格式键盘选择、收起和焦点恢复', async ({ page }) => {
  await openTool(page, 'convert');
  const trigger = page.locator('.ws-main .sc-sel-trigger').nth(1);
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('目标格式')).toHaveValue('svg', { timeout: 2000 });
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('手机窄屏下格式菜单完整留在视口内', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openTool(page, 'convert');
  const trigger = page.locator('.ws-main .sc-sel-trigger').nth(1);
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('listbox');
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(375);
});
