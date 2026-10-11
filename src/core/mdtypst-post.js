// Typst 引擎源码后处理（纯函数，无 DOM/依赖，vitest node 环境可独立测试）。
//
// 背景（真实踩坑）：pandoc 3.10 的 typst writer 把每张表包进
//   #figure(align(center)[#table(...)], kind: table)
// 而 typst 的 figure 是不可跨页的原子块——表格一超页高就把布局撑坏
// （表前整页空白、行叠印、后续行整体丢失；对齐 typst#2497「figures 里的长表」）。
// 解包为裸 #table 后跨页正常且表头可重复。其余两件事：
// - 表格列宽：pandoc 对 pipe 表只给等宽百分比，长 ASCII 串（actions.ts:549/796/…）
//   无断点会把窄列撑爆、压到邻列上——按内容比例注入列宽 + 长 ASCII 串插零宽空格断点。
// - emoji：内嵌 Noto Sans SC 子集无彩色 emoji 字形（🚫 直接丢字），映射为字体有的符号。

/** 🚫/✅/❌ → 内嵌字体已有的符号（Noto Sans SC 子集有 × U+00D7、✓ U+2713，无 ✗/❌） */
const EMOJI_MAP = new Map([['🚫', '×'], ['✅', '✓'], ['❌', '×'], ['❎', '✓']]);

/** 内嵌 Noto Sans SC 子集必有字形的符号例外（mdrender 同款约定：✓ 保持文字） */
const EMOJI_KEEP = new Set([0x2713]);

/** 增补平面 + Dingbats/箭头块里的 BMP emoji（子集必缺 → 删防豆腐；⚠ U+26A0 在块外，保留） */
const isDroppableEmoji = (cp) => (cp >= 0x1f000 && cp <= 0x1faff)
  || (cp >= 0x2b00 && cp <= 0x2bff)
  || (cp >= 0x2700 && cp <= 0x27bf && !EMOJI_KEEP.has(cp));

/**
 * Markdown 预归一（pandoc 之前）：
 * - 已知缺字形 emoji 映射为可渲染符号；
 * - 其余内嵌字体必缺的 emoji 直接删除防豆腐框。
 * 返回 { text, replaced, dropped }。
 */
export function normalizeEmojiForTypst(markdown) {
  const s = String(markdown ?? '');
  let out = '';
  let replaced = 0;
  let dropped = 0;
  let changed = false;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (EMOJI_MAP.has(ch)) {
      out += EMOJI_MAP.get(ch);
      replaced += 1;
      changed = true;
      continue;
    }
    if (isDroppableEmoji(cp)) {
      dropped += 1;
      changed = true;
      continue;
    }
    out += ch;
  }
  return changed ? { text: out, replaced, dropped } : { text: s, replaced: 0, dropped: 0 };
}

/**
 * 解包表格外的 #figure 包装（仅无 caption 的 align(center)[#table(...)] + kind: table 形态；
 * 带 caption 的表格保留 figure——caption 需要 figure 承载）。
 * 返回 { text, unwrapped }。
 */
export function unwrapTableFigures(src) {
  const s = String(src ?? '');
  let out = '';
  let i = 0;
  let unwrapped = 0;
  for (;;) {
    const f = s.indexOf('#figure(', i);
    if (f === -1) {
      out += s.slice(i);
      break;
    }
    const close = matchParen(s, f + 8); // '#figure(' 共 8 字符，'(' 在 f+7；从其后开始配对
    if (close === -1) {
      out += s.slice(i);
      break;
    }
    const inner = s.slice(f + 8, close);
    const table = extractInnerTable(inner);
    if (table == null) {
      out += s.slice(i, close + 1);
      i = close + 1;
      continue;
    }
    out += s.slice(i, f) + table;
    unwrapped += 1;
    i = close + 1;
  }
  return unwrapped > 0 ? { text: out, unwrapped } : { text: s, unwrapped: 0 };
}

