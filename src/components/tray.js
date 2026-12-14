// 右侧暂存区面板：上传/生成结果自动入架（PDF、图片与其他产物），支持文件夹分组
// （类文件管理：新建/重命名/拖动/删除），可拖拽到左侧编辑区选取，列表/封面双视图，
// 单件与一键预览全部。全局单例：跨页面导航共享同一个 DOM 节点；内容经 IndexedDB
// 持久化，刷新后自动恢复。
import { esc, fmtBytes, fmtTrayTime, sanitizeFilename } from '../core/format.js';
import {
  trayItems, trayCount, trayBytes, trayFolders, removeFromTray, clearTray,
  onTrayChange, TRAY_MIME, getTrayItem, isPdf, isPreviewable, addFilesToTray,
  createTrayFolder, setTrayItemFolder, renameTrayFolder, removeTrayFolder,
  renameTrayItem, normalizeFolderPath, trayTypeLabel, compareTrayItems,
} from '../core/tray.js';
import { pickFiles, validateFile } from '../core/files.js';
import { sendToActivePanel } from './input.js';
import { toast, button, openModal, confirmDialog } from './ui.js';
import { iconNode } from './icons.js';
import { downloadArtifact, downloadZip } from '../core/download.js';
import { copyArtifactButton, shareArtifactButton } from '../core/clipboard-file.js';
import { ensureDoc, run } from '../core/engine.js';

const COLLAPSE_KEY = 'pdftoolkit.tray.collapsed';
const VIEW_KEY = 'pdftoolkit.tray.view';
const TRAY_WIDTH_KEY = 'pdftoolkit.tray.width';
const TRAY_WIDTH_MIN = 260;
const TRAY_WIDTH_MAX = 1040;
const PREVIEW_DPI = 64;
const COVER_DPI = 40;

// 详情视图排序态（会话内记忆）
const detailsSort = { key: 'added', dir: -1 };

// 封面缓存：`${id}:${size}` → {dataUrl|objectUrl, w, h}（模块级，跨导航复用）
const coverCache = new Map();
// 页数缓存：id → 页数
const pageCache = new Map();

/** 引擎用的伪文档（file 在内存中，doc.open 走同一个 worker 池） */
function pseudoDoc(item) {
  return { id: `traydoc_${item.id}`, name: item.name, size: item.size, file: item.file };
}

/** 确保拿到页数（缓存），失败返回 null；非 PDF 不适用 */
async function pageCountOf(item) {
  if (!isPdf(item.name, item.mime)) return null;
  if (pageCache.has(item.id)) return pageCache.get(item.id);
  try {
    const info = await ensureDoc(pseudoDoc(item));
    pageCache.set(item.id, info.pageCount);
    return info.pageCount;
  } catch {
    return null;
  }
}

/** 渲染某页为 canvas（失败抛错） */
async function renderPage(item, page, dpi) {
  const r = await run('doc.render', { docId: pseudoDoc(item).id, page, dpi, bg: '#ffffff' }, {}, new Map([[pseudoDoc(item).id, pseudoDoc(item)]]));
  const canvas = document.createElement('canvas');
  canvas.width = r.width;
  canvas.height = r.height;
  canvas.getContext('2d').drawImage(r.bitmap, 0, 0);
  r.bitmap.close?.();
  return canvas;
}

// ---- 封面懒加载（封面视图） ----
let coverIO = null;

function observeCover(card, item) {
  if (!coverIO) {
    coverIO = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        coverIO.unobserve(en.target);
        drawCover(en.target._trayItem, en.target);
      }
    }, { rootMargin: '260px' });
  }
  card._trayItem = item;
  coverIO.observe(card);
}

async function drawCover(item, holder) {
  const key = `${item.id}:${item.size}`;
  const cached = coverCache.get(key);
  if (cached) return paintCover(holder, cached);
  // 图片文件直接用自身作为封面（objectURL），不走引擎渲染
  if (/^image\//.test(item.mime || '') && !isPdf(item.name, item.mime)) {
    const url = URL.createObjectURL(item.file);
    const data = { objectUrl: url };
    coverCache.set(key, data);
    paintCover(holder, data);
    return;
  }
  try {
    const canvas = await renderPage(item, 0, COVER_DPI);
    const data = { dataUrl: canvas.toDataURL('image/webp', 0.8), w: canvas.width, h: canvas.height };
    coverCache.set(key, data);
    pageCountOf(item).then(() => refreshIfVisible(item));
    paintCover(holder, data);
  } catch {
    holder.innerHTML = '';
    const ico = document.createElement('span');
    ico.className = 'tray-cover-fallback';
    ico.appendChild(iconNode('doc'));
    holder.appendChild(ico);
  }
}

function paintCover(holder, data) {
  holder.innerHTML = '';
  const img = document.createElement('img');
  img.src = data.objectUrl || data.dataUrl;
  img.alt = '';
  img.draggable = false;
  holder.appendChild(img);
}

/** 封面就绪后如果该卡片当前可见则刷新一次（补页数徽标） */
function refreshIfVisible(item) {
  if (!railEl || document.body.contains(railEl) === false) return;
  const badge = railEl.querySelector(`[data-tray-pages="${item.id}"]`);
  if (badge && pageCache.has(item.id)) badge.textContent = `${pageCache.get(item.id)} 页`;
}

