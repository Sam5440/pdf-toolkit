// 上传工具链接二维码 e2e：文件床 / 图床 / 文本床每条成功链接自动附二维码缩略图，
// 点击放大 → 下载 PNG。上传端点全部 mock（复用 more-util.spec.js 的响应形状），不触真实第三方服务。
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openTool, upload, saveDownload, ensureFixtures, ARTIFACTS } from './helpers.js';

test.beforeAll(() => ensureFixtures());

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 缩略图 → 放大视图 → 下载 PNG 的公共链路，返回保存路径 */
async function zoomAndDownload(page, saveName) {
  const thumb = page.getByRole('button', { name: '放大二维码' });
  await expect(thumb).toBeVisible();
  await thumb.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('canvas')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '复制二维码链接' })).toBeVisible();
  const p = await saveDownload(page, '下载二维码', saveName);
  const buf = fs.readFileSync(p);
  expect(buf.length).toBeGreaterThan(200);
  expect(Buffer.compare(buf.subarray(0, 8), PNG_MAGIC)).toBe(0); // 真 PNG
  return p;
}

test.describe('文件床链接二维码', () => {
  test('上传成功 → 链接行附缩略图 → 放大 → 下载 PNG', async ({ page }) => {
    await openTool(page, 'filebed');
    await page.route('**/upload', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: true,
        data: { file: { url: { full: 'https://onlyfiles.com/e2eqr01/alpha.png', short: 'https://onlyfiles.com/e2eqr01' } } },
      }),
    }));
    await upload(page, ['alpha.png']);
    await page.getByRole('button', { name: '上传到文件床' }).click();
    await expect(page.getByText('https://onlyfiles.com/e2eqr01/alpha.png')).toBeVisible({ timeout: 15_000 });
    const p = await zoomAndDownload(page, 'upload-qr-filebed.png');
    expect(fs.statSync(p).size).toBeGreaterThan(200);
  });
});

test.describe('图床链接二维码', () => {
  test('GitHub 上传成功 → 链接行附缩略图 → 放大 → 下载 PNG', async ({ page }) => {
    const RAW_URL = 'https://raw.githubusercontent.com/e2e-owner/e2e-repo/main/pdftoolkit/alpha.png';
    await openTool(page, 'image-bed');
    await page.route('**/api.github.com/repos/e2e-owner/e2e-repo/contents/**', (route) => route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ content: { download_url: RAW_URL } }),
    }));
    await page.getByLabel('GitHub 用户 / 组织').fill('e2e-owner');
    await page.getByLabel('仓库名').fill('e2e-repo');
    await page.getByLabel('访问令牌（token）').fill('e2e-token-ghp');
    await upload(page, ['alpha.png']);
    await page.getByRole('button', { name: '上传到图床' }).click();
    await expect(page.getByText(RAW_URL)).toBeVisible({ timeout: 15_000 });
    await zoomAndDownload(page, 'upload-qr-image-bed.png');
  });
});

test.describe('文本床链接二维码', () => {
  test('rentry 分享成功 → 链接行附缩略图 → 放大 → 下载 PNG', async ({ page }) => {
    await openTool(page, 'textbed');
    await page.route('**/rentry.co/api/new', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: '200', content: 'OK', url: 'https://rentry.co/e2eqrtext', edit_code: '' }),
    }));
    await page.getByLabel('分享文本内容').fill('二维码 e2e 文本内容');
    await page.getByRole('button', { name: '生成分享链接' }).click();
    await expect(page.getByText('https://rentry.co/e2eqrtext')).toBeVisible({ timeout: 15_000 });
    await zoomAndDownload(page, 'upload-qr-textbed.png');
  });
});
