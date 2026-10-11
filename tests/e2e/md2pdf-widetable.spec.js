// md2pdf 宽表格回归 e2e：内置引擎折行丢字 + Typst 引擎跨页表格丢行的用户链路守卫。
// 夹具 wide-table.md 由 scripts/build_fixtures.py 生成（6 列宽表 45 行 + 超长单元格行）。
// 产物供 tests/verify/test_md2pdf_widetable.py 做 fitz 文本完整性断言。
import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openTool, upload, saveDownload, FIXTURES } from './helpers.js';

const ROOT = path.resolve(FIXTURES, '../..');

test.beforeAll(() => {
  if (!fs.existsSync(path.join(FIXTURES, 'wide-table.md'))) {
    execSync('python3 scripts/build_fixtures.py', { cwd: ROOT, stdio: 'inherit' });
  }
});

for (const [engine, outName, timeout] of [
  ['builtin', 'md2pdf-widetable-builtin.pdf', 120_000],
  ['typst', 'md2pdf-widetable-typst.pdf', 300_000],
]) {
  test(`md2pdf 宽表格 · ${engine} 引擎 → 完整 PDF`, async ({ page }) => {
    test.setTimeout(timeout);
    await openTool(page, 'md2pdf');
    await upload(page, ['wide-table.md'], false);
    await page.locator('select').first().selectOption('pdf');
    await page.locator('select').nth(1).selectOption(engine);
    await page.getByRole('button', { name: '开始转换' }).click();
    await expect(page.getByText('处理完成')).toBeVisible({ timeout: timeout - 20_000 });
    const p = await saveDownload(page, '下载', outName);
    const buf = fs.readFileSync(p);
    expect(buf.length).toBeGreaterThan(10_000);
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
}
