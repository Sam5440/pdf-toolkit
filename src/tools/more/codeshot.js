// 代码截图（更多 · 实用工具）：源码 → 精美分享图，纯本地 Canvas 直绘，零网络。
// 对齐 CodeImage / Carbon 的核心能力：语法高亮主题、行号与起始行号、指定行高亮、
// macOS/Windows 窗口栏、纯色/渐变/透明背景、圆角投影、1x/2x/3x 导出。
// 相对参考实现的增强：mdhl 高亮引擎与 md2pdf 同源（token 级着色）、Canvas 直绘
// （不依赖 html-to-image 的 DOM 快照，长代码性能稳定）、额外导出矢量 SVG。
// 渲染模型在 codeshot-core.js（node 可测）；本模块只做 UI 与字体测量。
import { registerTool } from '../core.js';
import hljs from 'highlight.js/lib/core';
import makefile from 'highlight.js/lib/languages/makefile';
import perl from 'highlight.js/lib/languages/perl';
import scala from 'highlight.js/lib/languages/scala';
import objectivec from 'highlight.js/lib/languages/objectivec';
import haskell from 'highlight.js/lib/languages/haskell';
import elixir from 'highlight.js/lib/languages/elixir';
import clojure from 'highlight.js/lib/languages/clojure';
import graphql from 'highlight.js/lib/languages/graphql';
import http from 'highlight.js/lib/languages/http';
import powershell from 'highlight.js/lib/languages/powershell';
import dart from 'highlight.js/lib/languages/dart';
import r from 'highlight.js/lib/languages/r';
import vim from 'highlight.js/lib/languages/vim';
import nginx from 'highlight.js/lib/languages/nginx';
import plaintext from 'highlight.js/lib/languages/plaintext';
// mdhl 已注册 25 常用语言；此处补充代码截图特有的长尾语言（hljs 单例，全局生效）
for (const [name, def] of Object.entries({
  makefile, perl, scala, objectivec, haskell, elixir, clojure, graphql, http,
  powershell, dart, r, vim, nginx, plaintext,
})) hljs.registerLanguage(name, def);