// ---- 预览（单件 / 一键全部） ----
export function openTrayPreview(items, startIndex = 0) {
  if (!items.length) { toast('暂存区还没有文件', 'error'); return; }
  let cur = Math.max(0, Math.min(items.length - 1, startIndex));
  let token = 0;
  let pagesIO = null;
  let previewUrl = '';

  const wrap = document.createElement('div');
  wrap.className = 'pv-wrap';
  wrap.innerHTML = `
    <div class="pv-side" data-pv-side></div>
    <div class="pv-main" data-pv-main></div>`;
  const side = wrap.querySelector('[data-pv-side]');
  const main = wrap.querySelector('[data-pv-main]');

  const box = openModal('', wrap);
  box.box.classList.add('modal-wide');
  const headTitle = box.box.querySelector('.modal-head > div');
  const releasePreview = () => {
    pagesIO?.disconnect();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
  };
  const close = () => {
    releasePreview();
    box.close();
  };

  function renderSide() {
    side.innerHTML = '';
    items.forEach((it, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'pv-doc' + (i === cur ? ' active' : '');
      d.style.setProperty('--stagger-i', Math.min(i, 8));
      d.setAttribute('data-pv-doc', it.id);
      d.innerHTML = `
        <span class="pv-doc-thumb" data-thumb></span>
        <span class="pv-doc-info">
          <span class="pv-doc-name" title="${esc(it.name)}">${esc(it.name)}</span>
          <span class="muted-sm">${fmtBytes(it.size)}${pageCache.has(it.id) ? ` · ${pageCache.get(it.id)} 页` : ''}</span>
        </span>`;
      d.querySelector('[data-thumb]').appendChild(iconNode(isPdf(it.name, it.mime) ? 'doc' : 'image'));
      d.onclick = () => { if (i !== cur) { cur = i; renderSide(); renderMain(); } };
      side.appendChild(d);
      if (isPreviewable(it)) observeCover(d.querySelector('[data-thumb]'), it);
    });
  }

  async function renderMain() {
    const my = ++token;
    const it = items[cur];
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = '';
    }
    headTitle.textContent = `预览 ${cur + 1}/${items.length} · ${it.name}`;
    main.querySelectorAll('.pv-page').forEach((s) => pagesIO?.unobserve(s));
    // 图片：直接显示；PDF：分页懒渲染
    if (/^image\//.test(it.mime || '') && !isPdf(it.name, it.mime)) {
      main.innerHTML = '';
      const img = document.createElement('img');
      img.className = 'pv-img';
      img.alt = it.name;
      previewUrl = URL.createObjectURL(it.file);
      img.src = previewUrl;
      main.appendChild(img);
      return;
    }
    main.innerHTML = '<div class="pv-loading"><span class="spinner"></span>正在打开…</div>';
    const pages = await pageCountOf(it);
    if (my !== token) return;
    if (!pages) {
      main.innerHTML = '<div class="pv-loading">无法打开该文件（可能已损坏或不是有效 PDF）</div>';
      return;
    }
    main.innerHTML = '';
    for (let p = 0; p < pages; p++) {
      const slot = document.createElement('div');
      slot.className = 'pv-page';
      slot.innerHTML = `<div class="pv-page-no">第 ${p + 1} / ${pages} 页</div><div class="pv-page-canvas"><span class="spinner"></span></div>`;
      slot._page = p;
      main.appendChild(slot);
    }
    if (!pagesIO) {
      pagesIO = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          pagesIO.unobserve(en.target);
          drawPreviewPage(en.target);
        }
      }, { root: main, rootMargin: '420px' });
    }
    main.querySelectorAll('.pv-page').forEach((s) => pagesIO.observe(s));
    const active = side.querySelector('.pv-doc.active');
    active?.scrollIntoView({ block: 'nearest' });
  }

  async function drawPreviewPage(slot) {
    const my = token;
    const it = items[cur];
    const holder = slot.querySelector('.pv-page-canvas');
    try {
      const canvas = await renderPage(it, slot._page, PREVIEW_DPI);
      if (my !== token) return;
      holder.innerHTML = '';
      canvas.className = 'pv-canvas';
      holder.appendChild(canvas);
    } catch {
      if (my === token) { holder.innerHTML = '<span class="pv-page-err">渲染失败</span>'; }
    }
  }

  renderSide();
  renderMain();
  box.setOnClose(releasePreview);
  return { close };
}

// ---- 面板本体（全局单例） ----
let railEl = null;
let viewMode = null;

// 文件夹折叠态（会话内记忆即可）
const collapsedFolders = new Set();

// ---- 移动端抽屉开合（body.tray-open）：幕布也是 body 级全局单例，点击收起 ----
let backdropEl = null;

function trayBackdrop() {
  if (!backdropEl) {
    backdropEl = document.createElement('div');
    backdropEl.className = 'tray-backdrop';
    backdropEl.setAttribute('aria-hidden', 'true');
    backdropEl.addEventListener('click', () => setTrayOpen(false));
    document.body.appendChild(backdropEl);
  }
  return backdropEl;
}

/** 抽屉开合唯一入口（桌面收合 tray-collapsed 不走这里） */
function setTrayOpen(open) {
  document.body.classList.toggle('tray-open', open);
}

