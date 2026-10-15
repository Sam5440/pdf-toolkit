// mdhtml 数学定界符归一化（预览链）：\(..\) / \[..\] → $..$ / $$..$$
import { describe, it, expect } from 'vitest';
import { normalizeMathDelims, mdToHtmlSync } from '../../src/core/mdhtml.js';

describe('normalizeMathDelims', () => {
  it('同行 \\(..\\) → $..$（可多处）', () => {
    expect(normalizeMathDelims('长度为 \\(n\\)，上限 \\(2\\times 10^5\\)'))
      .toBe('长度为 $n$，上限 $2\\times 10^5$');
  });

  it('同行 \\[..\\] → $$..$$', () => {
    expect(normalizeMathDelims('即 \\[ kx+b_i y<a_i, \\] 成立'))
      .toBe('即 $$ kx+b_i y<a_i, $$ 成立');
  });

  it('跨行 \\[...\\] 在收尾行收拢为单个 $$ 块（换行折叠为空格，不产生孤立 $$ 对）', () => {
    const src = ['前文', '\\[', '\\sum_{i=1}^{m}(-1)^{i-1}b_i', '\\]', '后文'].join('\n');
    expect(normalizeMathDelims(src)).toBe('前文\n$$\\sum_{i=1}^{m}(-1)^{i-1}b_i$$\n后文');
  });

  it('列表项续行内的跨行公式保留起始行缩进（不裂出列表）', () => {
    const src = ['- 若 \\(m>0\\)，读数为', '  \\[', '  \\sum_i b_i,', '  \\]', '  即奇偶之和差。'].join('\n');
    const out = normalizeMathDelims(src);
    expect(out.split('\n')[1]).toBe('  $$\\sum_i b_i,$$');
  });

  it('fenced code 内不转换', () => {
    const src = '```\n\\(x\\) 与 \\[y\\]\n```';
    expect(normalizeMathDelims(src)).toBe(src);
  });

  it('普通文本与既有 $ 定界符原样保留', () => {
    expect(normalizeMathDelims('已有 $E=mc^2$ 与普通文本')).toBe('已有 $E=mc^2$ 与普通文本');
  });

  it('未闭合 \\[ 兜底输出（不吞掉后续内容）', () => {
    const out = normalizeMathDelims('\\[\n未闭合');
    expect(out).toContain('未闭合');
    expect(out).toMatch(/\$\$/);
  });
});

describe('mdToHtmlSync × 问题文档同款题面（集成）', () => {
  const md = [
    '- 若 \\(m>0\\)，读数为',
    '  \\[',
    '  \\sum_{i=1}^{m}(-1)^{i-1}b_i=b_1-b_2+\\cdots,',
    '  \\]',
    '  即奇数下标处的元素之和减去偶数下标处的元素之和。',
  ].join('\n');

  it('行内与跨行公式都渲染为 KaTeX HTML，不再残留原始定界符', () => {
    const html = mdToHtmlSync(md);
    expect(html).toContain('katex');
    expect(html).not.toContain('\\(');
    expect(html).not.toContain('\\sum');
    expect(html).not.toContain('\\[ lost');
  });
});