import { field, select, numberInput, textInput, checkbox, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import {
  LANGS, THEMES, GRADIENTS, FONTS, themeById, fontById, guessLang,
  parseLineSpec, expandTabs, computeLayout, drawShot, toSvg, shotFileName,
  codeToLines,
} from './codeshot-core.js';

const SAMPLE_CODE = [
  '// 代码截图 —— 把源码变成一张精美的分享图',
  'function fib(n) {',
  '  return n < 2 ? n : fib(n - 1) + fib(n - 2);',
  '}',
  'const seq = Array.from({ length: 10 }, (_, i) => fib(i));',
  'console.log(`fib: ${seq.join(", ")}`); // 0, 1, 1, 2, 3, 5 …',
].join('\n');

const IMPORT_ACCEPT = [
  '.txt', '.md', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.rb', '.php',
  '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.cc', '.hpp', '.cs', '.go', '.rs',
  '.json', '.yml', '.yaml', '.xml', '.html', '.htm', '.css', '.scss', '.less', '.sql',
  '.sh', '.bash', '.zsh', '.lua', '.toml', '.ini', '.env', '.pl', '.scala', '.m', '.mm',
  '.hs', '.ex', '.exs', '.clj', '.graphql', '.gql', '.http', '.ps1', '.dart', '.r',
  '.vim', '.nginx', '.conf', '.mk', '.dockerfile', '.diff', '.patch', '.log', '.gitignore',
].join(',');

// 单例测量上下文（模块级复用，避免每次预览重建 canvas）
let mctx = null;
function measurer(stack, fontSize) {
  if (!mctx) mctx = document.createElement('canvas').getContext('2d');
  mctx.font = `${fontSize}px ${stack}`;
  return (t) => mctx.measureText(t).width;
}

registerTool({
  id: 'codeshot',
  name: '代码截图',
  group: 'm-util',
  desc: '源码渲染为精美分享图：高亮主题、行号、行高亮、窗口栏、渐变背景，导出 PNG/SVG',
  accepts: 'image',
  multiple: false,
  render(container) {
    const st = {
      lang: 'auto', themeId: 'github-dark', chrome: 'mac', title: 'fib.js',
      lineNums: true, startNum: 1, hlSpec: '2-3',
      bgMode: 'gradient', gradientId: 'violet', solid: '#0f172a',
      pad: 48, radius: 12, shadow: true, accent: '#f59e0b',
      fontSize: 14, lineHeight: 1.6, tabW: 2, fontId: 'system', scale: 2,
    };

    const { card, body } = paramsCard();

    // ---- 代码卡 ----
    const ta = document.createElement('textarea');
    ta.value = SAMPLE_CODE;
    ta.rows = 10;
    ta.spellcheck = false;
    ta.setAttribute('data-codeshot-code', '');
    ta.setAttribute('aria-label', '源代码');
    ta.style.cssText = 'font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;'
      + 'line-height:1.55;min-height:180px;resize:vertical;white-space:pre;overflow-x:auto';
    body.appendChild(field('源代码', ta, '粘贴或输入任意源码；长行不换行，画布随最宽行自适应'));

    const langSel = select(LANGS.map(([v, l]) => ({ value: v, label: l })), 'auto');
    langSel.setAttribute('data-codeshot-lang', '');
    const tabSel = select([
      { value: '2', label: '2 空格' }, { value: '4', label: '4 空格' }, { value: '8', label: '8 空格' },
    ], '2');
    const importRow = document.createElement('div');
    importRow.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    const fileInp = document.createElement('input');
    fileInp.type = 'file';
    fileInp.accept = IMPORT_ACCEPT;
    fileInp.setAttribute('data-codeshot-import', '');
    importRow.append(field('语言', langSel), field('Tab 宽度', tabSel), field('从文件导入', fileInp, '按扩展名自动识别语言与窗口标题'));
    body.appendChild(importRow);

    // ---- 样式卡 ----
    const { card: card2, body: body2 } = paramsCard();
    const ttl = document.createElement('div');
    ttl.className = 'kv';
    ttl.innerHTML = '<b>外观样式</b>'; // 静态模板
    body2.appendChild(ttl);

    const themeSel = select(THEMES.map((t) => ({ value: t.id, label: t.name })), st.themeId);
    themeSel.setAttribute('data-codeshot-theme', '');
    const chromeSel = select([
      { value: 'mac', label: 'macOS 红绿灯' },
      { value: 'windows', label: 'Windows 标题栏' },
      { value: 'none', label: '无窗口栏' },
    ], 'mac');
    chromeSel.setAttribute('data-codeshot-chrome', '');
    const titleInp = textInput(st.title, 'untitled.js');
    titleInp.setAttribute('data-codeshot-title', '');
    const r1 = document.createElement('div');
    r1.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    r1.append(field('配色主题', themeSel), field('窗口样式', chromeSel), field('窗口标题', titleInp));
    body2.appendChild(r1);

    const fontSel = select(FONTS.map((f) => ({ value: f.id, label: f.label })), 'system');
    const fsInp = numberInput(st.fontSize, { min: 10, max: 28, step: 1 });
    const lhInp = numberInput(st.lineHeight, { min: 1.2, max: 2.2, step: 0.1 });
    const r2 = document.createElement('div');
    r2.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    r2.append(field('字体', fontSel, '按本机已安装字体回退渲染'), field('字号（px）', fsInp), field('行高倍率', lhInp));
    body2.appendChild(r2);

    const numsChk = checkbox('显示行号', true);
    const startInp = numberInput(1, { min: 1, max: 99999, step: 1 });
    const hlInp = textInput('2-3', '如 2,5-8,12');
    hlInp.setAttribute('data-codeshot-hl', '');
    const accentInp = document.createElement('input');
    accentInp.type = 'color';
    accentInp.value = st.accent;
    accentInp.setAttribute('data-codeshot-accent', '');
    const r3 = document.createElement('div');
    r3.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start';
    r3.append(numsChk, field('起始行号', startInp), field('高亮行', hlInp, '留空不高亮；示例 2,5-8'), field('高亮颜色', accentInp));
    body2.appendChild(r3);

    const bgSel = select([
      { value: 'gradient', label: '渐变背景' },
      { value: 'solid', label: '纯色背景' },
      { value: 'transparent', label: '透明背景' },
    ], 'gradient');
    bgSel.setAttribute('data-codeshot-bgmode', '');
    const gradSel = select(GRADIENTS.map((g) => ({ value: g.id, label: g.name })), 'violet');
    gradSel.setAttribute('data-codeshot-gradient', '');
    const solidInp = document.createElement('input');
    solidInp.type = 'color';
    solidInp.value = st.solid;
    solidInp.setAttribute('data-codeshot-solid', '');
    const r4 = document.createElement('div');
    r4.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    r4.append(field('背景', bgSel), field('渐变样式', gradSel), field('背景色', solidInp));
    body2.appendChild(r4);

    const padInp = numberInput(st.pad, { min: 12, max: 200, step: 2 });
    const radInp = numberInput(st.radius, { min: 0, max: 28, step: 1 });
    const shadowChk = checkbox('卡片投影', true);
    const scaleSel = select([
      { value: '1', label: '1x（原始）' }, { value: '2', label: '2x（推荐）' }, { value: '3', label: '3x（超清）' },
    ], '2');
    const r5 = document.createElement('div');
    r5.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start';
    r5.append(field('外边距（px）', padInp), field('圆角（px）', radInp), shadowChk, field('导出倍率', scaleSel));
    body2.appendChild(r5);

    const genPngBtn = button('生成 PNG 图片', 'btn-primary', () => generate('png'));
    genPngBtn.setAttribute('data-codeshot-png', '');
    genPngBtn.style.cssText = 'width:100%;margin-top:14px';
    const genSvgBtn = button('导出 SVG 图片', 'btn-outline', () => generate('svg'));
    genSvgBtn.style.cssText = 'width:100%;margin-top:8px';

    const preview = document.createElement('div');
    preview.setAttribute('data-codeshot-preview', '');
    preview.style.cssText = 'display:flex;justify-content:center;padding:12px 0;margin-top:4px';
    const resultBox = document.createElement('div');

    container.append(card, card2, genPngBtn, genSvgBtn, preview, resultBox);

    // ---- 渲染管线：读表单 → 展开 Tab → 高亮 → 布局 → 绘制 ----
    function readForm() {
      return {
        code: ta.value,
        lang: langSel.value,
        tabW: Number(tabSel.value) || 2,
        theme: themeById(themeSel.value),
        chrome: chromeSel.value,
        title: titleInp.value,
        font: fontById(fontSel.value),
        fontSize: Math.min(28, Math.max(10, Number(fsInp.value) || 14)),
        lineHeight: Math.min(2.2, Math.max(1.2, Number(lhInp.value) || 1.6)),
        showLineNums: numsChk.querySelector('input').checked,
        startNum: Math.max(1, Math.floor(Number(startInp.value) || 1)),
        hlSpec: hlInp.value,
        accent: accentInp.value,
        bgMode: bgSel.value,
        gradient: gradSel.value,
        solid: solidInp.value,
        pad: Math.min(200, Math.max(12, Number(padInp.value) || 48)),
        radius: Math.min(28, Math.max(0, Number(radInp.value) || 0)),
        shadow: shadowChk.querySelector('input').checked,
        scale: Number(scaleSel.value) || 2,
      };
    }

    /** 表单 → {lines, highlight, error?}；行号串非法时返回 error（UI 展示，不抛出） */
    function buildModel(f) {
      let highlight = [];
      try {
        highlight = parseLineSpec(f.hlSpec);
      } catch (e) {
        return { error: e.message };
      }
      const code = expandTabs(f.code, f.tabW);
      const langParam = f.lang === 'auto' ? '' : f.lang;
      return { lines: codeToLines(code, langParam), highlight };
    }

    function shotOptions(f, model) {
      return {
        lines: model.lines,
        bgMode: f.bgMode, gradient: f.gradient, solid: f.solid,
        chrome: f.chrome, title: f.title,
        showLineNums: f.showLineNums, startNum: f.startNum,
        accent: f.accent, shadow: f.shadow, fontStack: f.font.stack,
      };
    }

    function renderPreview() {
      const f = readForm();
      const model = buildModel(f);
      if (model.error) {
        const hint = document.createElement('div');
        hint.className = 'hint';
        hint.style.color = 'var(--danger, #dc2626)';
        hint.textContent = model.error;
        preview.replaceChildren(hint);
        return null;
      }
      const measure = measurer(f.font.stack, f.fontSize);
      const L = computeLayout({
        lines: model.lines, theme: f.theme, chrome: f.chrome,
        showLineNums: f.showLineNums, startNum: f.startNum, highlight: model.highlight,
        pad: f.pad, fontSize: f.fontSize, lineHeight: f.lineHeight, radius: f.radius,
        measure,
      });
      const canvas = document.createElement('canvas');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(L.width * dpr));
      canvas.height = Math.max(1, Math.round(L.height * dpr));
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      drawShot(ctx, L, shotOptions(f, model));
      canvas.style.cssText = 'max-width:100%;height:auto;border:1px solid var(--border);border-radius:8px';
      preview.replaceChildren(canvas);
      return { L, f, model };
    }

    /** 导出倍率守卫：canvas 单边上限 8192，超出自动降倍并提示 */
    function clampScale(scale, L) {
      const cap = Math.floor(8192 / Math.max(L.width, L.height));
      const s = Math.max(1, Math.min(scale, cap));
      if (s < scale) toast(`图片过大，导出倍率自动降为 ${s}x`, 'error', 4000);
      return s;
    }

    async function generate(kind) {
      const f = readForm();
      if (!f.code.trim()) {
        toast('请输入源代码', 'error');
        return;
      }
      const model = buildModel(f);
      if (model.error) {
        toast(model.error, 'error', 5000);
        return;
      }
      const measure = measurer(f.font.stack, f.fontSize);
      const L = computeLayout({
        lines: model.lines, theme: f.theme, chrome: f.chrome,
        showLineNums: f.showLineNums, startNum: f.startNum, highlight: model.highlight,
        pad: f.pad, fontSize: f.fontSize, lineHeight: f.lineHeight, radius: f.radius,
        measure,
      });
      let art;
      try {
        if (kind === 'svg') {
          const svg = toSvg(L, shotOptions(f, model));
          art = {
            name: shotFileName(f.title, 'svg'),
            mime: 'image/svg+xml',
            bytes: new TextEncoder().encode(svg),
          };
        } else {
          const s = clampScale(f.scale, L);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(L.width * s));
          canvas.height = Math.max(1, Math.round(L.height * s));
          const ctx = canvas.getContext('2d');
          ctx.scale(s, s);
          drawShot(ctx, L, shotOptions(f, model));
          const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
          if (!blob) throw new Error('PNG 编码失败');
          art = {
            name: shotFileName(f.title, 'png'),
            mime: 'image/png',
            bytes: new Uint8Array(await blob.arrayBuffer()),
          };
        }
      } catch (e) {
        toast(e.message || '生成失败', 'error', 5000);
        return;
      }
      addResultArtifacts([art]);
      const opts = {
        lang: f.lang, theme: f.theme.id, chrome: f.chrome, title: f.title,
        lineNumbers: f.showLineNums, startLine: f.startNum, highlight: f.hlSpec.trim() || null,
        background: f.bgMode === 'gradient' ? `gradient:${f.gradient}` : f.bgMode === 'solid' ? f.solid : 'transparent',
        padding: f.pad, radius: f.radius, shadow: f.shadow,
        fontSize: f.fontSize, lineHeight: f.lineHeight, tabWidth: f.tabW,
        font: f.font.id, scale: f.bgMode === 'transparent' || kind === 'svg' ? 1 : f.scale,
      };
      resultBox.replaceChildren(resultCard({
        arts: [art],
        summary: kind === 'svg' ? { 格式: 'SVG 矢量' } : { 格式: 'PNG' },
        toolId: 'codeshot', toolName: '代码截图',
        docNames: [],
        options: opts,
      }));
      resultBox.firstChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // ---- 联动 ----
    let timer = 0;
    const schedulePreview = () => {
      clearTimeout(timer);
      timer = setTimeout(renderPreview, 120);
    };
    for (const el of [ta, langSel, tabSel, themeSel, chromeSel, titleInp, fontSel, fsInp, lhInp, startInp, hlInp, accentInp, bgSel, gradSel, solidInp, padInp, radInp, scaleSel]) {
      el.addEventListener('input', schedulePreview);
      el.addEventListener('change', schedulePreview);
    }
    numsChk.querySelector('input').addEventListener('change', schedulePreview);
    shadowChk.querySelector('input').addEventListener('change', schedulePreview);
    bgSel.addEventListener('change', () => {
      gradSel.disabled = bgSel.value === 'transparent';
      gradSel.style.opacity = bgSel.value === 'gradient' ? '' : '0.45';
      solidInp.style.opacity = bgSel.value === 'solid' ? '' : '0.45';
      schedulePreview();
    });

    fileInp.addEventListener('change', async () => {
      const file = fileInp.files?.[0];
      if (!file) return;
      let text;
      try {
        text = await file.text();
      } catch {
        toast('无法读取该文件，请换纯文本代码文件', 'error');
        return;
      }
      ta.value = text;
      const guessed = guessLang(file.name);
      titleInp.value = file.name;
      if (guessed !== 'auto') langSel.value = guessed;
      renderPreview();
    });

    renderPreview();
  },
});