function readView() {
  if (viewMode) return viewMode;
  try {
    const v = localStorage.getItem(VIEW_KEY);
    viewMode = v === 'cover' || v === 'details' ? v : 'list';
  } catch { viewMode = 'list'; }
  return viewMode;
}

function sourceBadge(source) {
  return source === 'result' ? '<span class="badge badge-primary">生成</span>'
    : source === 'restored' ? '<span class="badge badge-muted">已恢复</span>'
      : '<span class="badge badge-muted">上传</span>';
}

/**
 * 直接向暂存区添加文件：接受全部类型（PDF/图片/文档等），过大小上限校验。
 * 与工具页上传镜像共用同一数据入口（addFilesToTray），同一 File 去重不产生二份。
 */
function uploadToTray(files) {
  const list = [...(files || [])];
  if (!list.length) return;
  const ok = [];
  let skipped = 0;
  for (const f of list) {
    const err = validateFile(f);
    if (err) { toast(err, 'error'); skipped++; continue; }
    ok.push(f);
  }
  const added = addFilesToTray(ok, { source: 'upload' });
  if (added.length && skipped) toast(`已添加 ${added.length} 个文件，跳过 ${skipped} 个无效文件`);
  else if (added.length) toast(`已添加 ${added.length} 个文件到暂存区`);
  else if (skipped) toast('没有可添加的文件', 'error');
}

/** 打开文件选择器（真实 input[file]）并把所选文件加入暂存区 */
async function pickAndAddToTray() {
  uploadToTray(await pickFiles({ multiple: true }));
}

/** 行内新建文件夹输入行（挂在 body 顶部，Enter 确认 / Esc 取消） */
function mountFolderInput(body, rerender) {
  const row = document.createElement('div');
  row.className = 'tray-folder-input';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input';
  input.placeholder = '文件夹名称，回车确认';
  input.setAttribute('aria-label', '新建文件夹名称');
  const commit = () => {
    const p = normalizeFolderPath(input.value);
    if (p && createTrayFolder(p)) toast(`已创建文件夹「${p}」`);
    row.remove();
    rerender();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); row.remove(); }
  };
  input.onblur = () => { if (!input.value.trim()) row.remove(); };
  row.appendChild(input);
  body.prepend(row);
  input.focus();
}

function folderHeader(path, rerender) {
  const head = document.createElement('div');
  head.className = 'tray-folder-head';
  head.setAttribute('data-tray-folder', path);
  const collapsed = collapsedFolders.has(path);
  const items = trayItems().filter((i) => i.folder === path);
  head.innerHTML = `
    <button type="button" class="tray-folder-toggle" aria-expanded="${collapsed ? 'false' : 'true'}" aria-label="展开或收起文件夹 ${esc(path)}">
      <span class="tray-folder-arrow" aria-hidden="true">${collapsed ? '▸' : '▾'}</span>
      <span class="tray-folder-name" data-name title="${esc(path)}">${esc(path)}</span>
      <span class="badge badge-muted">${items.length}</span>
    </button>`;
  const actions = document.createElement('div');
  actions.className = 'tray-folder-actions';
  const addBtn = button('加入', 'btn-outline btn-xs', () => {
    if (sendToActivePanel(items.map((i) => i.file))) toast(`已把「${path}」的 ${items.length} 个文件加入左侧编辑区`);
    else toast('请先进入一个工具页，再从暂存区选取文件', 'error');
  });
  addBtn.setAttribute('aria-label', `把文件夹 ${path} 全部文件加入编辑区`);
  const zipBtn = button('ZIP', 'btn-ghost btn-xs', async () => {
    zipBtn.disabled = true;
    try {
      const artifacts = items.map(item => ({ name: item.name, bytes: item.file }));
      await downloadZip(artifacts, `${sanitizeFilename(path)}.zip`);
    } catch (error) {
      toast(`打包失败：${error.message}`, 'error');
    } finally {
      zipBtn.disabled = !items.length;
    }
  });
  zipBtn.disabled = !items.length;
  zipBtn.setAttribute('aria-label', `打包下载文件夹 ${path}`);
  const renBtn = button('重命名', 'btn-ghost btn-xs', () => beginRename(head, path, rerender));
  renBtn.setAttribute('aria-label', `重命名文件夹 ${path}`);
  const rmBtn = button('删除', 'btn-ghost btn-xs', async () => {
    const ok = await confirmDialog({
      title: '删除文件夹',
      message: `删除文件夹「${path}」？其中 ${items.length} 个文件将移回暂存区根目录（不会删除文件本身）。`,
      confirmText: '删除文件夹',
      destructive: true,
    });
    if (!ok) return;
    removeTrayFolder(path);
  });
  rmBtn.setAttribute('aria-label', `删除文件夹 ${path}（文件移回根目录）`);
  actions.append(addBtn, zipBtn, renBtn, rmBtn);
  head.appendChild(actions);

  // 拖动暂存项到文件夹头上 → 移动
  head.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.types || [])].includes(TRAY_MIME)) { e.preventDefault(); head.classList.add('tray-folder-over'); }
  });
  head.addEventListener('dragleave', () => head.classList.remove('tray-folder-over'));
  head.addEventListener('drop', (e) => {
    head.classList.remove('tray-folder-over');
    const id = e.dataTransfer?.getData(TRAY_MIME);
    if (!id || !getTrayItem(id)) return;
    e.preventDefault();
    e.stopPropagation();
    setTrayItemFolder(id, path);
  });

  head.querySelector('.tray-folder-toggle').onclick = () => {
    if (collapsedFolders.has(path)) collapsedFolders.delete(path);
    else collapsedFolders.add(path);
    rerender();
  };
  return head;
}

