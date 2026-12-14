// 「更多」工具族共享 UI 助手：结果卡片（下载/ZIP/历史）、参数卡、选择器、链接二维码缩略图。
// 目标：让各工具控制器只写「参数表单 + 调引擎」的差异化部分。
import { iconNode } from '../../components/icons.js';
import {
  button, progressCard, warningsBox, toast, openModal,
} from '../../components/ui.js';
import { fmtBytes } from '../../core/format.js';
import { recordTaskOrButton, recordNote, capturePageForm } from '../../core/tasklog.js';
import { downloadArtifact, downloadZip } from '../../core/download.js';
import { copyArtifactButton, shareArtifactButton } from '../../core/clipboard-file.js';
import { qrMatrix, qrToCanvas } from '../../core/qr.js';

/** 参数卡片：<div class=card><div class=card-body>…</div></div>，返回 {card, body} */
export function paramsCard() {
  const card = document.createElement('div');
  card.className = 'card';
  card.style.marginTop = '14px';
  const body = document.createElement('div');
  body.className = 'card-body';
  card.appendChild(body);
  return { card, body };
}

/**
 * 标准结果卡片：统计行 + 产物列表（逐个下载）+ ZIP/历史按钮 + 警告。
 * @param {{arts:Array, summary?:object, toolId:string, toolName:string, docNames:string[], options?:object, el?:HTMLElement, extraNote?:string}} p
 */
export function resultCard(p) {
  const arts = p.arts || [];
  const card = document.createElement('div');
  card.className = 'card';
  const ib = document.createElement('div');
  ib.className = 'card-body';
  const kv = document.createElement('div');
  kv.className = 'kv';
  const b = document.createElement('b');
  b.appendChild(iconNode('success'));
  const bits = Object.entries(p.summary || {}).map(([k, v]) => `${k} ${v}`);
  b.appendChild(document.createTextNode(` 处理完成：${arts.length} 个文件${bits.length ? ` · ${bits.join(' · ')}` : ''}`));
  kv.appendChild(b);
  ib.appendChild(kv);
  const list = document.createElement('div');
  list.style.marginTop = '10px';
  arts.forEach((art, i) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'result-artifact';
    const ico = document.createElement('span');
    ico.className = 'ra-ico';
    ico.replaceChildren(iconNode('doc'));
    const info = document.createElement('div');
    info.className = 'ra-info';
    const nm = document.createElement('div');
    nm.className = 'ra-name';
    nm.textContent = art.name;
    nm.title = art.name;
    const meta = document.createElement('div');
    meta.className = 'ra-meta';
    meta.textContent = `${arts.length > 1 ? `${i + 1} · ` : ''}${fmtBytes(art.bytes.byteLength ?? art.bytes.size ?? 0)}`;
    info.append(nm, meta);
    rowEl.append(ico, info, shareArtifactButton(art), copyArtifactButton(art), button('下载', 'btn-outline btn-sm', () => downloadArtifact(art)));
    list.appendChild(rowEl);
  });
  ib.appendChild(list);
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;margin-top:12px;flex-wrap:wrap';
  if (arts.length > 1) {
    actions.appendChild(button('打包下载 ZIP', 'btn-primary', () => downloadZip(arts, `${p.toolName}.zip`)));
  }
  // 任务自动记录：完整参数 + 输入/输出文件 + 表单快照（自动记录关闭时退回手动按钮）
  recordTaskOrButton({
    tool: p.toolId, toolName: p.toolName,
    docNames: p.docNames || [],
    options: p.options ?? null,
    docs: p.inputs,
    arts,
    warnings: p.warnings,
    form: capturePageForm(),
  }).then((btn) => {
    if (btn) actions.appendChild(btn);
    else card.appendChild(recordNote());
  }).catch(() => { /* 记录失败不阻塞结果展示 */ });
  ib.appendChild(actions);
  if (p.extraNote) {
    const note = document.createElement('div');
    note.className = 'note';
    note.style.marginTop = '8px';
    note.textContent = p.extraNote;
    ib.appendChild(note);
  }
  const w = warningsBox(p.warnings);
  if (w) ib.appendChild(w);
  card.appendChild(ib);
  return card;
}

/** 执行包装：进度卡 + 错误提示（工具 run 的统一样板） */
export function runWithProgress(container, fn) {
  const box = document.createElement('div');
  box.style.marginTop = '14px';
  return async () => {
    container.replaceChildren(box);
    box.replaceChildren();
    const pc = progressCard();
    box.appendChild(pc.el);
    pc.set(5, '开始处理…');
    const t0 = Date.now();
    try {
      const res = await fn((pct, stage) => pc.set(pct, stage || '处理中…'));
      pc.done();
      return { res, ms: Date.now() - t0 };
    } catch (e) {
      pc.error(e.message);
      if (e.code !== 'ERR_CANCELLED') toast(e.message, 'error');
      return null;
    }
  };
}

