// 代码截图（codeshot）纯模型层单测：行号解析 / Tab 展开 / 语言映射 / 主题完整性 /
// 布局几何 / Canvas 绘制冒烟 / SVG 导出。渲染模型不触碰 DOM，node 直接可测。
import { describe, it, expect } from 'vitest';
import hljs from 'highlight.js/lib/core';
import {
  LANGS, THEMES, GRADIENTS, FONTS, themeById, gradientById, fontById,
  guessLang, parseLineSpec, expandTabs, shotFileName,
  classLines, codeToLines, tokenBucket, resolveTokenColor,
  computeLayout, withAlpha, gradientEndpoints, drawShot, toSvg,
} from '../../src/tools/more/codeshot-core.js';
import { HLJS_CLASS_COLORS } from '../../src/core/mdhl.js';
// 触发工具模块注册（长尾语言注册在 codeshot.js 的模块体里）
import '../../src/tools/registry.js';

// 等宽假测量：每字符 8px
const measure = (t) => String(t).length * 8;

describe('parseLineSpec 行号解析', () => {
  it('基础区间与混合分隔符', () => {
    expect(parseLineSpec('2,5-8')).toEqual([2, 5, 6, 7, 8]);
    expect(parseLineSpec('2，5-6、8；10')).toEqual([2, 5, 6, 8, 10]);
    expect(parseLineSpec(' 3 ~ 5 ')).toEqual([3, 4, 5]);
  });
  it('去重升序', () => {
    expect(parseLineSpec('8,5,5-6')).toEqual([5, 6, 8]);
  });
  it('空串不高亮', () => {
    expect(parseLineSpec('')).toEqual([]);
    expect(parseLineSpec(null)).toEqual([]);
  });
  it('非法输入抛错且文案可读', () => {
    expect(() => parseLineSpec('abc')).toThrow(/无法识别/);
    expect(() => parseLineSpec('5-2')).toThrow(/颠倒/);
    expect(() => parseLineSpec('1-99999')).toThrow(/过大/);
  });
});

describe('expandTabs / guessLang / shotFileName', () => {
  it('Tab 按固定宽度展开并钳制', () => {
    expect(expandTabs('a\tb', 2)).toBe('a  b');
    expect(expandTabs('a\tb')).toBe('a  b');
    expect(expandTabs('a\tb', 99)).toBe('a' + ' '.repeat(8) + 'b');
  });
  it('扩展名 → 语言', () => {
    expect(guessLang('main.py')).toBe('python');
    expect(guessLang('APP.MIN.JS')).toBe('javascript');
    expect(guessLang('deploy.yml')).toBe('yaml');
    expect(guessLang('x.toml')).toBe('ini');
    expect(guessLang('Makefile')).toBe('makefile');
    expect(guessLang('README')).toBe('auto');
    expect(guessLang('no.ext!')).toBe('auto');
  });
  it('产物文件名安全化', () => {
    expect(shotFileName('my shot.js', 'png')).toBe('my-shot.png');
    expect(shotFileName('', 'png')).toBe('codeshot.png');
    expect(shotFileName('a/b:c?.SVG', 'svg')).toBe('a-b-c.svg');
  });
});