/** 括号配对：返回与 start-1 处 '(' 配对的 ')' 下标；[...] 内容内的括号跳过；无匹配 -1 */
function matchParen(s, start) {
  let depth = 1;
  let bracket = 0;
  for (let j = start; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (bracket > 0) {
      if (c === '[') bracket++;
      else if (c === ']') bracket--;
      continue;
    }
    if (c === '[') bracket = 1;
    else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/** figure 内容为 align(center)[#table(...)] + 纯 kind: table 尾注时返回 #table(...) 调用串，否则 null */
function extractInnerTable(inner) {
  const m = /^\s*align\(center\)\[\s*(#table\()/.exec(inner);
  if (!m) return null;
  const tOpen = inner.indexOf('#table(');
  const tClose = matchParen(inner, tOpen + 7);
  if (tClose === -1) return null;
  const tail = inner.slice(tClose + 1).replace(/^\]\s*/, '').trim();
  if (!/^(,\s*kind:\s*table\s*)?$/.test(tail.replace(/^\s*,\s*/, ','))) return null;
  return inner.slice(tOpen, tClose + 1);
}

// ---------------------------------------------------------------------------
// 表格列宽：按内容比例生成百分比列宽并注入 typst 源
// ---------------------------------------------------------------------------

/** CJK/全角按 2 个单位计宽（与排版宽度近似成比例） */
function textUnits(s) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    w += (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xff00 && c <= 0xffef) || (c >= 0x3000 && c <= 0x303f)
      ? 2
      : 1;
  }
  return w;
}

/** 去掉 markdown 行内标记后取纯文本（`**`、`` ` ``、$..$ 留原文即可，宽度近似） */
const stripMdInline = (s) => String(s ?? '').replace(/`+/g, '').replace(/\*\*/g, '');

/**
 * 从 Markdown 解析 pipe 表格，返回每张表的列权重数组（[[w1,w2,..], …]，文档顺序）。
 * 只认「表头行 + --- 分隔行」的标准 pipe 表；fenced code 内的表格行跳过。
 */
export function collectPipeTables(markdown) {
  const lines = String(markdown ?? '').split('\n');
  const tables = [];
  let fence = false;
  let buf = [];
  const flush = () => {
    if (buf.length >= 2) {
      const widths = pipeTableWeights(buf);
      if (widths) tables.push(widths);
    }
    buf = [];
  };
  for (const line of lines) {
    const t = line.trim();
    if (/^(`{3,}|~{3,})/.test(t)) { fence = !fence; flush(); continue; }
    if (fence) continue;
    if (/^\|.*\|/.test(t)) { buf.push(t); continue; }
    flush();
  }
  flush();
  return tables;
}

/** 一个 pipe 表（含表头+分隔行+数据行）→ 各列归一化百分比（和为 100，保一位小数） */
function pipeTableWeights(rows) {
  const split = (line) => line.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
  const header = split(rows[0]);
  const sep = split(rows[1] ?? '');
  if (!rows[1] || !sep.every((c) => /^:?-+:?$/.test(c)) || sep.length !== header.length) return null;
  const n = header.length;
  const cells = rows.slice(2).map(split);
  const weights = [];
  for (let ci = 0; ci < n; ci++) {
    let w = textUnits(stripMdInline(header[ci] ?? ''));
    for (const r of cells) w = Math.max(w, textUnits(stripMdInline(r[ci] ?? '')));
    weights.push(w);
  }
  // 归一化 → 保底 MIN% → 上限 MAX% → 剩余量按比例再分摊（保底要在归一化之后才不被稀释）
  const MIN = 10; // ~50pt：4 字中文列（如「调整角色」）不至一字一行
  const MAX = 42;
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  let pct = weights.map((w) => (w / sum) * 100);
  const floored = pct.map((p) => Math.min(MAX, Math.max(MIN, p)));
  const locked = floored.map((p, i) => (pct[i] < MIN || pct[i] > MAX));
  const lockSum = floored.reduce((a, p, i) => a + (locked[i] ? p : 0), 0);
  if (lockSum >= 100) return roundedEven(n); // 保底/封顶总和超 100（多列窄表）：回退等分
  const freeSum = floored.reduce((a, p, i) => a + (locked[i] ? 0 : p), 0) || 1;
  const freePool = Math.max(0, 100 - lockSum);
  pct = floored.map((p, i) => (locked[i] ? p : (p / freeSum) * freePool));
  const rounded = pct.map((p) => Math.round(p * 10) / 10);
  // 修正舍入误差：% 列宽总和必须恰为 100，否则整表会缩窄/溢出容器
  const acc = rounded.reduce((a, b) => a + b, 0);
  rounded[rounded.length - 1] = Math.round((rounded[rounded.length - 1] + (100 - acc)) * 10) / 10;
  return rounded;
}

/** 等分百分比（和恰为 100） */
function roundedEven(n) {
  const base = Math.floor((1000 / n)) / 10;
  const out = Array.from({ length: n }, () => base);
  out[n - 1] = Math.round((100 - base * (n - 1)) * 10) / 10;
  return out;
}

/**
 * 把列宽依次注入 typst 源里的 #table(columns: (...))（文档顺序）。
 * 数量不匹配（pandoc 没吐出同数量的表）时原样返回——宁可等宽也别错位。
 */
