// 代码截图（codeshot）纯模型层：主题 / 语言 / 布局计算 / Canvas 直绘 / SVG 导出。
// 本文件不触碰 document/window（node 单测可直接 import）；drawShot 只消费传入的 ctx，
// 字体测量由调用方注入 measure(text)——canvas 的 measureText 属于 DOM 世界，模型层不依赖。
// 高亮复用 core/mdhl.js 的 highlightClasses（hljs 类名级输出），配色由 THEMES 主题表按
// 「语义桶」解析：新增主题只需加一个 THEMES 条目；新增语言在工具模块里注册即可。
import { highlightClasses, HLJS_CLASS_COLORS } from '../../core/mdhl.js';

export { highlightClasses };

// ---- 语言清单（select 选项；除 auto/plaintext 外需与工具模块注册的 hljs 语言一致） ----
export const LANGS = [
  ['auto', '自动检测'], ['plaintext', '纯文本'],
  ['javascript', 'JavaScript'], ['typescript', 'TypeScript'], ['python', 'Python'],
  ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'], ['go', 'Go'],
  ['rust', 'Rust'], ['bash', 'Shell'], ['json', 'JSON'], ['yaml', 'YAML'],
  ['xml', 'HTML / XML'], ['css', 'CSS'], ['scss', 'SCSS'], ['sql', 'SQL'],
  ['php', 'PHP'], ['ruby', 'Ruby'], ['kotlin', 'Kotlin'], ['swift', 'Swift'],
  ['markdown', 'Markdown'], ['dockerfile', 'Dockerfile'], ['lua', 'Lua'],
  ['makefile', 'Makefile'], ['perl', 'Perl'], ['scala', 'Scala'],
  ['objectivec', 'Objective-C'], ['haskell', 'Haskell'], ['elixir', 'Elixir'],
  ['clojure', 'Clojure'], ['graphql', 'GraphQL'], ['http', 'HTTP'],
  ['powershell', 'PowerShell'], ['dart', 'Dart'], ['r', 'R'], ['vim', 'Vim'],
  ['nginx', 'Nginx'], ['diff', 'Diff / Patch'], ['ini', 'INI'],
];

/** 扩展名 → 语言 id（导入文件时自动选语言） */
export const EXT_LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', py: 'python', pyw: 'python', rb: 'ruby',
  php: 'php', java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  cs: 'csharp', go: 'go', rs: 'rust', json: 'json', yml: 'yaml', yaml: 'yaml',
  xml: 'xml', html: 'xml', htm: 'xml', vue: 'xml', svelte: 'xml', svg: 'xml',
  css: 'css', scss: 'scss', sass: 'scss', less: 'scss', sql: 'sql',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', lua: 'lua',
  md: 'markdown', markdown: 'markdown', dockerfile: 'dockerfile',
  mk: 'makefile', makefile: 'makefile', toml: 'ini', ini: 'ini', env: 'ini',
  cfg: 'ini', conf: 'nginx', nginx: 'nginx', pl: 'perl', pm: 'perl',
  scala: 'scala', sc: 'scala', m: 'objectivec', mm: 'objectivec',
  hs: 'haskell', ex: 'elixir', exs: 'elixir', clj: 'clojure', cljs: 'clojure',
  edn: 'clojure', graphql: 'graphql', gql: 'graphql', http: 'http', rest: 'http',
  ps1: 'powershell', psm1: 'powershell', dart: 'dart', r: 'r', vim: 'vim',
  vimrc: 'vim', txt: 'plaintext', text: 'plaintext', log: 'plaintext',
  diff: 'diff', patch: 'diff', gitignore: 'plaintext', editorconfig: 'ini',
};

/** 文件名 → 语言 id（未识别返回 'auto'） */
export function guessLang(filename) {
  const m = String(filename ?? '').toLowerCase().match(/([a-z0-9]+)$/);
  return (m && EXT_LANG[m[1]]) || 'auto';
}

