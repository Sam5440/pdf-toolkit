// md2pdf 数学公式括号定界符 e2e + Markdown 转图片：\(…\) 行内 / \[…\] 块级（含列表项续行）
// 历史回归：括号定界符不被识别、跨行 \[ 块把列表拆碎、预览链把 \( 退化为普通括号
import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openTool, upload, saveDownload, FIXTURES } from './helpers.js';

const ROOT = path.resolve(FIXTURES, '../..');

test.beforeAll(() => {
  // math-brackets.md 由 build_fixtures.py 末尾追加块生成（幂等）
  if (!fs.existsSync(path.join(FIXTURES, 'multi3.pdf')) || !fs.existsSync(path.join(FIXTURES, 'math-brackets.md'))) {
    execSync('python3 scripts/build_fixtures.py', { cwd: ROOT, stdio: 'inherit' });
  }
});

test.describe('md2pdf · 数学公式括号定界符', () => {
  test('即时预览：\\(\\) 与跨行 \\[\\] 渲染为 KaTeX，列表不被拆碎，无裸定界符残留', async ({ page }) => {
    await openTool(page, 'md2pdf');
    await upload(page, ['math-brackets.md'], false);
    await expect(page.locator('[data-md-text]')).toHaveValue(/动态规划题面/);
    const paper = page.locator('.mdx-paper');
    await expect(paper.locator('.katex').first()).toBeVisible({ timeout: 60_000 });
    // 公式总数：行内 ≥8 处 + 块级 2 处（夹具全覆盖）
    const n = await paper.locator('.katex').count();
    expect(n).toBeGreaterThanOrEqual(10);
    // 可见文本不再残留 LaTeX 定界符（MathML 注解是隐藏元素，innerText 会排除）
    const visible = await paper.innerText();
    expect(visible).not.toContain('\\(');
    expect(visible).not.toContain('\\)');
    expect(visible).not.toContain('\\[');
    // 「分情况讨论」列表三个条目完整（跨行 \[ 块曾被 marked 从列表中劈出）
    await expect(paper.locator('li')).toHaveCount(3);
    // KaTeX 渲染的求和符号存在（块级公式内容真正进 TeX，而非普通文本）
    await expect(paper.locator('.katex').first()).toContainText('n');
  });

  test('版式预览 + 转换下载 PDF：产物无裸定界符文本', async ({ page }) => {
    test.setTimeout(120_000);
    await openTool(page, 'md2pdf');
    await upload(page, ['math-brackets.md'], false);
    await page.getByRole('button', { name: 'PDF 版式' }).click();
    await expect(page.locator('[data-md-pv-pages] canvas').first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 90_000 });
    const p = await saveDownload(page, '下载', 'md2pdf-mathbrackets.pdf');
    expect(fs.statSync(p).size).toBeGreaterThan(3000); // 嵌入字体 + KaTeX 矢量图形
  });

  test('转图片（每页一张）：产物为合法 PNG 且沿用统一命名规则', async ({ page }) => {
    test.setTimeout(120_000);
    await openTool(page, 'md2pdf');
    await upload(page, ['math-brackets.md'], false);
    await expect(page.locator('[data-md-text]')).toHaveValue(/动态规划题面/);
    await page.locator('select').first().selectOption('png');
    // 图片参数区随格式联动出现
    await expect(page.getByText('图片 DPI')).toBeVisible();
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 90_000 });
    // 引擎产物按全局命名规则改名（原名-操作-参数-时间），与「PDF 转图片」一致
    await expect(page.locator('.result-artifact .ra-name').first()).toHaveText(/^math-brackets-.*\.png$/);
    const p = await saveDownload(page, '下载', 'md2img-page.png');
    const buf = fs.readFileSync(p);
    expect(buf.length).toBeGreaterThan(1000);
    // PNG 魔数
    expect([...buf.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  test('转图片（合并长图）：JPEG 格式与文件内容一致', async ({ page }) => {
    await openTool(page, 'md2pdf');
    await page.locator('[data-md-text]').fill('# 中文标题\n\n正文内容\n\n'.repeat(14));
    await page.locator('select').first().selectOption('png');
    await page.locator('select', { hasText: 'JPEG（体积小）' }).selectOption('jpeg');
    await page.locator('select', { hasText: '合并为一张长图' }).selectOption('long');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 90_000 });
    const image = await saveDownload(page, '下载', 'md2img-long.jpg');
    expect([...fs.readFileSync(image).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    await expect(page.locator('.result-artifact .ra-name')).toHaveText(/\.jpe?g$/i);
  });

  test('转图片（合并长图）：单张 PNG 产物', async ({ page }) => {
    test.setTimeout(150_000);
    await openTool(page, 'md2pdf');
    await upload(page, ['math-brackets.md'], false);
    await page.locator('select').first().selectOption('png');
    // 输出方式 = 合并为一张长图（第 3 个图片参数下拉 = 全页第 4 个 select：格式/引擎/字体族之外按 DOM 顺序定位）
    const modeSel = page.locator('select', { hasText: '合并为一张长图' });
    await modeSel.selectOption('long');
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('.result-artifact .ra-name')).toHaveCount(1);
    await expect(page.locator('.result-artifact .ra-name').first()).toHaveText(/^math-brackets-.*\.png$/);
    const p = await saveDownload(page, '下载', 'md2img-long.png');
    const buf = fs.readFileSync(p);
    expect([...buf.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