export function applyColumnWidths(src, tables) {
  const s = String(src ?? '');
  const re = /columns:\s*\([^)]*\)/g;
  const found = [...s.matchAll(re)];
  if (!tables.length || found.length !== tables.length) return { text: s, applied: 0 };
  let i = 0;
  const text = s.replace(re, () => `columns: (${tables[i++].join('%, ')}%,)`);
  return { text, applied: i };
}

// ---------------------------------------------------------------------------
// 长不可断 ASCII 串插零宽空格（U+200B，正文语境是隐形断点，不是字形）
// ---------------------------------------------------------------------------

const ZW = '\u200B';
// 注意：字符类绝不含反斜杠/下划线紧邻转义序列（\_\\u 等被插断会让 `\` 转义 ZWSP、
// 裸露的 _ 变成 emphasis 起始符 → unclosed delimiter）；label <…> 与行内 `…` 同样跳过。
const RUN_RE = /[A-Za-z0-9][A-Za-z0-9./:_=$@%&+?!~^\u00a1-\u00ff-]{10,}[A-Za-z0-9]/g;
const RUN_SEP_RE = /[./:_=$@%&+?!~^-]/g;
const IDENT_RE = /(?<![A-Za-z0-9_.$#`[\])\\])[A-Za-z0-9_]{20,}(?![A-Za-z0-9_.$#[\]`\\])/g;
const LABEL_RE = /<[^<>\n]*>/g;

/**
 * 在 typst 源的长 ASCII 串内插零宽空格断点（typst 只在空格/CJK 处断行，
 * `actions.ts:549/796/717/1359/579` 这类长串会把窄列撑爆压到邻列）。
 * - 跳过 fenced code 块、行内 `code`（raw 内容按字形渲染，DejaVu Mono 无 ZWSP 字形）、
 *   label <…>（代码语境，ZWSP 非法）与 `\` 转义序列；
 * - 规则 1：≥12 字符且含 ≥2 个标点分隔符的串 → 每个分隔符后插 ZWSP；
 * - 规则 2：≥20 字符纯标识符 → 每 10 字符插一个 ZWSP（前后不得是代码语法字符）。
 * 返回 { text, inserted }。
 */
export function insertBreakPoints(src) {
  const lines = String(src ?? '').split('\n');
  let fence = false;
  let inserted = 0;
  const out = lines.map((line) => {
    const t = line.trimStart();
    if (/^(`{3,}|~{3,})/.test(t)) { fence = !fence; return line; }
    if (fence) return line;
    // 行内先按 label <…> 切，再按 raw `…` 奇偶切，只处理非 label 且非 raw 的段
    const byLabel = String(line).split(LABEL_RE);
    const labelParts = String(line).match(LABEL_RE) ?? [];
    for (let li = 0; li < byLabel.length; li++) {
      const seg = byLabel[li];
      const parts = seg.split('`');
      for (let pi = 0; pi < parts.length; pi += 2) {
        parts[pi] = parts[pi]
          .replace(RUN_RE, (run) => {
            const seps = (run.match(RUN_SEP_RE) || []).length;
            if (seps < 2) return run;
            inserted += seps;
            return run.replace(RUN_SEP_RE, `$&${ZW}`);
          })
          .replace(IDENT_RE, (w) => {
            let r = '';
            for (let k = 0; k < w.length; k += 10) {
              r += w.slice(k, k + 10);
              if (k + 10 < w.length) { r += ZW; inserted += 1; }
            }
            return r;
          });
      }
      byLabel[li] = parts.join('`');
    }
    // 重组：段与 label 交替放回
    let res = '';
    for (let li = 0; li < byLabel.length; li++) {
      res += byLabel[li];
      if (li < labelParts.length) res += labelParts[li];
    }
    return res;
  });
  return inserted > 0 ? { text: out.join('\n'), inserted } : { text: String(src ?? ''), inserted: 0 };
}

/**
 * pandoc typst 源码后处理全链（解包 figure → 注入内容比例列宽 → 插零宽断点）。
 * 抽成单入口：mdtypst.js 只把这一个函数的返回值交给编译器，
 * 杜绝「后处理算了、编译用的还是原始 source」的接线错误（真实踩过）。
 */
/** 返回纯字符串（编译器入参），不是 { text } 包装——包装对象插值会变成 [object Object] */
export function postProcessTypstSource(source, tables) {
  const { text: unwrapped } = unwrapTableFigures(source);
  const { text: sized } = applyColumnWidths(unwrapped, tables);
  return insertBreakPoints(sized).text;
}