// ---- hljs 类名 → 语义桶（键集合必须与 mdhl CLASS_COLORS 完全一致，单测锁死） ----
const CLASS_BUCKETS = {
  keyword: 'keyword', doctag: 'keyword', type: 'keyword',
  'template-tag': 'keyword', 'template-variable': 'keyword',
  'variable language_': 'keyword', 'meta keyword': 'keyword',
  title: 'title',
  attr: 'attr', attribute: 'attr', literal: 'attr', meta: 'attr',
  number: 'attr', operator: 'attr', variable: 'attr', section: 'attr',
  'selector-attr': 'attr', 'selector-class': 'attr', 'selector-id': 'attr',
  string: 'string', regexp: 'string', 'meta string': 'string',
  built_in: 'builtin', symbol: 'builtin',
  comment: 'comment', quote: 'comment', formula: 'comment', code: 'comment',
  name: 'name', 'selector-tag': 'name', 'selector-pseudo': 'name', addition: 'addition',
  deletion: 'deletion',
  bullet: 'bullet',
};

/** hljs 类串 → 语义桶名（组合类优先整串，再逐段；未命中返回 null） */
export function tokenBucket(cls) {
  if (!cls) return null;
  const names = cls.split(/\s+/).map((c) => c.replace(/^hljs-/, '')).filter(Boolean);
  const joined = names.join(' ');
  if (CLASS_BUCKETS[joined]) return CLASS_BUCKETS[joined];
  for (const n of names) if (CLASS_BUCKETS[n]) return CLASS_BUCKETS[n];
  return null;
}

/** 类串 → 当前主题颜色（未命中回落正文色） */
export function resolveTokenColor(theme, cls) {
  const b = tokenBucket(cls);
  return (b && theme.colors[b]) || theme.fg;
}

// ---- 内置主题：colors 为 9 个语义桶的颜色；dark 控制窗口栏的明暗混合方向 ----
export const THEMES = [
  {
    id: 'github-dark', name: 'GitHub 暗色', dark: true,
    bg: '#0d1117', fg: '#e6edf3', chrome: '#161b22',
    colors: { keyword: '#ff7b72', title: '#d2a8ff', attr: '#79c0ff', string: '#a5d6ff', builtin: '#ffa657', comment: '#8b949e', name: '#7ee787', addition: '#7ee787', deletion: '#ffa198', bullet: '#f2cc60' },
  },
  {
    id: 'github-light', name: 'GitHub 亮色', dark: false,
    bg: '#ffffff', fg: '#1f2328', chrome: '#f6f8fa',
    colors: { keyword: '#cf222e', title: '#8250df', attr: '#0550ae', string: '#0a3069', builtin: '#bc4c00', comment: '#57606a', name: '#116329', addition: '#116329', deletion: '#82071e', bullet: '#7a4e00' },
  },
  {
    id: 'one-dark', name: 'One Dark', dark: true,
    bg: '#282c34', fg: '#abb2bf', chrome: '#21252b',
    colors: { keyword: '#c678dd', title: '#61afef', attr: '#d19a66', string: '#98c379', builtin: '#e6c07b', comment: '#5c6370', name: '#e5c07b', addition: '#98c379', deletion: '#e06c75', bullet: '#d19a66' },
  },
  {
    id: 'dracula', name: 'Dracula', dark: true,
    bg: '#282a36', fg: '#f8f8f2', chrome: '#21222c',
    colors: { keyword: '#ff79c6', title: '#50fa7b', attr: '#8be9fd', string: '#f1fa8c', builtin: '#8be9fd', comment: '#6272a4', name: '#50fa7b', addition: '#50fa7b', deletion: '#ff5555', bullet: '#ffb86c' },
  },
  {
    id: 'monokai', name: 'Monokai', dark: true,
    bg: '#272822', fg: '#f8f8f2', chrome: '#1e1f1c',
    colors: { keyword: '#f92672', title: '#a6e22e', attr: '#66d9ef', string: '#e6db74', builtin: '#66d9ef', comment: '#75715e', name: '#a6e22e', addition: '#a6e22e', deletion: '#f92672', bullet: '#ae81ff' },
  },
  {
    id: 'solarized-light', name: 'Solarized 亮色', dark: false,
    bg: '#fdf6e3', fg: '#586e75', chrome: '#eee8d5',
    colors: { keyword: '#859900', title: '#268bd2', attr: '#b58900', string: '#2aa198', builtin: '#cb4b16', comment: '#93a1a1', name: '#268bd2', addition: '#268bd2', deletion: '#dc322f', bullet: '#b58900' },
  },
  {
    id: 'solarized-dark', name: 'Solarized 暗色', dark: true,
    bg: '#002b36', fg: '#93a1a1', chrome: '#073642',
    colors: { keyword: '#859900', title: '#268bd2', attr: '#b58900', string: '#2aa198', builtin: '#cb4b16', comment: '#586e75', name: '#268bd2', addition: '#268bd2', deletion: '#dc322f', bullet: '#b58900' },
  },
  {
    id: 'nord', name: 'Nord', dark: true,
    bg: '#2e3440', fg: '#d8dee9', chrome: '#3b4252',
    colors: { keyword: '#81a1c1', title: '#88c0d0', attr: '#8fbcbb', string: '#a3be8c', builtin: '#81a1c1', comment: '#616e88', name: '#8fbcbb', addition: '#a3be8c', deletion: '#bf616a', bullet: '#b48ead' },
  },
  {
    id: 'tokyo-night', name: 'Tokyo Night', dark: true,
    bg: '#1a1b26', fg: '#a9b1d6', chrome: '#16161e',
    colors: { keyword: '#bb9af7', title: '#7aa2f7', attr: '#7dcfff', string: '#9ece6a', builtin: '#2ac3de', comment: '#565f89', name: '#2ac3de', addition: '#9ece6a', deletion: '#f7768e', bullet: '#ff9e64' },
  },
  {
    id: 'atom-one-light', name: 'Atom One 亮色', dark: false,
    bg: '#fafafa', fg: '#383a42', chrome: '#f0f0f0',
    colors: { keyword: '#a626a4', title: '#4078f2', attr: '#986801', string: '#50a14f', builtin: '#0184bc', comment: '#a0a1a7', name: '#c18401', addition: '#50a14f', deletion: '#e45649', bullet: '#986801' },
  },
];

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

