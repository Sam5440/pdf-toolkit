// 二维码升级 e2e：样式化生成 → 下载 → 识别往返 / 摄像头实时解码（mock getUserMedia）/ 权限拒绝
// 摄像头帧源：页面内 offscreen canvas 按 QR 矩阵绘制（8px/模块 + 4 模块静区）→ captureStream。
// 矩阵在 node 侧用 src/core/qr.js 的 qrMatrix 生成后经 addInitScript 传入（纯数据可 JSON 序列化）。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload } from './helpers.js';
import { qrMatrix } from '../../src/core/qr.js';

test.describe('生成二维码（样式化）', () => {
  test('圆点 + 圆形码眼 + 非黑前景色 → 下载 → 识别工具实时解码往返', async ({ page }) => {
    const content = 'https://example.com/styled-42';
    await openTool(page, 'qrcode');
    await page.locator('[data-qr-text]').fill(content);
    await page.locator('[data-qr-dot]').selectOption('dot');
    await page.locator('[data-qr-eye]').selectOption('circle');
    // 颜色控件是 shadcn 增强的 color input（原生 input 为透明锚点）→ 程序化赋值 + 派发 input
    await page.locator('[data-qr-fg]').evaluate((el) => {
      el.value = '#1a2b3c';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('[data-qr-preview] canvas')).toBeVisible(); // 实时预览
    await page.getByRole('button', { name: '生成二维码' }).click();
    const png = await saveDownload(page, '下载', 'qrcode-styled.png');
    expect(fs.statSync(png).size).toBeGreaterThan(200);

    // 识别工具：选图即自动解码（无需点按钮）
    await openTool(page, 'qrcode-scan');
    await upload(page, [png]);
    await expect(page.getByText(content)).toBeVisible({ timeout: 30_000 });
    // 保留的「开始识别」手动按钮仍可用
    await page.getByRole('button', { name: '开始识别' }).click();
    await expect(page.getByText(content)).toBeVisible({ timeout: 30_000 });
  });

  test('双色渐变 + 圆角点阵 + 圆角码眼：结果卡出现且 PNG 可下载', async ({ page }) => {
    await openTool(page, 'qrcode');
    await page.locator('[data-qr-text]').fill('https://example.com/gradient-qr');
    await page.locator('[data-qr-dot]').selectOption('rounded');
    await page.locator('[data-qr-eye]').selectOption('rounded');
    await page.locator('[data-qr-gradient]').check();
    await expect(page.locator('[data-qr-preview] canvas')).toBeVisible();
    await page.getByRole('button', { name: '生成二维码' }).click();
    const png = await saveDownload(page, '下载', 'qrcode-gradient.png');
    expect(fs.statSync(png).size).toBeGreaterThan(200);
  });
});

test.describe('识别二维码（摄像头模式）', () => {
  test('mock 摄像头实时解码 → 结果列表去重 → 关闭后轨道全部释放', async ({ page }) => {
    const matrix = qrMatrix('https://camera.e2e/qr-live-7', 'M');
    await page.addInitScript(({ modules, size }) => {
      const scale = 8;
      const quiet = 4;
      const total = (size + quiet * 2) * scale;
      const cnv = document.createElement('canvas');
      cnv.width = cnv.height = total;
      const ctx = cnv.getContext('2d');
      const paint = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, total, total);
        ctx.fillStyle = '#000000';
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            if (modules[r][c]) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
          }
        }
      };
      paint();
      setInterval(paint, 250); // 持续产出新帧，模拟真实摄像头
      const stream = cnv.captureStream(12);
      window.__mockStream = stream;
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        window.__gumConstraints = constraints;
        return stream;
      };
    }, { modules: matrix.modules, size: matrix.size });

    await openTool(page, 'qrcode-scan');
    await page.locator('[data-qr-scan-mode]').selectOption('camera');
    await page.getByRole('button', { name: '打开摄像头' }).click();
    const row = page.locator('[data-qr-scan-result]').filter({ hasText: 'https://camera.e2e/qr-live-7' });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    // 同内容去重：等待一会儿，不应出现第二行
    await page.waitForTimeout(1500);
    await expect(page.locator('[data-qr-scan-result]')).toHaveCount(1);

    await page.getByRole('button', { name: '关闭摄像头' }).click();
    const ended = await page.evaluate(() => window.__mockStream.getTracks().every((t) => t.readyState === 'ended'));
    expect(ended).toBe(true);
    await expect(page.getByRole('button', { name: '打开摄像头' })).toBeEnabled();
    await expect(page.getByRole('button', { name: '关闭摄像头' })).toBeDisabled();
  });

  test('权限被拒绝 → 明确中文错误提示，不进入识别循环', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      };
    });
    await openTool(page, 'qrcode-scan');
    await page.locator('[data-qr-scan-mode]').selectOption('camera');
    await page.getByRole('button', { name: '打开摄像头' }).click();
    const err = page.locator('[data-qr-scan-error]');
    await expect(err).toBeVisible();
    await expect(err).toContainText('摄像头权限被拒绝');
    await expect(page.getByRole('button', { name: '关闭摄像头' })).toBeDisabled();
    await expect(page.locator('[data-qr-scan-result]')).toHaveCount(0);
  });
});