/** 暂存项进入行内重命名（列表行/封面卡共用）：替换名称节点为输入框，Enter 确认 / Esc 取消 */
function beginItemRename(it, rerender) {
  const host = railEl.querySelector(`[data-tray-item="${it.id}"]`);
  const nameEl = host?.querySelector('.ti-name, .tray-card-name');
  if (!nameEl) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input tray-item-rename';
  input.value = it.name;
  input.setAttribute('aria-label', `重命名文件 ${it.name}`);
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false; // Enter/Escape 后 input 被移除仍可能补发 blur，防止重复提交/取消后误提交
  const commit = () => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (v && v !== it.name && !renameTrayItem(it.id, v)) toast('重命名失败：名称无效', 'error');
    rerender();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); done = true; rerender(); }
  };
  input.onblur = commit;
}

/** 文件夹头部进入行内重命名 */
function beginRename(head, path, rerender) {
  const nameEl = head.querySelector('[data-name]');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input tray-folder-rename';
  input.value = path;
  input.setAttribute('aria-label', `重命名文件夹 ${path}`);
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false; // 同上：移除 input 后补发的 blur 不再提交
  const commit = () => {
    if (done) return;
    done = true;
    const to = normalizeFolderPath(input.value);
    if (to && to !== path) {
      const n = renameTrayFolder(path, to);
      if (!n && to !== path) toast('重命名失败：目标名称已存在', 'error');
    }
    rerender();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); done = true; rerender(); }
  };
  input.onblur = commit;
}

