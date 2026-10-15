// 暂存区详情视图 + 全屏化 e2e：Windows 文件管理器式多列信息（类型/大小/页数/来源/时间）、
// 名称/大小/加入时间点击排序、全屏铺满视口、Esc 退出。
import { test, expect } from '@playwright/test';
import { ensureFixtures, FIXTURES } from './helpers.js';

test.describe('暂存区详情视图与全屏化', () => {
  test.beforeEach(() => ensureFixtures());

  /** 添加两个样本（真实 filechooser）：PDF 与 PNG 各一 */
  async function addTwo(page) {
    const rail = page.locator('.tray-rail');
    let chooserP = page.waitForEvent('filechooser');
    await rail.locator('[data-tray-upload]').click();
    (await chooserP).setFiles([`${FIXTURES}/alpha.png`]);
    await expect(rail.locator('[data-tray-item]')).toHaveCount(1);
    chooserP = page.waitForEvent('filechooser');
    await rail.locator('[data-tray-upload]').click();
    (await chooserP).setFiles([`${FIXTURES}/smask_alpha.pdf`]);
    await expect(rail.locator('[data-tray-item]')).toHaveCount(2);
    return rail;
  }

  test('详情视图：多列表格 + 类型列 + 页数列 + 排序切换', async ({ page }) => {
    await page.goto('/');
    const rail = await addTwo(page);
    await rail.locator('[data-tray-view="details"]').click();
    const table = rail.locator('.tray-table');
    await expect(table).toBeVisible();
    // 表头列齐全；加入时间降序为默认 → 后加入的 PDF 在首行
    await expect(table.locator('.tt-head')).toContainText('名称');
    await expect(table.locator('.tt-head')).toContainText('类型');
    await expect(table.locator('.tt-head')).toContainText('大小');
    await expect(table.locator('.tt-head')).toContainText('页数');
    await expect(table.locator('.tt-head')).toContainText('来源');
    await expect(table.locator('.tt-head')).toContainText('加入时间');
    const firstRow = table.locator('[data-tray-item]').first();
    await expect(firstRow).toContainText('smask_alpha.pdf');
    await expect(firstRow).toContainText('PDF');
    await expect(table.locator('[data-tray-item]')).toHaveCount(2);
    // PNG 行类型列为扩展名大写
    const pngRow = table.locator('[data-tray-item]').filter({ hasText: 'alpha.png' });
    await expect(pngRow).toContainText('PNG');
    // 按大小排序：首次点击降序（大在前）→ 再点升序（小在前）
    await rail.getByRole('button', { name: '按大小排序' }).click();
    await expect(table.locator('[data-tray-item]').first()).toContainText('smask_alpha.pdf');
    await expect(rail.getByRole('button', { name: '按大小排序' })).toContainText('↓');
    await rail.getByRole('button', { name: '按大小排序' }).click();
    await expect(table.locator('[data-tray-item]').first()).toContainText('alpha.png');
    await expect(rail.getByRole('button', { name: '按大小排序' })).toContainText('↑');
    // 按名称排序：默认升序 → alpha.png 在前
    await rail.getByRole('button', { name: '按名称排序' }).click();
    await expect(table.locator('[data-tray-item]').first()).toContainText('alpha.png');
    // 切回列表视图正常
    await rail.locator('[data-tray-view="list"]').click();
    await expect(rail.locator('.tray-table')).toHaveCount(0);
    await expect(rail.locator('[data-tray-item]')).toHaveCount(2);
  });

  test('全屏化：铺满视口 → Esc 还原（按钮态同步）', async ({ page }) => {
    await page.goto('/');
    const rail = await addTwo(page);
    const vw = page.viewportSize().width;
    const before = (await rail.boundingBox()).width;
    expect(before).toBeLessThan(vw / 2);
    await page.getByRole('button', { name: '全屏化暂存区' }).click();
    await expect(page.locator('body')).toHaveClass(/tray-max/);
    // 拖宽柄被隐藏，rail 铺满视口宽
    await expect(page.locator('.tray-resizer')).toBeHidden();
    await expect.poll(async () => (await rail.boundingBox()).width, { timeout: 3000 }).toBeGreaterThan(vw - 8);
    // 按钮翻转为「还原」
    await expect(page.getByRole('button', { name: '还原暂存区大小' })).toBeVisible();
    // Esc 退出全屏
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/tray-max/);
    await expect(page.getByRole('button', { name: '全屏化暂存区' })).toBeVisible();
    await expect.poll(async () => (await rail.boundingBox()).width, { timeout: 3000 }).toBeLessThan(vw / 2);
  });

  test('全屏 + 详情视图组合：当文件管理器用（宽表格可横向滚动）', async ({ page }) => {
    await page.goto('/');
    const rail = await addTwo(page);
    await rail.locator('[data-tray-view="details"]').click();
    await page.getByRole('button', { name: '全屏化暂存区' }).click();
    await expect(page.locator('body')).toHaveClass(/tray-max/);
    await expect(rail.locator('.tray-table [data-tray-item]')).toHaveCount(2);
    // 页数列异步填充：PDF 行最终显示页数（或暂为 —），不出现渲染报错
    await expect(rail.locator('.tray-table')).toContainText('smask_alpha.pdf');
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/tray-max/);
  });
});