describe('语言与主题数据完整性', () => {
  it('LANGS 每个 id 都已注册到 hljs（auto 除外）', () => {
    for (const [id] of LANGS) {
      if (id === 'auto') continue;
      expect(hljs.getLanguage(id), `语言 ${id} 未注册`).toBeTruthy();
    }
  });
  it('语义桶覆盖 mdhl 全部类名（新增类名会被拦住）', () => {
    const colorKeys = Object.keys(HLJS_CLASS_COLORS);
    expect(colorKeys.length).toBeGreaterThan(30);
    for (const k of colorKeys) expect(tokenBucket(k), `类名 ${k} 缺少语义桶`).toBeTruthy();
  });
  it('主题 ≥10 个、id 唯一、9 个桶颜色齐全', () => {
    const buckets = ['keyword', 'title', 'attr', 'string', 'builtin', 'comment', 'name', 'addition', 'deletion', 'bullet'];
    expect(THEMES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    for (const t of THEMES) {
      for (const key of [t.bg, t.fg, t.chrome, ...buckets.map((b) => t.colors[b])]) {
        expect(key, `主题 ${t.id} 颜色缺失`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });
  it('渐变 ≥8 / 字体 ≥4，byId 未命中回退首项', () => {
    expect(GRADIENTS.length).toBeGreaterThanOrEqual(8);
    expect(FONTS.length).toBeGreaterThanOrEqual(4);
    expect(gradientById('nope').id).toBe(GRADIENTS[0].id);
    expect(fontById('nope').id).toBe(FONTS[0].id);
    expect(themeById('nope').id).toBe(THEMES[0].id);
  });
  it('resolveTokenColor：命中桶颜色、未知类回落正文色', () => {
    const t = THEMES[0];
    expect(resolveTokenColor(t, 'hljs-keyword')).toBe(t.colors.keyword);
    expect(resolveTokenColor(t, 'keyword meta')).toBe(t.colors.keyword);
    expect(resolveTokenColor(t, 'totally-unknown')).toBe(t.fg);
    expect(resolveTokenColor(t, '')).toBe(t.fg);
  });
});

describe('token 行拆分与高亮', () => {
  it('classLines 行数与 split(\'\\n\') 一致，跨行 token 正确断开', () => {
    const lines = classLines([{ v: 'a\nb', cls: 'hljs-keyword' }]);
    expect(lines).toHaveLength(2);
    expect(lines[0][0].v).toBe('a');
    expect(lines[1][0].v).toBe('b');
    expect(lines[1][0].cls).toBe('hljs-keyword');
    // 同行后续 token 续写当前行（流式语义）
    const l2 = classLines([{ v: 'a\n' }, { v: 'bc', cls: '' }]);
    expect(l2.map((l) => l.map((t) => t.v).join(''))).toEqual(['a', 'bc']);
  });
  it('codeToLines：token 文本连回等于原代码，关键字有类名', () => {
    const code = 'function a() {\n  return 1;\n}\n';
    const lines = codeToLines(code, 'javascript');
    expect(lines.map((l) => l.map((t) => t.v).join(''))).toEqual(code.split('\n').map((l) => l.replace(/^$/, '')));
    const all = lines.flat();
    expect(all.some((t) => /keyword/.test(t.cls || ''))).toBe(true);
  });
  it('codeToLines：未知语言降级纯文本', () => {
    const lines = codeToLines('plain text', 'cobol-not-registered');
    expect(lines).toHaveLength(1);
    expect(lines[0][0].v).toBe('plain text');
  });
});

describe('computeLayout 布局几何', () => {
  const mkLines = (arr) => arr.map((s) => [{ v: s, cls: '' }]);
  it('无窗口栏、关行号的几何', () => {
    const L = computeLayout({
      lines: mkLines(['abc', 'de']), theme: THEMES[0], chrome: 'none',
      showLineNums: false, pad: 48, fontSize: 14, lineHeight: 1.6, measure,
    });
    expect(L.lineH).toBeCloseTo(22.4);
    expect(L.chromeH).toBe(0);
    expect(L.gutterW).toBe(0);
    expect(L.codeX).toBe(48 + 18);
    expect(L.cardW).toBe(Math.ceil(Math.max(8 * 20, 24 + 36)));
    expect(L.cardH).toBe(Math.ceil(16 * 2 + 2 * 22.4));
    expect(L.width).toBe(96 + L.cardW);
    expect(L.height).toBe(96 + L.cardH);
  });
  it('mac 窗口栏 + 行号槽宽度按最大行号位数', () => {
    const lines = mkLines(Array.from({ length: 95 }, (_, i) => `line${i}`));
    const L = computeLayout({
      lines, theme: THEMES[0], chrome: 'mac', showLineNums: true,
      startNum: 1, pad: 40, fontSize: 14, lineHeight: 1.6, measure,
    });
    expect(L.chromeH).toBe(38);
    expect(L.lineCount).toBe(95);
    // 95 行最大行号 95 → 2 位
    expect(L.gutterW).toBe(2 * 8 + 14 * 2);
    expect(L.height).toBe(80 + 38 + Math.ceil(16 * 2 + 95 * 22.4));
  });
  it('起始行号影响位数；高亮行越界被过滤', () => {
    const L = computeLayout({
      lines: mkLines(['a', 'b', 'c']), theme: THEMES[0], chrome: 'none',
      showLineNums: true, startNum: 98, highlight: [2, 9, 10], measure,
    });
    expect(L.gutterW).toBe(3 * 8 + 28); // 98~100 → 3 位
    expect([...L.hl]).toEqual([2]);
  });
  it('空代码按 1 行兜底，baseline 等差', () => {
    const L = computeLayout({
      lines: [], theme: THEMES[0], chrome: 'none', showLineNums: false, measure,
    });
    expect(L.lineCount).toBe(1);
    expect(L.baseline(1) - L.baseline(0)).toBeCloseTo(L.lineH);
  });
});

describe('withAlpha / gradientEndpoints', () => {
  it('hex → rgba', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255,0,0,0.5)');
    expect(withAlpha('nope', 0.5)).toBe('nope');
  });
  it('CSS 渐变角端点方向', () => {
    const top = gradientEndpoints(100, 100, 0); // 0° = 向上
    expect(top.x1).toBeCloseTo(top.x2);
    expect(top.y2).toBeLessThan(top.y1);
    const right = gradientEndpoints(100, 100, 90); // 90° = 向右
    expect(right.y1).toBeCloseTo(right.y2);
    expect(right.x2).toBeGreaterThan(right.x1);
  });
});

// Canvas 2D 假上下文：记录 fillText/fillRect/渐变调用，其余方法 no-op
function mockCtx() {
  const calls = { fillText: [], fillRect: [], gradients: 0 };
  const ctx = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 10 });
      if (prop === 'createLinearGradient') return () => { calls.gradients++; return { addColorStop() {} }; };
      if (prop === 'fillText') return (txt, x, y) => calls.fillText.push({ txt, x, y });
      if (prop === 'fillRect') return (x, y, w, h) => calls.fillRect.push({ x, y, w, h });
      return () => {};
    },
    set() { return true; },
  });
  return { ctx, calls };
}