function buildRail() {
  trayBackdrop(); // 幕布单例随面板首次挂载创建
  const el = document.createElement('aside');
  el.className = 'tray-rail';
  el.setAttribute('aria-label', '暂存区');
  el.innerHTML = `
    <div class="tray-head">
      <span class="tray-ico" data-ico></span>
      <span class="tray-title">暂存区</span>
      <span class="badge badge-primary" data-count>0</span>
      <button class="btn btn-ghost btn-sm btn-icon tray-max" data-tray-max aria-label="全屏化暂存区" title="全屏化/还原暂存区">全屏</button>
      <button class="btn btn-ghost btn-sm btn-icon tray-fold" data-fold aria-label="收起/展开暂存区"><span class="tray-fold-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></span></button>
    </div>
    <div class="tray-tools" data-tools></div>
    <div class="tray-body" data-body></div>
    <div class="tray-foot" data-foot></div>`;
  el.querySelector('[data-ico]').appendChild(iconNode('tray'));

  // 左缘拖拽调宽（桌面端）：宽度持久化到 localStorage，双击恢复默认
  const resizer = document.createElement('div');
  resizer.className = 'tray-resizer';
  resizer.title = '拖拽调整宽度（双击恢复默认）';
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-label', '调整暂存区宽度');
  resizer.setAttribute('aria-orientation', 'vertical');
  try {
    const stored = parseInt(localStorage.getItem(TRAY_WIDTH_KEY), 10);
    if (stored >= TRAY_WIDTH_MIN && stored <= TRAY_WIDTH_MAX) el.style.setProperty('--tray-w', `${stored}px`);
  } catch { /* 忽略 */ }
  let dragging = false;
  const onMove = (e) => {
    if (!dragging) return;
    const max = Math.min(TRAY_WIDTH_MAX, window.innerWidth - 320);
    const w = Math.max(TRAY_WIDTH_MIN, Math.min(max, window.innerWidth - e.clientX));
    el.style.setProperty('--tray-w', `${w}px`);
  };
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove('tray-resizing');
    document.body.classList.remove('tray-resizing');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    window.removeEventListener('dragstart', noNativeDrag, true);
    try { localStorage.setItem(TRAY_WIDTH_KEY, String(Math.round(el.getBoundingClientRect().width))); } catch { /* 忽略 */ }
  };
  // 行/卡片可拖拽进编辑器：拖宽第一步后轨道边缘会越过指针，原生拖拽机制命中可拖元素
  // 即接管并 pointercancel（实测 dragstart@tray-item）——拖宽期间必须拦掉 dragstart。
  const noNativeDrag = (e) => e.preventDefault();
  resizer.addEventListener('pointerdown', (e) => {
    if (matchMedia('(max-width: 1020px)').matches) return; // 抽屉态宽度固定
    dragging = true;
    el.classList.add('tray-resizing');
    document.body.classList.add('tray-resizing'); // CSS 隔离行 hover/命中，双保险
    // 监听挂 window：指针移出手柄/窗口外仍跟随（不依赖 setPointerCapture 的兼容性）。
    // 不 preventDefault：会抑制兼容鼠标事件导致 dblclick 复位失效（防选中靠 body.tray-resizing）。
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('dragstart', noNativeDrag, true);
  });
  resizer.addEventListener('dblclick', () => {
    el.style.removeProperty('--tray-w');
    try { localStorage.removeItem(TRAY_WIDTH_KEY); } catch { /* 忽略 */ }
  });
  el.appendChild(resizer);
  const body = el.querySelector('[data-body]');
  const tools = el.querySelector('[data-tools]');
  const foot = el.querySelector('[data-foot]');
  const countEl = el.querySelector('[data-count]');

  const foldBtn = el.querySelector('[data-fold]');
  foldBtn.onclick = () => {
    if (matchMedia('(max-width: 1020px)').matches) {
      setTrayOpen(false);
    } else {
      const collapsed = document.body.classList.toggle('tray-collapsed');
      try { localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : ''); } catch { /* 忽略 */ }
      syncFold();
    }
  };
  function syncFold() {
    const collapsed = document.body.classList.contains('tray-collapsed');
    foldBtn.querySelector('.tray-fold-ico').style.transform = collapsed ? 'rotate(180deg)' : '';
  }
  syncFold();

  // 全屏化（body.tray-max）：像窗口最大化一样铺满视口，配合「详情」视图当文件管理器用
  const maxBtn = el.querySelector('[data-tray-max]');
  function syncMax() {
    const on = document.body.classList.contains('tray-max');
    maxBtn.textContent = on ? '还原' : '全屏';
    maxBtn.setAttribute('aria-label', on ? '还原暂存区大小' : '全屏化暂存区');
  }
  maxBtn.onclick = () => {
    document.body.classList.toggle('tray-max');
    syncMax();
  };
  syncMax();

  // 移动端抽屉（tray-open）：点击抽屉外任意区域关闭（标准 drawer 行为）
  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('tray-open')) return;
    if (el.contains(e.target)) return;
    if (e.target.closest?.('[data-tray-toggle]')) return;
    setTrayOpen(false);
  });

  // Esc 收起抽屉 / 退出全屏（弹窗打开时让位给弹窗的 Esc 关闭）
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.querySelector('.modal-mask')) return;
    if (document.body.classList.contains('tray-max')) { document.body.classList.remove('tray-max'); syncMax(); return; }
    if (!document.body.classList.contains('tray-open')) return;
    setTrayOpen(false);
  });

  const uploadBtn = button('', 'btn-outline btn-sm', pickAndAddToTray);
  uploadBtn.setAttribute('data-tray-upload', '');
  uploadBtn.setAttribute('aria-label', '上传文件到暂存区');
  uploadBtn.title = '选择文件加入暂存区（也可把文件拖到此面板）';
  uploadBtn.appendChild(iconNode('upload'));
  const uploadLbl = document.createElement('span');
  uploadLbl.className = 'btn-label';
  uploadLbl.textContent = '上传';
  uploadBtn.appendChild(uploadLbl);

  const newFolderBtn = button('', 'btn-outline btn-sm', () => mountFolderInput(body, renderBody));
  newFolderBtn.setAttribute('data-tray-new-folder', '');
  newFolderBtn.setAttribute('aria-label', '新建暂存区文件夹');
  newFolderBtn.title = '新建文件夹（可把暂存项拖入归档）';
  newFolderBtn.appendChild(iconNode('folder'));
  const nfLbl = document.createElement('span');
  nfLbl.className = 'btn-label';
  nfLbl.textContent = '文件夹';
  newFolderBtn.appendChild(nfLbl);

  const previewAllBtn = button('预览全部', 'btn-primary btn-sm', () => {
    const items = trayItems();
    if (!items.length) { toast('暂存区还没有文件', 'error'); return; }
    openTrayPreview(items, 0);
  });
  previewAllBtn.setAttribute('data-tray-preview-all', '');
  previewAllBtn.setAttribute('aria-label', '一键预览暂存区全部文件');
  const addAllBtn = button('全部加入', 'btn-outline btn-sm', () => {
    const items = trayItems();
    if (!items.length) { toast('暂存区还没有文件', 'error'); return; }
    if (sendToActivePanel(items.map((i) => i.file))) toast(`已加入 ${items.length} 个文件到左侧编辑区`);
    else toast('请先进入一个工具页，再从暂存区选取文件', 'error');
  });
  addAllBtn.setAttribute('data-tray-add-all', '');
  addAllBtn.setAttribute('aria-label', '把暂存区全部文件加入编辑区');
  const listBtn = button('列表', 'btn-ghost btn-sm', () => setView('list'));
  const coverBtn = button('封面', 'btn-ghost btn-sm', () => setView('cover'));
  const detailsBtn = button('详情', 'btn-ghost btn-sm', () => setView('details'));
  listBtn.setAttribute('data-tray-view', 'list');
  coverBtn.setAttribute('data-tray-view', 'cover');
  detailsBtn.setAttribute('data-tray-view', 'details');
  const viewWrap = document.createElement('div');
  viewWrap.className = 'tray-view-toggle';
  viewWrap.append(listBtn, coverBtn, detailsBtn);
  tools.append(uploadBtn, newFolderBtn, previewAllBtn, addAllBtn, viewWrap);

  // 外部文件拖入面板直接入架；内部暂存项拖动（TRAY_MIME）不响应
  let extDragDepth = 0;
  const hasExtFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  el.addEventListener('dragenter', (e) => {
    if (!hasExtFiles(e)) return;
    e.preventDefault();
    extDragDepth++;
    el.classList.add('tray-drag');
  });
  el.addEventListener('dragover', (e) => { if (hasExtFiles(e)) e.preventDefault(); });
  el.addEventListener('dragleave', () => {
    extDragDepth = Math.max(0, extDragDepth - 1);
    if (!extDragDepth) el.classList.remove('tray-drag');
  });
  el.addEventListener('drop', (e) => {
    extDragDepth = 0;
    el.classList.remove('tray-drag');
    if (!hasExtFiles(e)) return;
    e.preventDefault();
    uploadToTray([...(e.dataTransfer?.files || [])]);
  });

  const clearBtn = button('清空', 'btn-ghost btn-sm', async () => {
    if (!trayCount()) return;
    const ok = await confirmDialog({
      title: '清空暂存区',
      message: `确定清空暂存区的 ${trayCount()} 个文件与全部文件夹？（不影响已下载或已保存的文件）`,
      confirmText: '清空',
      destructive: true,
    });
    if (!ok) return;
    clearTray();
  });
  // 带上下文的 accessible name：可见文字保持简短，且不与工具页自身的「下载/清空」按钮混淆
  clearBtn.setAttribute('aria-label', '移除暂存区全部文件');
  foot.innerHTML = '<span class="muted-sm" data-size></span>';
  foot.querySelector('[data-size]').after(clearBtn);

  function setView(v) {
    viewMode = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* 忽略 */ }
    listBtn.classList.toggle('active', v === 'list');
    coverBtn.classList.toggle('active', v === 'cover');
    detailsBtn.classList.toggle('active', v === 'details');
    renderBody();
  }

  function renderEmpty(body) {
    body.innerHTML = `
      <div class="tray-empty" role="button" tabindex="0" aria-label="上传文件到暂存区" data-tray-empty>
        <span class="tray-empty-ico" data-ico></span>
        暂无暂存文件
        <span class="muted-sm">点击选择文件，或把文件拖到这里；工具页上传 / 生成的产物也会自动出现在这里，刷新后仍保留</span>
      </div>`;
    body.querySelector('[data-ico]').appendChild(iconNode('tray'));
    const dz = body.querySelector('[data-tray-empty]');
    dz.onclick = pickAndAddToTray;
    dz.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickAndAddToTray(); } };
  }

  /** 渲染一组条目（列表行 / 封面卡 / 详情表格行） */
  function renderEntries(container, items, mode) {
    if (mode === 'cover') {
      const grid = document.createElement('div');
      grid.className = 'tray-grid';
      items.forEach((it, i) => grid.appendChild(coverCard(it, i)));
      container.appendChild(grid);
      grid.querySelectorAll('.tray-card').forEach((c) => observeCover(c.querySelector('.tray-cover'), c._trayItem));
    } else if (mode === 'details') {
      container.appendChild(detailsTable(items));
    } else {
      const list = document.createElement('div');
      list.className = 'tray-list';
      items.forEach((it, i) => list.appendChild(listRow(it, i)));
      container.appendChild(list);
    }
  }

  function renderBody() {
    const items = trayItems();
    const folders = trayFolders();
    countEl.textContent = String(items.length);
    foot.querySelector('[data-size]').textContent = items.length ? `共 ${items.length} 个 · ${fmtBytes(trayBytes())}` : '';
    // 空架时预览/加入无意义，置灰引导上传
    previewAllBtn.disabled = !items.length;
    addAllBtn.disabled = !items.length;
    coverIO?.disconnect();
    coverIO = null;
    body.innerHTML = '';
    if (!items.length && !folders.length) {
      renderEmpty(body);
      return;
    }
    const cover = readView() === 'cover' ? 'cover' : readView() === 'details' ? 'details' : 'list';
    const rootItems = items.filter((i) => !i.folder);
    if (rootItems.length) renderEntries(body, rootItems, cover);
    for (const f of folders) {
      const members = items.filter((i) => i.folder === f.path);
      const sec = document.createElement('div');
      sec.className = 'tray-folder-sec';
      sec.appendChild(folderHeader(f.path, renderBody));
      if (!collapsedFolders.has(f.path) && members.length) renderEntries(sec, members, cover);
      body.appendChild(sec);
    }
  }

  function dragStart(e, item) {
    e.dataTransfer.setData(TRAY_MIME, item.id);
    e.dataTransfer.setData('text/plain', item.name);
    e.dataTransfer.effectAllowed = 'copyMove';
    e.target.closest('[data-tray-item]')?.classList.add('dragging');
  }
  function dragEnd(e) {
    e.target.closest('[data-tray-item]')?.classList.remove('dragging');
  }

  /** 逐项移动到文件夹（下拉；含「根目录」与全部已建文件夹） */
  function moveSelect(it) {
    const sel = document.createElement('select');
    sel.className = 'tray-move-sel';
    sel.setAttribute('aria-label', `移动 ${it.name} 到文件夹`);
    const folders = trayFolders();
    const opts = ['<option value="">根目录</option>']
      .concat(folders.map((f) => `<option value="${esc(f.path)}"${it.folder === f.path ? ' selected' : ''}>${esc(f.path)}</option>`));
    sel.innerHTML = opts.join('');
    sel.onchange = () => setTrayItemFolder(it.id, sel.value);
    return sel;
  }

  function itemActions(it) {
    const wrap = document.createElement('div');
    wrap.className = 'tray-actions';
    // 窄幅悬浮动作条：图标按钮（aria-label 保留语义名，e2e 与读屏不受影响）
    const addBtn = button('', 'btn-ghost btn-xs tray-ico-btn', () => {
      if (sendToActivePanel([it.file])) toast(`已把「${sanitizeFilename(it.name)}」加入左侧编辑区`);
      else toast('请先进入一个工具页，再从暂存区选取文件', 'error');
    });
    addBtn.appendChild(iconNode('add'));
    addBtn.title = '加入左侧编辑区（也可直接拖动）';
    addBtn.setAttribute('aria-label', `把 ${it.name} 加入编辑区`);
    const cpBtn = copyArtifactButton({ name: it.name, mime: it.mime, bytes: it.file }, { cls: 'btn-ghost btn-xs tray-ico-btn', icon: 'copy' });
    cpBtn.setAttribute('aria-label', `复制文件 ${it.name}`);
    cpBtn.title = '复制到剪贴板（图片可直接粘贴；其他类型受浏览器限制）';
    const shBtn = shareArtifactButton({ name: it.name, mime: it.mime, bytes: it.file }, { cls: 'btn-ghost btn-xs tray-ico-btn', icon: 'share' });
    shBtn.setAttribute('aria-label', `分享文件 ${it.name}`);
    shBtn.title = '通过系统分享面板发送文件（AirDrop / 邮件 / 微信等）';
    const renBtn = button('', 'btn-ghost btn-xs tray-ico-btn', () => beginItemRename(it, renderBody));
    renBtn.appendChild(iconNode('edit'));
    renBtn.title = '重命名（回车确认，Esc 取消）';
    renBtn.setAttribute('aria-label', `重命名文件 ${it.name}`);
    const dlBtn = button('', 'btn-ghost btn-xs tray-ico-btn', async () => {
      downloadArtifact({ name: it.name, mime: it.mime || 'application/pdf', bytes: it.file });
    });
    dlBtn.appendChild(iconNode('download'));
    dlBtn.setAttribute('aria-label', `下载暂存文件 ${it.name}`);
    dlBtn.title = '下载';
    const rmBtn = button('✕', 'btn-ghost btn-xs tray-ico-btn tray-rm', () => removeFromTray(it.id));
    rmBtn.title = '从暂存区移除';
    rmBtn.setAttribute('aria-label', `移除 ${it.name}`);
    wrap.append(addBtn, shBtn, cpBtn, renBtn, dlBtn, rmBtn);
    return wrap;
  }

  function listRow(it, index) {
    const row = document.createElement('div');
    row.className = 'tray-item';
    row.style.setProperty('--stagger-i', Math.min(index, 8)); // 入场交错（CSS tray-item-in）
    row.draggable = true;
    row.setAttribute('data-tray-item', it.id);
    row.innerHTML = `
      <span class="ti-ico" data-ico></span>
      <div class="ti-info">
        <div class="ti-name" title="${esc(it.name)}">${esc(it.name)}</div>
        <div class="ti-meta muted-sm">${fmtBytes(it.size)}${pageCache.has(it.id) ? ` · ${pageCache.get(it.id)} 页` : ''} ${sourceBadge(it.source)}${fmtTrayTime(it.addedAt) ? `<span class="ti-time">加入于 ${fmtTrayTime(it.addedAt)}</span>` : ''}</div>
      </div>`;
    row.querySelector('[data-ico]').appendChild(iconNode(isPdf(it.name, it.mime) ? 'doc' : 'image'));
    const acts = itemActions(it);
    if (trayFolders().length) acts.appendChild(moveSelect(it)); // 移动下拉并入动作条（悬浮层统一收口）
    row.appendChild(acts);
    row.onclick = (e) => {
      if (e.target.closest('button, select')) return;
      openTrayPreview(trayItems(), trayItems().findIndex((x) => x.id === it.id));
    };
    row.addEventListener('dragstart', (e) => dragStart(e, it));
    row.addEventListener('dragend', dragEnd);
    return row;
  }

  function coverCard(it, index) {
    const card = document.createElement('div');
    card.className = 'tray-card';
    card.style.setProperty('--stagger-i', Math.min(index, 8));
    card.draggable = true;
    card.setAttribute('data-tray-item', it.id);
    card._trayItem = it;
    card.innerHTML = `
      <div class="tray-cover"><span class="spinner"></span></div>
      <div class="tray-card-name" title="${esc(it.name)}">${esc(it.name)}</div>
      <div class="tray-card-meta muted-sm"><span data-tray-pages="${it.id}">${pageCache.has(it.id) ? `${pageCache.get(it.id)} 页` : fmtBytes(it.size)}</span> ${sourceBadge(it.source)}${fmtTrayTime(it.addedAt) ? `<span class="ti-time">加入于 ${fmtTrayTime(it.addedAt)}</span>` : ''}</div>`;
    const acts = itemActions(it);
    acts.classList.add('tray-card-actions');
    card.appendChild(acts);
    card.onclick = (e) => {
      if (e.target.closest('button')) return;
      openTrayPreview(trayItems(), trayItems().findIndex((x) => x.id === it.id));
    };
    card.addEventListener('dragstart', (e) => dragStart(e, it));
    card.addEventListener('dragend', dragEnd);
    return card;
  }

  // ---- 详情视图（Windows 文件管理器式多列信息，配合全屏化快速核对产物） ----

  /** 表头：名称/大小/加入时间可点击排序（detailsSort 会话内记忆） */
  function detailsHeader() {
    const head = document.createElement('div');
    head.className = 'tt-head';
    const cols = [
      { k: 'name', label: '名称', sortable: true },
      { k: null, label: '类型', cls: 'tt-col-type' },
      { k: 'size', label: '大小', sortable: true },
      { k: null, label: '页数', cls: 'tt-col-pages' },
      { k: null, label: '来源', cls: 'tt-col-src' },
      { k: 'added', label: '加入时间', sortable: true, right: true },
    ];
    for (const c of cols) {
      if (c.sortable) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tt-sort' + (detailsSort.key === c.k ? ' active' : '');
        b.textContent = c.label + (detailsSort.key === c.k ? (detailsSort.dir >= 0 ? ' ↑' : ' ↓') : '');
        b.title = `按${c.label}排序`;
        b.setAttribute('aria-label', `按${c.label}排序`);
        b.onclick = () => {
          if (detailsSort.key === c.k) detailsSort.dir *= -1;
          else { detailsSort.key = c.k; detailsSort.dir = c.k === 'name' ? 1 : -1; }
          renderBody();
        };
        head.appendChild(b);
      } else {
        const s = document.createElement('span');
        s.className = c.cls;
        s.textContent = c.label;
        head.appendChild(s);
      }
    }
    return head;
  }

  function detailsRow(it) {
    const row = document.createElement('div');
    row.className = 'tt-row';
    row.draggable = true;
    row.setAttribute('data-tray-item', it.id);
    row.innerHTML = `
      <div class="tt-name">
        <span class="ti-ico" data-ico></span>
        <span class="ti-name" title="${esc(it.name)}">${esc(it.name)}</span>
      </div>
      <span class="tt-col-type">${esc(trayTypeLabel(it.name, it.mime))}</span>
      <span class="tt-col-size">${fmtBytes(it.size)}</span>
      <span class="tt-col-pages" data-tray-pages="${it.id}">${pageCache.has(it.id) ? `${pageCache.get(it.id)} 页` : '—'}</span>
      <span class="tt-col-src">${sourceBadge(it.source)}</span>
      <span class="tt-col-time">${fmtTrayTime(it.addedAt) || '—'}</span>`;
    row.querySelector('[data-ico]').appendChild(iconNode(isPdf(it.name, it.mime) ? 'doc' : 'image'));
    row.appendChild(itemActions(it));
    row.onclick = (e) => {
      if (e.target.closest('button, select')) return;
      openTrayPreview(trayItems(), trayItems().findIndex((x) => x.id === it.id));
    };
    row.addEventListener('dragstart', (e) => dragStart(e, it));
    row.addEventListener('dragend', dragEnd);
    return row;
  }

  /** 详情表格：表头 + 按 detailsSort 排序后的行 */
  function detailsTable(items) {
    const wrap = document.createElement('div');
    wrap.className = 'tray-table';
    wrap.appendChild(detailsHeader());
    const sorted = [...items].sort((a, b) => compareTrayItems(a, b, detailsSort.key, detailsSort.dir));
    for (const it of sorted) wrap.appendChild(detailsRow(it));
    return wrap;
  }

  onTrayChange(renderBody);
  setView(readView());
  return el;
}

