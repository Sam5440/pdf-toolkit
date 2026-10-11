// mdtypst 后处理纯函数单测（vitest node 环境）。
// 回归背景：pandoc 把表格包进不可跨页的 #figure 曾致 Typst 产物丢行/空白页；
// 长 ASCII 串无断点曾把窄列撑爆压字；TICKET\_TYPES 转义序列曾被插断致 unclosed delimiter。
import { describe, it, expect } from 'vitest';
import {
  normalizeEmojiForTypst,
  unwrapTableFigures,
  collectPipeTables,
  applyColumnWidths,
  insertBreakPoints,
  postProcessTypstSource,
} from '../../src/core/mdtypst-post.js';

const ZW = '\u200B';

describe('normalizeEmojiForTypst', () => {
  it('🚫 映射为 ×（Noto Sans SC 子集有 U+00D7）', () => {
    const { text, replaced } = normalizeEmojiForTypst('簇 1 🚫 查重');
    expect(text).toBe('簇 1 × 查重');
    expect(replaced).toBe(1);
  });

  it('其它内嵌字体必缺 emoji 删除防豆腐，⚠️（BMP+VS16）与 ✅→✓ 映射保留', () => {
    const { text, dropped, replaced } = normalizeEmojiForTypst('标注 ⚠️ 与 🚫 与 ✅ 与 🎲');
    expect(text).toContain('⚠️');
    expect(text).toContain('✓');
    expect(text).not.toContain('✅');
    expect(text).not.toContain('🎲');
    expect(replaced).toBe(2);
    expect(dropped).toBeGreaterThanOrEqual(1);
  });

  it('无 emoji 时原样返回', () => {
    const s = '普通中文文本 with ascii';
    expect(normalizeEmojiForTypst(s).text).toBe(s);
  });
});

describe('unwrapTableFigures', () => {
  const FIG = (inner) => `#figure(\n  align(center)[#table(${inner})]\n  , kind: table\n)`;

  it('解包无 caption 的 figure 包装表（pandoc 3.10 形态）', () => {
    const src = `前文\n${FIG(`\n    columns: (50%, 50%,),\n    table.header([a], [b],),\n  `)}\n后文`;
    const { text, unwrapped } = unwrapTableFigures(src);
    expect(unwrapped).toBe(1);
    expect(text).toContain('#table(\n    columns: (50%, 50%,),');
    expect(text).not.toContain('#figure(');
    expect(text.startsWith('前文\n') && text.endsWith('\n后文')).toBe(true);
  });

  it('带 caption 的表格保留 figure（caption 需要 figure 承载）', () => {
    const src = `#figure(\n  align(center)[#table(columns: (1fr,), [x])]\n  , caption: [表题], kind: table\n)`;
    const { text, unwrapped } = unwrapTableFigures(src);
    expect(unwrapped).toBe(0);
    expect(text).toBe(src);
  });

  it('非表格 figure 原样保留', () => {
    const src = '#figure(align(center)[#box(x)], kind: image)';
    expect(unwrapTableFigures(src).text).toBe(src);
  });
});

