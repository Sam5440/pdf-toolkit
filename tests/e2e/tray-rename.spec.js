// 暂存区文件重命名 e2e：行内改名（回车确认 / Esc 取消）→ 下载文件名同步 →
// 跨刷新持久 → 改名后文件仍可用（加入编辑区显示新名字）
import { test, expect } from '@playwright/test';
import { ensureFixtures, FIXTURES } from './helpers.js';

test.describe('暂存区文件重命名', () => {
  test.beforeEach(() => ensureFixtures());

  /** 给暂存区添加一个样本文件（真实 filechooser），返回 rail locator */
  async function addSample(page) {
    const rail = page.locator('.tray-rail');
    const chooserP = page.waitForEvent('filechooser');
    await rail.locator('[data-tray-upload]').click();
    (await chooserP).setFiles([`${FIXTURES}/multi3.pdf`]);
    await expect(rail.locator('[data-tray-item]')).toHaveCount(1);
    return rail;
  }

  test('行内改名：回车确认后名称更新，下载文件名同步为新名字', async ({ page }) => {
    await page.goto('/');
    const rail = await addSample(page);
    const row = rail.locator('[data-tray-item]').first();
    await row.hover();
    await row.getByRole('button', { name: '重命名文件 multi3.pdf' }).click();
    const input = row.getByRole('textbox', { name: '重命名文件 multi3.pdf' });
    await expect(input).toHaveValue('multi3.pdf');
    await input.fill('年度报告-终版.pdf');
    await input.press('Enter');
    await expect(rail.locator('.ti-name')).toHaveText(['年度报告-终版.pdf']);
    // 下载走暂存项名称
    const dlP = page.waitForEvent('download');
    await row.getByRole('button', { name: '下载暂存文件 年度报告-终版.pdf' }).click();
    expect((await dlP).suggestedFilename()).toBe('年度报告-终版.pdf');
  });

  test('Esc 取消改名：名称保持不变', async ({ page }) => {
    await page.goto('/');
    const rail = await addSample(page);
    const row = rail.locator('[data-tray-item]').first();
    await row.hover();
    await row.getByRole('button', { name: '重命名文件 multi3.pdf' }).click();
    const input = row.getByRole('textbox', { name: '重命名文件 multi3.pdf' });
    await input.fill('不会生效.pdf');
    await input.press('Escape');
    await expect(rail.locator('.ti-name')).toHaveText(['multi3.pdf']);
  });

  test('改名后跨刷新持久（IndexedDB），恢复的文件名同步', async ({ page }) => {
    await page.goto('/');
    const rail = await addSample(page);
    const row = rail.locator('[data-tray-item]').first();
    await row.hover();
    await row.getByRole('button', { name: '重命名文件 multi3.pdf' }).click();
    const input = row.getByRole('textbox', { name: '重命名文件 multi3.pdf' });
    await input.fill('改名后.pdf');
    await input.press('Enter');
    await expect(rail.locator('.ti-name')).toHaveText(['改名后.pdf']);
    await page.waitForTimeout(250); // 等 IndexedDB 改名写提交后再刷新，避免导航打断未落盘
    await page.reload();
    await expect(page.locator('.tray-rail .ti-name')).toHaveText(['改名后.pdf'], { timeout: 15_000 });
  });

  test('改名后文件仍可用：加入编辑区显示新名字', async ({ page }) => {
    await page.goto('/');
    const rail = await addSample(page);
    const row = rail.locator('[data-tray-item]').first();
    await row.hover();
    await row.getByRole('button', { name: '重命名文件 multi3.pdf' }).click();
    const input = row.getByRole('textbox', { name: '重命名文件 multi3.pdf' });
    await input.fill('新文档名.pdf');
    await input.press('Enter');
    await expect(rail.locator('.ti-name')).toHaveText(['新文档名.pdf']);
    await page.waitForTimeout(250); // 等 IndexedDB 改名写提交后再整页跳转
    // 打开一个工具页后把改名文件加入编辑区，确认新名字传导
    await page.goto('/');
    await page.locator('a.side-link[href="#/tool/merge"]').waitFor();
    await page.locator('a.side-link[href="#/tool/merge"]').click();
    await page.waitForTimeout(250);
    const renamedRow = page.locator('.tray-rail [data-tray-item]').first();
    await renamedRow.hover(); // 动作条 hover 显现
    await renamedRow.getByRole('button', { name: '加入' }).click();
    await expect(page.locator('.file-list .tag')).toContainText('新文档名.pdf');
  });
});