/** 顶栏暂存区开关按钮（全局单例，带数量徽标） */
let toggleBtn = null;
export function trayToggleButton() {
  if (toggleBtn) return toggleBtn;
  toggleBtn = document.createElement('button');
  toggleBtn.className = 'btn btn-ghost btn-sm tray-toggle';
  toggleBtn.type = 'button';
  toggleBtn.title = '暂存区';
  toggleBtn.setAttribute('aria-label', '暂存区');
  toggleBtn.setAttribute('data-tray-toggle', '');
  const sync = () => {
    toggleBtn.innerHTML = '';
    toggleBtn.appendChild(iconNode('tray'));
    const label = document.createElement('span');
    label.className = 'btn-label';
    label.textContent = '暂存区';
    toggleBtn.appendChild(label);
    const n = trayCount();
    if (n) {
      const b = document.createElement('span');
      b.className = 'badge badge-primary tray-toggle-n';
      b.textContent = String(n);
      toggleBtn.appendChild(b);
    }
  };
  toggleBtn.onclick = () => {
    if (matchMedia('(max-width: 1020px)').matches) setTrayOpen(!document.body.classList.contains('tray-open'));
    else document.body.classList.toggle('tray-collapsed');
  };
  onTrayChange(sync);
  sync();
  return toggleBtn;
}

/** 挂载点：main.js 每次渲染调用，拿同一个节点塞回新布局 */
export function trayRail() {
  if (!railEl) railEl = buildRail();
  return railEl;
}