// ---- 背景渐变预设（CSS 角度：0=向上，90=向右；135=左上→右下） ----
export const GRADIENTS = [
  { id: 'violet', name: '紫罗兰', angle: 135, stops: [[0, '#a18cd1'], [1, '#fbc2eb']] },
  { id: 'sunset', name: '落日', angle: 135, stops: [[0, '#ff9966'], [1, '#ff5e62']] },
  { id: 'ocean', name: '深海', angle: 135, stops: [[0, '#2b5876'], [1, '#4e4376']] },
  { id: 'mint', name: '薄荷', angle: 135, stops: [[0, '#43e97b'], [1, '#38f9d7']] },
  { id: 'night', name: '夜空', angle: 135, stops: [[0, '#0f2027'], [0.5, '#203a43'], [1, '#2c5364']] },
  { id: 'peach', name: '蜜桃', angle: 135, stops: [[0, '#ffecd2'], [1, '#fcb69f']] },
  { id: 'graphite', name: '石墨', angle: 135, stops: [[0, '#232526'], [1, '#414345']] },
  { id: 'sky', name: '晴空', angle: 135, stops: [[0, '#36d1dc'], [1, '#5b86e5']] },
];

export function gradientById(id) {
  return GRADIENTS.find((g) => g.id === id) || GRADIENTS[0];
}

