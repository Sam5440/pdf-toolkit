// 暂存区视图 e2e：文件名两行折行显示、条目小字显示加入时间、
// 左缘拖拽调宽（跨刷新持久、双击恢复默认）
import { test, expect } from '@playwright/test';
import { ensureFixtures, FIXTURES } from './helpers.js';

test.describe('暂存区视图（折行/时间/调宽）', () => {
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

  test('文件名最多两行折行显示（不再单行省略）', async ({ page }) => {
    await page.goto('/');
    const rail = await addSample(page);
    const clamp = await rail.locator('.ti-name').first().evaluate((el) => getComputedStyle(el).webkitLineClamp);
    expect(clamp).toBe('2');
  });

  test('条目小字显示加入时间（列表与封面视图）', async ({ page }) => {
    await page.goto('/');
    const rail = await addSample(page);
    await expect(rail.locator('.ti-time').first()).toHaveText(/加入于 \d{2}-\d{2} \d{2}:\d{2}/);
    // 封面视图同样显示
    await rail.getByRole('button', { name: '封面' }).click();
    await expect(rail.locator('.tray-card-meta .ti-time').first()).toHaveText(/加入于 \d{2}-\d{2} \d{2}:\d{2}/);
  });

  test('左缘拖拽调宽：变宽生效 → 跨刷新持久 → 双击恢复默认', async ({ page }) => {
    await page.goto('/');
    // page.mouse 无命中目标自动等待：开场 splash（BOOT_MIN_MS+500ms 内拦截指针）退场后再拖
    await page.locator('.boot-splash').waitFor({ state: 'detached', timeout: 15_000 });
    const rail = page.locator('.tray-rail');
    const handle = page.locator('.tray-resizer');
    await expect(handle).toBeVisible();
    const before = (await rail.boundingBox()).width;
    expect(before).toBeGreaterThan(330);
    expect(before).toBeLessThan(350);
    // 向左拖 110px → 变宽。拖动路径刻意正穿文件行（行中心 Y）：行是 draggable 的，
    // 原生拖拽机制命中即接管并 pointercancel 杀死拖宽（真实回归，修复见 tray.js noNativeDrag）
    const rail2 = await addSample(page);
    const item = rail2.locator('[data-tray-item]').first();
    const hb = await handle.boundingBox();
    const ib = await item.boundingBox();
    await page.mouse.move(hb.x + 3, ib.y + ib.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + 3 - 110, ib.y + ib.height / 2, { steps: 6 });
    await page.mouse.up();
    const widened = (await rail.boundingBox()).width;
    expect(widened).toBeGreaterThanOrEqual(before + 90);
    // 刷新后宽度保留
    await page.reload();
    await expect(page.locator('.tray-resizer')).toBeVisible({ timeout: 15_000 });
    const restored = (await page.locator('.tray-rail').boundingBox()).width;
    expect(Math.abs(restored - widened)).toBeLessThan(6);
    // 双击恢复默认（rail 宽度有 0.3s 过渡动画，轮询等动画结束）
    await page.locator('.tray-resizer').dblclick();
    await expect.poll(async () => (await page.locator('.tray-rail').boundingBox()).width, { timeout: 3000 })
      .toBeLessThan(350);
  });
});