describe('collectPipeTables / applyColumnWidths', () => {
  it('按内容比例出列宽，和恰为 100，跳过 fenced 内表格', () => {
    const md = [
      '```txt',
      '| 假表 | 不计 |',
      '|---|---|',
      '```',
      '',
      '| # | 簇 | 位置（代表） |',
      '|:--|:---|:---:|',
      '| 1 | 短 | actions.ts:549/796/717/1359/579；review.tsx:176；inbox.tsx:59 |',
      '| 2 | 长长长长长长长长长长 | x |',
      '',
    ].join('\n');
    const tables = collectPipeTables(md);
    expect(tables).toHaveLength(1);
    const t = tables[0];
    expect(t).toHaveLength(3);
    expect(t.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6);
    expect(t[2]).toBeGreaterThan(t[0]); // 长内容列权重大
    expect(t.every((p) => p >= 10)).toBe(true); // 保底下限
  });

  it('保底封顶总和超 100（多列窄表）回退等分', () => {
    const md = '|a|b|c|d|e|f|g|h|',
      sep = '|-|-|-|-|-|-|-|-|';
    const tables = collectPipeTables(`${md}\n${sep}`);
    expect(tables[0].reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6);
  });

  it('注入列宽到 typst 源（文档顺序）；数量不匹配时原样返回', () => {
    const src = '#table(\n  columns: (16.67%, 83.33%,),\n) 和 #table(\n  columns: (50%, 50%,),\n)';
    const { text, applied } = applyColumnWidths(src, [[20, 80], [30, 70]]);
    expect(applied).toBe(2);
    expect(text).toContain('columns: (20%, 80%,)');
    expect(text).toContain('columns: (30%, 70%,)');
    expect(applyColumnWidths(src, [[100]]).text).toBe(src);
  });
});

describe('insertBreakPoints', () => {
  it('长 ASCII 串（≥2 分隔符）在标点后插 ZWSP', () => {
    const { text, inserted } = insertBreakPoints('[actions.ts:549/796/717/1359/579]');
    expect(inserted).toBeGreaterThan(0);
    expect(text).toContain(ZW);
    expect(text.replace(new RegExp(ZW, 'g'), '')).toBe('[actions.ts:549/796/717/1359/579]');
  });

  it('不碰 typst 代码位置标识符（table.header / align）', () => {
    const { text, inserted } = insertBreakPoints('table.header([a], [b],)\nalign: (auto,auto,auto,),');
    expect(inserted).toBe(0);
    expect(text).not.toContain(ZW);
  });

  it('不破坏 \\_ 转义序列（曾致 unclosed delimiter）', () => {
    const { text } = insertBreakPoints('[TICKET\\_TYPES×4、user\\_docs/index.html]');
    expect(text).not.toContain(`\\${ZW}`);
    expect(text).not.toContain(`${ZW}_`);
  });

  it('跳过行内 `code`、label <…> 与 fenced 块', () => {
    const md = ['```js', 'const a = a.b.c.d.e.f.g.h.i.j.k.l;', '```', '<label-with-long-ascii-name>', '`x.y.z` 尾随'];
    const { text } = insertBreakPoints(md.join('\n'));
    expect(text).toContain('const a = a.b.c.d.e.f.g.h.i.j.k.l;');
    expect(text).toContain('<label-with-long-ascii-name>');
  });
});

describe('postProcessTypstSource（mdtypst.js 编译入口的全链）', () => {
  it('figure 包装 → 解包 + 列宽 + 断点一次到位，编译输入不得是原始 source', () => {
    const md = [
      '## 表',
      '',
      '| 模块 | 位置 | 说明 |',
      '| --- | --- | --- |',
      '| 查重 | actions.ts:549/796/717/1359/579 | 判定口径 3 套，重复实现 7 处 |',
    ].join('\n');
    const tables = collectPipeTables(md);
    const pandocLike = [
      '#figure(align(center)[#table(',
      '  columns: (33.3%, 33.3%, 33.3%,),',
      '  table.header([模块], [位置], [说明]),',
      '  [查重], [actions.ts:549/796/717/1359/579], [判定口径 3 套]，重复实现 7 处,',
      ')], kind: table)',
    ].join('\n');
    const src = postProcessTypstSource(pandocLike, tables);
    expect(typeof src).toBe('string'); // 返回值直接进模板串——对象会插值成 [object Object]（真实踩过）
    expect(src).not.toContain('#figure(');
    expect(src).toContain('columns: (');
    expect(src).toContain(ZW);
  });

  it('数量不匹配/空输入原样放行（不抛错）', () => {
    const src = postProcessTypstSource('#table(columns: 2, [a], [b])', []);
    expect(typeof src).toBe('string');
    expect(src).toContain('columns: 2');
    expect(postProcessTypstSource('', [])).toBe('');
  });
});
