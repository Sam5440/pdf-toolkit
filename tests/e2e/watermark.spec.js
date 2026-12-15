// 添加水印 e2e（代理 B）：真实上传 → 编辑器真实预览 → 应用 → 下载 → 预设往返
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { openTool, upload, saveDownload, ensureFixtures, FIXTURES, ARTIFACTS } from './helpers.js';

test.describe('watermark 添加水印工具', () => {
  test.beforeEach(async ({ page }) => {
    ensureFixtures();
    await openTool(page, 'watermark');
  });

  // 等待真实预览（wm.preview，与导出同一绘制代码）完成
  async function waitReady(page, timeout = 20000) {
    await expect(page.locator('.wm-status')).toHaveAttribute('data-state', 'ready', { timeout });
  }

  // 预览 canvas 像素校验和（用于断言"非默认渲染"）
  async function canvasChecksum(page) {
    return page.evaluate(() => {
      const c = document.querySelector('[data-wm="previewCanvas"]');
      if (!c || !c.width) return -1;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4 * 97) {
        s = (s + d[i] * 31 + d[i + 1] * 17 + d[i + 2]) % 2147483647;
      }
      return s;
    });
  }

  test('横排文件信息、切换预览、改名、批量打包与分别下载', async ({ page }) => {
    await upload(page, ['multi3.pdf', 'rotated90.pdf']);
    const rows = page.locator('.wm-file-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('multi3.pdf');
    await expect(rows.first().locator('.wm-pages')).toHaveText('3 页');
    await expect(rows.last().locator('.wm-pages')).toHaveText('1 页');
    await expect(rows.first().locator('.wm-meta')).toContainText(/KB|MB/);
    await expect(rows.first().locator('time')).toHaveText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    await page.getByRole('button', { name: '添加文字层' }).click();
    const text = page.locator('[data-wm="text"]');
    await text.fill('内部审核文件禁止擅自转发');
    await page.locator('[data-wm="fontSize"]').fill('26');
    await rows.first().getByRole('button', { name: '重命名' }).click();
    const rename = rows.first().getByRole('textbox');
    await rename.fill('合同初稿');
    await rename.press('Enter');
    await expect(rows.first().locator('.wm-name')).toHaveText('合同初稿.pdf');
    await expect(page.locator('.tray-rail .ti-name')).toContainText(['合同初稿.pdf']);
    await expect(page.locator('[data-wm="varsDocName"]')).toHaveValue('合同初稿.pdf');
    await rows.last().getByRole('button', { name: '预览' }).click();
    await waitReady(page);
    await expect(page.locator('.wm-page-label')).toHaveText('第 1 / 1 页');
    await expect(page.locator('[data-wm="varsDocName"]')).toHaveValue('rotated90.pdf');
    await expect(text).toHaveValue('内部审核文件禁止擅自转发');
    const zip = page.waitForEvent('download');
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.locator('.wm-results .wm-name')).toHaveText([
      '合同初稿_水印_内部审核文件禁止擅自.pdf', 'rotated90_水印_内部审核文件禁止擅自.pdf',
    ]);
    const bundle = await zip;
    expect(bundle.suggestedFilename()).toMatch(/水印.*\.zip$/);
    await bundle.saveAs(path.join(ARTIFACTS, 'watermark-batch.zip'));
    const names = [];
    page.on('download', download => names.push(download.suggestedFilename()));
    await page.getByRole('button', { name: '分别下载全部', exact: true }).click();
    await expect.poll(() => names.sort()).toEqual(['rotated90_水印_内部审核文件禁止擅自.pdf', '合同初稿_水印_内部审核文件禁止擅自.pdf']);
    await expect(page.locator('.tray-rail [data-tray-item]')).toHaveCount(4);
    await page.reload();
    await expect(page.locator('.tray-rail .ti-name')).toContainText(['合同初稿.pdf']);
  });

  test('图片型 PDF 整页合成，暂存区只保留原件和成品', async ({ page }) => {
    await upload(page, ['multi3.pdf']);
    await page.getByLabel('导出为图片型 PDF').check();
    await page.getByLabel('水印文字', { exact: true }).fill('仅限内部');
    await page.getByLabel('透明度', { exact: true }).fill('0.6');
    await page.locator('.wm-quick-grid input[type=color]').fill('#ff0000');
    await page.getByRole('button', { name: '一键全屏水印' }).click();
    await expect(page.locator('.wm-results .wm-name')).toHaveText('multi3_水印_仅限内部.pdf', { timeout: 30000 });
    await saveDownload(page, '下载水印 PDF', 'watermark-raster.pdf');
    await expect(page.locator('.tray-rail [data-tray-item]')).toHaveCount(2);
  });

  test('多次追加、移除、重名、加密件失败不丢失成功结果', async ({ page }) => {
    await upload(page, ['multi3.pdf']);
    await page.getByRole('button', { name: '添加文字层' }).click();
    const text = page.locator('[data-wm="text"]');
    await text.fill('TEST');
    await upload(page, ['rotated90.pdf', 'multi3.pdf', 'enc_user123.pdf']);
    await page.getByRole('button', { name: '移除 rotated90.pdf', exact: true }).click();
    await expect(text).toHaveValue('TEST');
    await page.getByLabel('批量生成后').selectOption('manual');
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.locator('.wm-results .wm-name')).toHaveText(['multi3_水印_TEST.pdf', 'multi3_水印_TEST(2).pdf']);
    await expect(page.locator('.wm-errors')).toContainText('enc_user123.pdf');
    await expect(page.locator('.wm-errors')).toContainText('加密');
    await expect(page.getByRole('button', { name: '打包下载 ZIP', exact: true })).toBeVisible();
  });

  test('背景文字、图片与前景混排，历史复原所有图层和按文件替换的变量', async ({ page }) => {
    await upload(page, ['multi3.pdf', 'rotated90.pdf']);
    await page.getByRole('button', { name: '添加文字层' }).click();
    await page.locator('[data-wm="text"]').fill('{文件名}');
    await page.locator('[data-wm="fontSize"]').fill('22');
    await page.locator('[data-wm="bold"]').check();
    await page.locator('[data-wm="layerSide"]').selectOption('under');
    await page.getByRole('button', { name: '锚点 左上' }).click();
    await page.getByRole('button', { name: '添加图片层' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '选择图片', exact: true }).click();
    await (await chooser).setFiles(path.join(FIXTURES, 'red.png'));
    await expect(page.locator('[data-wm="imageName"]')).toContainText('red.png');
    await page.locator('[data-wm="opacity"]').fill('90');
    await page.locator('[data-wm="imageScale"]').fill('0.2');
    await page.locator('[data-wm="rotation"]').fill('180');
    await page.locator('[data-wm="layerSide"]').selectOption('under');
    await page.getByRole('button', { name: '添加文字层' }).click();
    await page.locator('[data-wm="text"]').fill('PRINT {页码}/{总页数}');
    await page.locator('[data-wm="pages"]').selectOption('odd');
    await page.getByRole('button', { name: '锚点 右下' }).click();
    await page.getByLabel('批量生成后').selectOption('manual');
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.getByText('已自动存入历史')).toBeVisible();
    await saveDownload(page, /^打包下载 ZIP$/, 'watermark-mixed.zip');
    await page.locator('button[aria-label="历史"]').click();
    await page.getByRole('button', { name: '一键复原任务：添加水印' }).click();
    await expect(page.locator('.wm-layer-item')).toHaveCount(3, { timeout: 5000 });
    await expect(page.locator('[data-wm="pages"]')).toHaveValue('odd');
    await expect(page.locator('[data-anchor="br"]')).toHaveClass(/sel/);
    await page.locator('.wm-layer-item').first().click();
    await expect(page.locator('[data-wm="text"]')).toHaveValue('{文件名}');
    await expect(page.locator('[data-wm="bold"]')).toBeChecked();
    await expect(page.locator('[data-wm="layerSide"]')).toHaveValue('under');
    await page.locator('.wm-layer-item').nth(1).click();
    await expect(page.locator('[data-wm="imageName"]')).toContainText('已选择：red.png');
    await expect(page.locator('[data-wm="opacity"]')).toHaveValue('90');
  });

  test('水印工作流用新文档名生成，不误点添加图层', async ({ page }) => {
    await upload(page, ['multi3.pdf']);
    await page.getByRole('button', { name: '添加文字层' }).click();
    await page.locator('[data-wm="text"]').fill('OK {文件名}');
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.getByText('已自动存入历史')).toBeVisible();
    await page.locator('button[aria-label="历史"]').click();
    await page.getByRole('button', { name: '把任务存为工作流步骤：添加水印' }).click();
    await expect(page.getByText(/已创建工作流/)).toBeVisible();
    await page.locator('button[aria-label="工作流"]').click();
    await page.getByRole('button', { name: /运行工作流：/ }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '选择工作流起始文件' }).click();
    await (await chooser).setFiles(path.join(FIXTURES, 'rotated90.pdf'));
    await page.getByRole('button', { name: '开始执行' }).click();
    await expect(page.getByText(/工作流完成/)).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.tray-rail .ti-name')).toContainText(['rotated90_水印_OK rotated.pdf']);
  });

  test('一键全屏生成后可以下载并记入历史，拒绝空白文字', async ({ page }) => {
    await upload(page, ['multi3.pdf']);
    const quick = page.getByRole('button', { name: '一键全屏水印' });
    await quick.click();
    await expect(page.getByRole('button', { name: '下载水印 PDF' })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('已自动存入历史')).toBeVisible();
    await page.getByLabel('水印文字', { exact: true }).fill('  ');
    await quick.click();
    await expect(page.locator('.alert-error')).toContainText('不能为空');
    await expect(page.getByRole('button', { name: '下载水印 PDF' })).toHaveCount(0);
  });

  test('预览遵守页范围、原始页码和变量修改，自定义页越界时阻止生成', async ({ page }) => {
    await upload(page, ['multi3.pdf']);
    await waitReady(page);
    const initial = await canvasChecksum(page);
    await page.getByRole('button', { name: '添加文字层' }).click();
    const text = page.locator('[data-wm="text"]');
    await text.fill('{页码}/{总页数}');
    await page.locator('[data-wm="pages"]').selectOption('even');
    await waitReady(page);
    expect(await canvasChecksum(page)).toBe(initial);
    await page.getByRole('button', { name: '下一页' }).click();
    await waitReady(page);
    const second = await canvasChecksum(page);
    await text.fill('2/3');
    await waitReady(page);
    expect(await canvasChecksum(page)).toBe(second);
    await text.fill('{文件名}');
    await waitReady(page);
    const original = await canvasChecksum(page);
    await page.locator('[data-wm="varsDocName"]').fill('另一份文件');
    await waitReady(page);
    expect(await canvasChecksum(page)).not.toBe(original);
    await page.locator('[data-wm="pages"]').selectOption('custom');
    await page.locator('[data-wm="customRange"]').fill('4');
    await expect(page.locator('.wm-status')).toContainText('超出范围');
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.locator('.alert-error')).toContainText('超出范围');
  });

  test('全屏密度改变预览且可随预设恢复', async ({ page }) => {
    await upload(page, ['multi3.pdf']);
    await page.getByRole('button', { name: '添加文字层' }).click();
    const mode = page.locator('[data-wm="placement"][value="fullscreen"]');
    const density = page.locator('[data-wm="density"]');
    await mode.check();
    await density.fill('2');
    await waitReady(page);
    const sparse = await canvasChecksum(page);
    await density.fill('7');
    await waitReady(page);
    expect(await canvasChecksum(page)).not.toBe(sparse);
    await page.locator('[data-wm="presetName"]').fill('七列');
    await page.getByRole('button', { name: '保存预设' }).click();
    await page.locator('[data-wm="placement"][value="single"]').check();
    await page.getByRole('button', { name: '载入', exact: true }).click();
    await expect(mode).toBeChecked();
    await expect(density).toHaveValue('7');
  });

  test('文字水印成功链路：真实预览渲染 → 应用 → 下载', async ({ page }) => {
    await upload(page, ['multi3.pdf'], false);
    await expect(page.locator('[data-wm="previewCanvas"]')).toBeVisible();
    await waitReady(page);
    const baseline = await canvasChecksum(page);
    expect(baseline).toBeGreaterThanOrEqual(0);

    // 添加文字层并设置参数（含模板变量 / 平铺 / 交错）
    await page.getByRole('button', { name: '添加文字层' }).click();
    const ta = page.locator('[data-wm="text"]');
    await ta.waitFor();
    await ta.fill('绝密 {页码}');
    await page.locator('[data-wm="fontSize"]').fill('60');
    await page.locator('[data-wm="opacity"]').fill('40');
    await page.locator('input[data-wm="placement"][value="tile"]').check();
    await page.locator('[data-wm="stagger"]').check();

    // 等待新一轮真实预览完成，且与空预览不同（非默认渲染）
    await waitReady(page);
    await expect.poll(async () => canvasChecksum(page), { timeout: 15000 }).not.toBe(baseline);

    // 应用水印 → 结果卡 → 下载
    const applyBtn = page.getByRole('button', { name: '应用水印' });
    await expect(applyBtn).toBeEnabled();
    await applyBtn.click();
    await expect(page.getByRole('button', { name: '下载水印 PDF' })).toBeVisible({ timeout: 30000 });
    const dest = await saveDownload(page, '下载水印 PDF', 'watermark-out.pdf');
    expect(fs.existsSync(dest)).toBeTruthy();
    expect(fs.statSync(dest).size).toBeGreaterThan(0);
    // UI 状态流转：结果卡出现、自动存档提示出现、开始按钮恢复可用
    await expect(page.getByText('已自动存入历史')).toBeVisible();
    await expect(applyBtn).toBeEnabled();
  });

  test('拖动画布改变位置：草稿反馈 → 松手后触发新真实预览', async ({ page }) => {
    await upload(page, ['multi3.pdf'], false);
    await waitReady(page);
    await page.getByRole('button', { name: '添加文字层' }).click();
    await page.locator('[data-wm="text"]').waitFor();
    await waitReady(page);

    const offX = page.locator('[data-wm="offsetX"]');
    await expect(offX).toHaveValue('0');
    const canvas = page.locator('[data-wm="previewCanvas"]');
    await canvas.scrollIntoViewIfNeeded(); // 画布高于视口，中心点可能超出 720p 视口
    const box = await canvas.boundingBox();
    const cx = box.x + box.width / 2;
    const cy = Math.min(Math.max(box.y + box.height / 2, 120), 650); // 取视口内的画布点
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 90, cy + 60, { steps: 6 });
    await expect(page.locator('.wm-status')).toHaveAttribute('data-state', 'draft');
    await page.mouse.up();
    await expect(offX).not.toHaveValue('0');
    // 松手后立即触发新一轮真实预览并回到就绪
    await waitReady(page);
  });

  test('参数错误：清空文字 → 预览失败提示，应用被拦截且无产物', async ({ page }) => {
    await upload(page, ['multi3.pdf'], false);
    await waitReady(page);
    await page.getByRole('button', { name: '添加文字层' }).click();
    const ta = page.locator('[data-wm="text"]');
    await ta.waitFor();
    await ta.fill('   ');
    await expect(page.locator('.wm-status')).toHaveAttribute('data-state', 'error', { timeout: 10000 });
    await expect(page.locator('.wm-status')).toContainText('文字水印内容不能为空');

    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.locator('.alert-error')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: '下载水印 PDF' })).toHaveCount(0);
  });

  test('图片水印：选择 alpha.png → 预览 → 应用 → 下载', async ({ page }) => {
    await upload(page, ['multi3.pdf'], false);
    await waitReady(page);
    await page.getByRole('button', { name: '添加图片层' }).click();
    const chooserP = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '选择图片', exact: true }).click();
    const chooser = await chooserP;
    await chooser.setFiles([path.join(FIXTURES, 'alpha.png')]);
    await expect(page.locator('[data-wm="imageName"]')).toContainText('alpha.png');
    await waitReady(page);
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.getByRole('button', { name: '下载水印 PDF' })).toBeVisible({ timeout: 30000 });
    const dest = await saveDownload(page, '下载水印 PDF', 'watermark-image-out.pdf');
    expect(fs.existsSync(dest)).toBeTruthy();
    expect(fs.statSync(dest).size).toBeGreaterThan(0);
  });

  test('旋转页文档 rotated90.pdf 正常加水印', async ({ page }) => {
    await upload(page, ['rotated90.pdf'], false);
    await waitReady(page);
    await page.getByRole('button', { name: '添加文字层' }).click();
    await page.locator('[data-wm="text"]').waitFor();
    await page.locator('[data-wm="text"]').fill('绝密');
    await page.locator('[data-wm="rotation"]').fill('45');
    await waitReady(page);
    await page.getByRole('button', { name: '应用水印' }).click();
    await expect(page.getByRole('button', { name: '下载水印 PDF' })).toBeVisible({ timeout: 30000 });
    const dest = await saveDownload(page, '下载水印 PDF', 'watermark-rotated-out.pdf');
    expect(fs.existsSync(dest)).toBeTruthy();
    expect(fs.statSync(dest).size).toBeGreaterThan(0);
  });

  test('预设：保存 → 刷新页面 → 载入还原 spec', async ({ page }) => {
    await upload(page, ['multi3.pdf'], false);
    await waitReady(page);
    await page.getByRole('button', { name: '添加文字层' }).click();
    await page.locator('[data-wm="text"]').waitFor();
    await page.locator('[data-wm="text"]').fill('预设测试文本');
    await page.locator('[data-wm="fontSize"]').fill('77');
    await page.locator('[data-wm="presetName"]').fill('测试预设A');
    await page.getByRole('button', { name: '保存预设' }).click();
    await expect(page.locator('.toast')).toContainText('已保存');

    // 刷新页面（重新进入工具）后重新上传文件，再载入预设 → spec 还原
    await openTool(page, 'watermark');
    await upload(page, ['multi3.pdf'], false);
    await waitReady(page);
    await page.locator('[data-wm="presetSelect"]').selectOption({ label: '测试预设A' });
    await page.getByRole('button', { name: '载入', exact: true }).click();
    await expect(page.locator('[data-wm="text"]')).toHaveValue('预设测试文本');
    await expect(page.locator('[data-wm="fontSize"]')).toHaveValue('77');
    await waitReady(page);
  });
});