describe('drawShot 绘制冒烟', () => {
  const mkLines = (arr) => arr.map((s) => [{ v: s, cls: 'hljs-keyword' }]);
  const L = computeLayout({
    lines: mkLines(['alpha', 'beta']), theme: THEMES[0], chrome: 'mac',
    showLineNums: true, startNum: 1, highlight: [2], pad: 48, fontSize: 14,
    lineHeight: 1.6, radius: 12, measure,
  });
  const baseOpts = {
    lines: mkLines(['alpha', 'beta']), bgMode: 'solid', solid: '#123456',
    chrome: 'mac', title: 'a.js', showLineNums: true, startNum: 1,
    accent: '#f59e0b', shadow: true, fontStack: 'monospace',
  };
  it('行号与代码均落笔，渐变仅在 gradient 模式创建', () => {
    const { ctx, calls } = mockCtx();
    drawShot(ctx, L, baseOpts);
    // 行号 1、2 + 代码 alpha、beta + 窗口标题
    const texts = calls.fillText.map((c) => c.txt);
    expect(texts).toContain('1');
    expect(texts).toContain('2');
    expect(texts).toContain('alpha');
    expect(texts).toContain('a.js');
    expect(calls.gradients).toBe(0);
    // 高亮带（行2）+ 色条
    expect(calls.fillRect.length).toBeGreaterThanOrEqual(2);
  });
  it('gradient 模式创建渐变；transparent 模式不铺底', () => {
    const g = mockCtx();
    drawShot(g.ctx, L, { ...baseOpts, bgMode: 'gradient', gradient: 'violet' });
    expect(g.calls.gradients).toBe(1);
    const t = mockCtx();
    drawShot(t.ctx, L, { ...baseOpts, bgMode: 'transparent' });
    expect(t.calls.gradients).toBe(0);
  });
});

describe('toSvg 导出', () => {
  const mkLines = (arr) => arr.map((s) => [{ v: s, cls: 'hljs-keyword' }]);
  const L = computeLayout({
    lines: mkLines(['a<b>&c', 'x']), theme: THEMES[0], chrome: 'none',
    showLineNums: false, pad: 24, fontSize: 14, lineHeight: 1.6, radius: 8, measure,
  });
  const baseOpts = {
    lines: mkLines(['a<b>&c', 'x']), bgMode: 'gradient', gradient: 'ocean',
    chrome: 'none', showLineNums: false, accent: '#f59e0b', shadow: false,
    fontStack: 'monospace',
  };
  it('结构完整：根元素/渐变/裁剪/tspan', () => {
    const svg = toSvg(L, baseOpts);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('<linearGradient');
    expect(svg).toContain('clip-path');
    expect(svg).toContain('<tspan fill="#ff7b72">a&lt;b&gt;&amp;c</tspan>');
    expect(svg).toContain(`height="${L.height}"`);
  });
  it('solid/transparent 模式无渐变定义', () => {
    expect(toSvg(L, { ...baseOpts, bgMode: 'solid', solid: '#000' })).not.toContain('linearGradient');
    const t = toSvg(L, { ...baseOpts, bgMode: 'transparent' });
    expect(t).not.toContain('url(#cs-bg)');
    expect(t).not.toContain('filter='); // transparent 不加投影
  });
  it('shadow 时卡片带投影 filter', () => {
    const svg = toSvg(L, { ...baseOpts, bgMode: 'solid', solid: '#000', shadow: true });
    expect(svg).toContain('feDropShadow');
  });
});
