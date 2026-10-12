// 移除字体嵌入限制 e2e：TTF 双产物真实下载 + GBK 名 zip 修复 + 自定义后缀 + 两条错误链路。
// 产物保存约定（pytest verify 用 fontTools 交叉验证）：fu-plain.ttf / fu-renamed.ttf /
// fu-gbk-renamed.ttf / fu-custom-renamed.ttf
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { openTool, upload, ensureFixtures, ARTIFACTS } from './helpers.js';

test.beforeAll(() => ensureFixtures());

/** 点击指定产物行的「下载」并保存到 .artifacts */
async function saveRow(page, exactName, saveName) {
  const row = page.locator('.result-artifact', { has: page.locator(`.ra-name:text-is("${exactName}")`) });
  await expect(row).toBeVisible();
  const dlP = page.waitForEvent('download');
  await row.getByRole('button', { name: '下载' }).click();
  const dest = path.join(ARTIFACTS, saveName);
  await (await dlP).saveAs(dest);
  return dest;
}

test.describe('移除字体嵌入限制', () => {
  test('TTF → 默认命名双产物（无嵌入限制 + 改名版），真实下载', async ({ page }) => {
    await openTool(page, 'font-unembed');
    // UI 状态：未上传时运行按钮禁用
    const go = page.getByRole('button', { name: '开始解锁' });
    await expect(go).toBeDisabled();
    await upload(page, ['unembed-font.ttf']);
    await expect(go).toBeEnabled();
    await go.click();
    await expect(page.locator('.result-artifact')).toHaveCount(2);
    await expect(page.locator('.ra-name:text-is("unembed-font_无嵌入限制.ttf")')).toBeVisible();
    await expect(page.locator('.ra-name:text-is("unembed-font_无嵌入限制_改名版.ttf")')).toBeVisible();
    const plain = await saveRow(page, 'unembed-font_无嵌入限制.ttf', 'fu-plain.ttf');
    const renamed = await saveRow(page, 'unembed-font_无嵌入限制_改名版.ttf', 'fu-renamed.ttf');
    expect(plain).toBeTruthy();
    expect(renamed).toBeTruthy();
  });

  test('GBK 名 zip：文件名自动修复，双产物中文命名', async ({ page }) => {
    await openTool(page, 'font-unembed');
    await upload(page, ['unembed-font.zip']);
    await page.getByRole('button', { name: '开始解锁' }).click();
    await expect(page.locator('.result-artifact')).toHaveCount(2);
    await expect(page.locator('.ra-name:text-is("演示字体-Demo_无嵌入限制.ttf")')).toBeVisible();
    await saveRow(page, '演示字体-Demo_无嵌入限制_改名版.ttf', 'fu-gbk-renamed.ttf');
  });

  test('自定义后缀：文件名与字体名后缀生效', async ({ page }) => {
    await openTool(page, 'font-unembed');
    await upload(page, ['unembed-font.ttf']);
    await page.locator('[data-fu-sfx-plain]').fill('_free');
    await page.locator('[data-fu-sfx-renamed]').fill('_free-renamed');
    await page.locator('[data-fu-sfx-zh]').fill('可嵌入版');
    await page.locator('[data-fu-sfx-en]').fill('EmbedOK');
    await page.getByRole('button', { name: '开始解锁' }).click();
    await expect(page.locator('.result-artifact')).toHaveCount(2);
    await expect(page.locator('.ra-name:text-is("unembed-font_free.ttf")')).toBeVisible();
    await saveRow(page, 'unembed-font_free-renamed.ttf', 'fu-custom-renamed.ttf');
  });

  test('错误链路：非字体文件被入口拦截（toast，无产物）', async ({ page }) => {
    await openTool(page, 'font-unembed');
    await upload(page, ['sample.txt']);
    await expect(page.locator('.toast-error')).toHaveText(/不支持的文件类型/, { timeout: 5_000 });
    await expect(page.getByRole('button', { name: '开始解锁' })).toBeDisabled();
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });

  test('错误链路：zip 内无字体给出明确提示且无产物', async ({ page }) => {
    await openTool(page, 'font-unembed');
    await upload(page, ['unembed-empty.zip']);
    await page.getByRole('button', { name: '开始解锁' }).click();
    await expect(page.locator('.alert-error')).toHaveText(/没有 TTF\/OTF\/WOFF/, { timeout: 10_000 });
    await expect(page.locator('.result-artifact')).toHaveCount(0);
  });
});