// ---- 字体栈（导出 PNG 按本机字体绘制；SVG 里同名栈由查看端解析） ----
export const FONTS = [
  { id: 'system', label: '系统等宽', stack: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace' },
  { id: 'sfmono', label: 'SF Mono / Menlo', stack: '"SF Mono", Menlo, monospace' },
  { id: 'jetbrains', label: 'JetBrains Mono', stack: '"JetBrains Mono", monospace' },
  { id: 'firacode', label: 'Fira Code', stack: '"Fira Code", monospace' },
  { id: 'cascadia', label: 'Cascadia Code', stack: '"Cascadia Code", Consolas, monospace' },
];

export const SANS_STACK = 'ui-sans-serif, -apple-system, "Segoe UI", system-ui, sans-serif';

export function fontById(id) {
  return FONTS.find((f) => f.id === id) || FONTS[0];
}

// ---- 行号/Tab 等文本处理 ----

/**
 * 行号区间串 → 升序去重行号数组（1 起）。支持逗号/中文逗号/顿号/分号/空白分隔与 a-b 区间。
 * 非法片段与起止颠倒直接抛错（错误文案即 UI 提示）；范围上限 10000 防误输撑爆内存。
 */
export function parseLineSpec(spec) {
  let s = String(spec ?? '').trim();
  if (!s) return [];
  // 范围连接符两侧允许空格（「3 ~ 5」→「3-5」），避免被空白分隔拆断
  s = s.replace(/(\d)\s*[-–~]\s*(\d)/g, '$1-$2');
  const out = [];
  for (const part of s.split(/[,，；;、\s]+/)) {
    if (!part) continue;
    const m = part.match(/^(\d{1,5})(?:[-–~](\d{1,5}))?$/);
    if (!m) throw new Error(`行号无法识别：${part}（示例：2,5-8,12）`);
    const a = Number(m[1]);
    const b = m[2] != null ? Number(m[2]) : a;
    if (b < a) throw new Error(`行范围起止颠倒：${part}`);
    if (b - a > 10000) throw new Error(`行范围过大：${part}`);
    for (let i = a; i <= b; i++) out.push(i);
  }
  return [...new Set(out)].sort((x, y) => x - y);
}

/** Tab 展开为固定宽度空格（渲染口径：不做列对齐，所见即所得） */
export function expandTabs(text, width = 2) {
  const w = Math.min(8, Math.max(1, Math.floor(Number(width) || 2)));
  return String(text ?? '').replace(/\t/g, ' '.repeat(w));
}

/** 产物文件名：窗口标题安全化 + 扩展名（纯函数） */
export function shotFileName(title, ext) {
  const base = String(title ?? '').trim()
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return `${base || 'codeshot'}.${ext}`;
}

/** 高亮 token 行拆分（{v, cls} 形态；行数与 code.split('\n') 一致） */
export function classLines(tokens) {
  const lines = [[]];
  for (const tk of tokens) {
    const parts = String(tk.v ?? '').split('\n');
    parts.forEach((p, i) => {
      if (i > 0) lines.push([]);
      if (p) lines[lines.length - 1].push({ v: p, cls: tk.cls });
    });
  }
  return lines;
}

/** 代码 + 语言 → 高亮行（未知语言/超长自动降级纯文本行） */
export function codeToLines(code, lang) {
  const toks = highlightClasses(code, lang);
  return classLines(toks || [{ v: String(code ?? '') }]);
}

// ---- 布局计算（纯几何；measure 由调用方注入） ----
// 画布结构：外层背景(transparent/solid/gradient) → 卡片(theme.bg, 圆角, 投影)
//          → 窗口栏(chrome: mac 红绿灯+居中标题 / windows 左标题右按钮)
//          → 行高亮带 → 行号槽 → 代码行

/**
 * @param {object} p lines/highlight 为高亮行与 1 起行号数组，其余见工具 UI 默认值
 * @returns 布局几何（px，1x 基准；导出倍率由调用方对 width/height/scale 统一处理）
 */
export function computeLayout(p) {
  const {
    lines, theme,
    chrome = 'mac', showLineNums = true, startNum = 1, highlight = [],
    pad = 48, fontSize = 14, lineHeight = 1.6, radius = 12,
    measure,
  } = p;
  const lineH = fontSize * lineHeight;
  const lineCount = Math.max(1, lines.length);
  const chromeH = chrome === 'none' ? 0 : 38;
  const editorPadX = 18;
  const editorPadY = 16;
  const gutterPad = 14;
  const digits = String(Math.max(1, startNum + lineCount - 1)).length;
  const gutterW = showLineNums ? digits * measure('0') + gutterPad * 2 : 0;
  let maxLineW = 0;
  for (const toks of lines) {
    let w = 0;
    for (const t of toks) w += measure(t.v);
    if (w > maxLineW) maxLineW = w;
  }
  const charW = measure('0');
  const contentW = Math.max(charW * 20, gutterW + maxLineW + editorPadX * 2);
  const cardW = Math.ceil(contentW);
  const cardH = Math.ceil(chromeH + editorPadY * 2 + lineCount * lineH);
  const hl = new Set(highlight.filter((n) => n >= 1 && n <= lineCount));
  return {
    width: Math.round(pad * 2 + cardW),
    height: Math.round(pad * 2 + cardH),
    pad, radius: Math.min(radius, Math.min(cardW, cardH) / 2),
    fontSize, lineH, charW, gutterPad,
    cardX: pad, cardY: pad, cardW, cardH, chromeH,
    editorPadX, editorPadY, gutterW,
    codeX: pad + gutterW + editorPadX,
    codeTop: pad + chromeH + editorPadY,
    lineCount, hl, theme,
    /** 第 i 行（0 起）的文字基线 y */
    baseline: (i) => pad + chromeH + editorPadY + i * lineH + lineH / 2 + fontSize * 0.35,
  };
}

/** #rrggbb → rgba(r,g,b,a)；非法输入原样返回 */
export function withAlpha(hex, a) {
  const m = String(hex ?? '').match(/^#([0-9a-f]{6})$/i);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** CSS 渐变角 → 渐变线端点（0°=向上，顺时针；同 CSS linear-gradient 语义） */
export function gradientEndpoints(w, h, angleDeg) {
  const rad = (angleDeg % 360) * Math.PI / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const len = Math.abs(w * dx) + Math.abs(h * dy);
  return { x1: w / 2 - (dx * len) / 2, y1: h / 2 - (dy * len) / 2, x2: w / 2 + (dx * len) / 2, y2: h / 2 + (dy * len) / 2 };
}

const roundRectPath = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

function paintBackground(ctx, L, o) {
  if (o.bgMode === 'transparent') return;
  if (o.bgMode === 'solid') {
    ctx.fillStyle = o.solid;
    ctx.fillRect(0, 0, L.width, L.height);
    return;
  }
  const g = gradientById(o.gradient);
  const { x1, y1, x2, y2 } = gradientEndpoints(L.width, L.height, g.angle);
  const grad = ctx.createLinearGradient(x1, y1, x2, y2);
  for (const [pos, color] of g.stops) grad.addColorStop(pos, color);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, L.width, L.height);
}

function drawChrome(ctx, L, o) {
  const theme = L.theme;
  const y = L.cardY;
  ctx.fillStyle = theme.chrome;
  ctx.fillRect(L.cardX, y, L.cardW, L.chromeH);
  const midY = y + L.chromeH / 2;
  if (o.chrome === 'windows') {
    ctx.font = `500 13px ${SANS_STACK}`;
    ctx.fillStyle = withAlpha(theme.fg, 0.72);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.title || '', L.cardX + L.editorPadX + 2, midY + 1);
    // 右侧三键：最小化 / 最大化 / 关闭（纯线条，避免字形跨平台差异）
    ctx.strokeStyle = withAlpha(theme.fg, 0.65);
    ctx.lineWidth = 1.4;
    const by = midY;
    const cx = L.cardX + L.cardW - 22;
    ctx.beginPath(); // 关闭 ×
    ctx.moveTo(cx - 4.5, by - 4.5); ctx.lineTo(cx + 4.5, by + 4.5);
    ctx.moveTo(cx + 4.5, by - 4.5); ctx.lineTo(cx - 4.5, by + 4.5);
    ctx.stroke();
    const mx = cx - 24;
    ctx.strokeRect(mx - 4.5, by - 3.5, 9, 7); // 最大化 □
    const nx = mx - 24;
    ctx.beginPath(); // 最小化 ─
    ctx.moveTo(nx - 4.5, by); ctx.lineTo(nx + 4.5, by);
    ctx.stroke();
    ctx.textBaseline = 'alphabetic';
    return;
  }
  // mac 红绿灯
  const lights = ['#ff5f57', '#febc2e', '#28c840'];
  lights.forEach((c, i) => {
    ctx.beginPath();
    ctx.arc(L.cardX + 20 + i * 19, midY, 6, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  });
  if (o.title) {
    ctx.font = `600 13px ${SANS_STACK}`;
    ctx.fillStyle = withAlpha(theme.fg, 0.72);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.title, L.cardX + L.cardW / 2, midY + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

/**
 * 整图绘制到 2D 上下文（1x 坐标系；调用方先 ctx.scale(倍率) 并设置字体）。
 * @param {object} o 渲染选项：lines/bgMode/solid/gradient/chrome/title/showLineNums/
 *                   startNum/accent/shadow/fontStack（代码字体栈，由调用方负责 ctx.font 初值）
 */
export function drawShot(ctx, L, o) {
  const theme = L.theme;
  paintBackground(ctx, L, o);
  // 卡片：投影 + 底色
  roundRectPath(ctx, L.cardX, L.cardY, L.cardW, L.cardH, L.radius);
  if (o.shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(2,6,23,0.42)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = theme.bg;
    ctx.fill();
    ctx.restore();
    roundRectPath(ctx, L.cardX, L.cardY, L.cardW, L.cardH, L.radius);
  }
  ctx.fillStyle = theme.bg;
  ctx.fill();
  ctx.save();
  roundRectPath(ctx, L.cardX, L.cardY, L.cardW, L.cardH, L.radius);
  ctx.clip();
  if (L.chromeH) drawChrome(ctx, L, o);
  // 行高亮带 + 左侧色条
  for (const n of L.hl) {
    const y = L.codeTop + (n - 1) * L.lineH;
    ctx.fillStyle = withAlpha(o.accent, 0.16);
    ctx.fillRect(L.cardX, y, L.cardW, L.lineH);
    ctx.fillStyle = o.accent;
    ctx.fillRect(L.cardX, y, 3, L.lineH);
  }
  // 行号
  ctx.font = `${L.fontSize}px ${o.fontStack}`;
  if (o.showLineNums) {
    ctx.textAlign = 'right';
    for (let i = 0; i < L.lineCount; i++) {
      const num = (o.startNum || 1) + i;
      ctx.fillStyle = L.hl.has(num) ? o.accent : withAlpha(theme.fg, 0.42);
      ctx.fillText(String(num), L.cardX + L.gutterW - L.gutterPad, L.baseline(i));
    }
    ctx.textAlign = 'left';
  }
  // 代码（逐 token 落色；空行跳过）
  for (let i = 0; i < L.lineCount; i++) {
    const toks = o.lines[i] || [];
    if (!toks.length) continue;
    const y = L.baseline(i);
    let x = L.codeX;
    for (const t of toks) {
      ctx.fillStyle = resolveTokenColor(theme, t.cls);
      ctx.fillText(t.v, x, y);
      x += ctx.measureText(t.v).width;
    }
  }
  ctx.restore();
}

// ---- SVG 导出（与 drawShot 同一布局几何；文本按流式 tspan，查看端按 font-family 解析） ----

const svgEsc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r2 = (n) => Math.round(n * 100) / 100;

export function toSvg(L, o) {
  const theme = L.theme;
  const out = [];
  const mono = `ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`;
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${L.width}" height="${L.height}" viewBox="0 0 ${L.width} ${L.height}" font-family="${mono}">`);
  const needShadow = o.shadow && o.bgMode !== 'transparent';
  out.push(`<defs>`);
  if (o.bgMode === 'gradient') {
    const g = gradientById(o.gradient);
    const { x1, y1, x2, y2 } = gradientEndpoints(L.width, L.height, g.angle);
    out.push(`<linearGradient id="cs-bg" x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" gradientUnits="userSpaceOnUse">`);
    for (const [pos, color] of g.stops) out.push(`<stop offset="${pos}" stop-color="${color}"/>`);
    out.push(`</linearGradient>`);
  }
  if (needShadow) {
    out.push(`<filter id="cs-sh" x="-15%" y="-15%" width="130%" height="140%"><feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#020617" flood-opacity="0.42"/></filter>`);
  }
  out.push(`<clipPath id="cs-clip"><rect x="${L.cardX}" y="${L.cardY}" width="${L.cardW}" height="${L.cardH}" rx="${L.radius}"/></clipPath></defs>`);
  if (o.bgMode === 'gradient') out.push(`<rect width="${L.width}" height="${L.height}" fill="url(#cs-bg)"/>`);
  else if (o.bgMode === 'solid') out.push(`<rect width="${L.width}" height="${L.height}" fill="${o.solid}"/>`);
  const shAttr = needShadow ? ' filter="url(#cs-sh)"' : '';
  out.push(`<rect x="${L.cardX}" y="${L.cardY}" width="${L.cardW}" height="${L.cardH}" rx="${L.radius}" fill="${theme.bg}"${shAttr}/>`);
  out.push(`<g clip-path="url(#cs-clip)">`);
  if (L.chromeH) {
    out.push(`<rect x="${L.cardX}" y="${L.cardY}" width="${L.cardW}" height="${L.chromeH}" fill="${theme.chrome}"/>`);
    const midY = r2(L.cardY + L.chromeH / 2);
    if (o.chrome === 'windows') {
      out.push(`<text x="${L.cardX + L.editorPadX + 2}" y="${midY}" font-family="${svgEsc(SANS_STACK)}" font-size="13" font-weight="500" fill="${withAlpha(theme.fg, 0.72)}" dominant-baseline="central">${svgEsc(o.title || '')}</text>`);
      const cx = L.cardX + L.cardW - 22;
      out.push(`<g stroke="${withAlpha(theme.fg, 0.65)}" stroke-width="1.4" fill="none">`);
      out.push(`<path d="M${cx - 4.5} ${r2(midY - 4.5)} L${cx + 4.5} ${r2(midY + 4.5)} M${cx + 4.5} ${r2(midY - 4.5)} L${cx - 4.5} ${r2(midY + 4.5)}"/>`);
      out.push(`<rect x="${cx - 28.5}" y="${r2(midY - 3.5)}" width="9" height="7"/>`);
      out.push(`<path d="M${cx - 52.5} ${r2(midY)} L${cx - 43.5} ${r2(midY)}"/>`);
      out.push(`</g>`);
    } else {
      ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
        out.push(`<circle cx="${L.cardX + 20 + i * 19}" cy="${midY}" r="6" fill="${c}"/>`);
      });
      if (o.title) {
        out.push(`<text x="${L.cardX + L.cardW / 2}" y="${midY}" text-anchor="middle" font-family="${svgEsc(SANS_STACK)}" font-size="13" font-weight="600" fill="${withAlpha(theme.fg, 0.72)}" dominant-baseline="central">${svgEsc(o.title)}</text>`);
      }
    }
  }
  for (const n of L.hl) {
    const y = r2(L.codeTop + (n - 1) * L.lineH);
    out.push(`<rect x="${L.cardX}" y="${y}" width="${L.cardW}" height="${r2(L.lineH)}" fill="${withAlpha(o.accent, 0.16)}"/>`);
    out.push(`<rect x="${L.cardX}" y="${y}" width="3" height="${r2(L.lineH)}" fill="${o.accent}"/>`);
  }
  if (o.showLineNums) {
    out.push(`<g text-anchor="end" font-size="${L.fontSize}">`);
    for (let i = 0; i < L.lineCount; i++) {
      const num = (o.startNum || 1) + i;
      const fill = L.hl.has(num) ? o.accent : withAlpha(theme.fg, 0.42);
      out.push(`<text x="${r2(L.cardX + L.gutterW - L.gutterPad)}" y="${r2(L.baseline(i))}" fill="${fill}">${num}</text>`);
    }
    out.push(`</g>`);
  }
  for (let i = 0; i < L.lineCount; i++) {
    const toks = o.lines[i] || [];
    if (!toks.length) continue;
    const spans = toks.map((t) => `<tspan fill="${resolveTokenColor(theme, t.cls)}">${svgEsc(t.v)}</tspan>`).join('');
    out.push(`<text x="${r2(L.codeX)}" y="${r2(L.baseline(i))}" font-size="${L.fontSize}">${spans}</text>`);
  }
  out.push(`</g></svg>`);
  return out.join('');
}