// ---- 链接二维码缩略图（文件床 / 图床 / 文本床共用） ----
// 只在本地 canvas 生成（core/qr.js），零网络请求；同一 URL 的 dataURL 模块级缓存。

/** 缩略图 dataURL 缓存：键 = 链接原文，值 = PNG dataURL（同链接多行/重渲染不重绘） */
export const qrThumbCache = new Map();

/** 按内容长度选纠错级别：超长链接（带签名参数的直链常见）降到 L 提升容量（纯函数，node 可测） */
export function qrEcLevelFor(text) {
  return String(text || '').length > 1800 ? 'L' : 'M';
}

/** 放大视图「下载 PNG」的文件名：host + 路径末段安全化（纯函数，node 可测） */
export function qrDownloadName(url) {
  let base = '';
  try {
    const u = new URL(url);
    const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    base = [u.hostname, seg].filter(Boolean).join('-');
  } catch {
    base = String(url || '').trim().slice(0, 60);
  }
  const safe = base.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  const stem = safe || 'qrcode';
  // 路径末段已带 .png 扩展名时不再重复追加
  return /\.png$/i.test(stem) ? stem : `${stem}.png`;
}

/** 生成 PNG dataURL（DOM 仅在函数体内触碰）；失败返回 null */
function qrDataUrl(text, scale) {
  try {
    const matrix = qrMatrix(text, qrEcLevelFor(text));
    return qrToCanvas(matrix, { scale }).toDataURL('image/png');
  } catch {
    return null; // 超长等无法编码的内容：不显示二维码，不阻塞链接行
  }
}

/** 放大视图：大图 canvas + 「下载 PNG」+ 复制链接（openModal 底部抽屉，移动端贴边） */
function openQrZoom(url) {
  let canvas;
  try {
    const matrix = qrMatrix(url, qrEcLevelFor(url));
    canvas = qrToCanvas(matrix, { scale: 10 });
  } catch {
    return;
  }
  canvas.style.cssText = 'width:min(320px,72vw);height:auto;display:block;margin:0 auto;'
    + 'border:1px solid var(--border);border-radius:10px;background:#fff';
  const body = document.createElement('div');
  const link = document.createElement('div');
  link.className = 'hint';
  link.style.cssText = 'word-break:break-all;margin:10px 0 0;text-align:center';
  link.textContent = url; // 用户值走 textContent
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap';
  actions.appendChild(button('复制二维码链接', 'btn-outline', async () => {
    try { await navigator.clipboard.writeText(url); toast('已复制到剪贴板'); }
    catch { toast('复制失败', 'error'); }
  }));
  actions.appendChild(button('下载二维码', 'btn-primary', () => {
    canvas.toBlob((blob) => {
      if (!blob) { toast('生成 PNG 失败', 'error'); return; }
      const a = document.createElement('a');
      const href = URL.createObjectURL(blob);
      a.href = href;
      a.download = qrDownloadName(url);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 5000);
    }, 'image/png');
  }));
  body.append(canvas, link, actions);
  openModal('分享链接二维码', body);
}

/**
 * 链接二维码缩略图按钮：白底黑码 + 主题边框圆角，点击弹出放大视图（大图 + 下载 PNG + 复制）。
 * 显示尺寸用 clamp 随视口收缩（375×812 手机仿真约 52px），不挤爆链接行。
 * @param {string} url 分享链接
 * @returns {HTMLElement} 可直接插入链接行的按钮；内容无法编码时返回隐藏占位 span
 */
export function qrThumb(url, { size = 64 } = {}) {
  let dataUrl = qrThumbCache.get(url);
  if (dataUrl === undefined) {
    dataUrl = qrDataUrl(url, 4);
    if (dataUrl) qrThumbCache.set(url, dataUrl);
  }
  const wrap = document.createElement(dataUrl ? 'button' : 'span');
  if (!dataUrl) {
    wrap.style.display = 'none';
    return wrap;
  }
  wrap.type = 'button';
  wrap.className = 'upload-qr-thumb';
  wrap.setAttribute('aria-label', '放大二维码');
  wrap.title = '点击放大二维码';
  wrap.style.cssText = `flex-shrink:0;align-self:center;border:1px solid var(--border);`
    + `border-radius:calc(var(--radius-sm) + 2px);padding:3px;background:#fff;cursor:zoom-in;`
    + `line-height:0;transition:border-color .15s`;
  const img = document.createElement('img');
  img.alt = ''; // 装饰性图，可访问名由按钮 aria-label 提供
  img.draggable = false;
  img.style.cssText = `width:clamp(44px, 14vw, ${size}px);height:clamp(44px, 14vw, ${size}px);`
    + 'display:block;border-radius:calc(var(--radius-sm) - 1px);image-rendering:pixelated';
  img.src = dataUrl;
  wrap.appendChild(img);
  wrap.addEventListener('click', () => openQrZoom(url));
  return wrap;
}
