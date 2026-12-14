// 图片拼接（图片编辑簇）：多图横向/纵向/网格拼成一张长图或拼图，统一尺寸基准、
// 对齐、间距、边距、背景色、圆角、PNG/JPG 导出；缩略图列表可上下移排序，实时预览。
import { registerTool } from '../core.js';
import { inputPanel } from '../../components/input.js';
import { field, select, numberInput, checkbox, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import { computeStitchLayout, buildOutName } from './imgedit-core.js';
import { outputCanvas, encodeCanvas } from './image-canvas.js';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif';
const ACCEPT_TEST = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

/** 圆角矩形裁剪路径（手写 arcTo，兼容无 ctx.roundRect 的环境） */
function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

registerTool({
  id: 'img-stitch',
  name: '图片拼接',
  group: 'm-util',
  desc: '多张图片横向、纵向或网格拼接成一张（长图/拼图），可调间距边距圆角',
  accepts: 'pdf',
  multiple: true,
  defaultFav: true,
  render(container) {
    const state = { items: [] }; // {doc, url}，顺序即拼接顺序
    const bitmaps = new Map(); // docId → ImageBitmap

    const panel = inputPanel({
      multiple: true,
      accept: ACCEPT,
      acceptTest: ACCEPT_TEST,
      acceptHint: '支持 PNG/JPG/WebP/GIF/BMP/AVIF（多选）',
      onAdd(added) {
        for (const d of added) state.items.push({ doc: d, url: URL.createObjectURL(d.file) });
        renderItems();
        refresh();
      },
      onRemove(removed) {
        state.items = state.items.filter((it) => it.doc.id !== removed.id);
        renderItems();
        refresh();
      },
    });
    // 面板自带 tag 列表隐藏，用下方缩略图列表代替（排序/移除都在这里）
    panel.el.querySelector('.file-list').style.display = 'none';

    // ---- 缩略图列表（上移/下移/移除） ----
    const listBox = document.createElement('div');
    listBox.className = 'card';
    listBox.style.marginTop = '14px';
    const listBody = document.createElement('div');
    listBody.className = 'card-body';
    const listTitle = document.createElement('b');
    listTitle.style.fontSize = '13.5px';
    listTitle.textContent = '图片顺序（箭头调整，拼接按此顺序）';
    const listEl = document.createElement('div');
    listEl.style.marginTop = '6px';
    listBody.append(listTitle, listEl);
    listBox.appendChild(listBody);

    function renderItems() {
      listEl.textContent = '';
      state.items.forEach((it, i) => {
        const rowEl = document.createElement('div');
        rowEl.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border)';
        const img = document.createElement('img');
        img.alt = '';
        img.src = it.url;
        img.draggable = false;
        img.style.cssText = 'width:44px;height:44px;object-fit:cover;border-radius:6px;flex-shrink:0;background:var(--bg-muted,#eee)';
        const name = document.createElement('div');
        name.style.cssText = 'flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        name.textContent = it.doc.name; // 用户值走 textContent
        const up = button('↑', 'btn-outline btn-sm', () => { move(i, i - 1); });
        up.setAttribute('aria-label', `上移 ${it.doc.name}`);
        const down = button('↓', 'btn-outline btn-sm', () => { move(i, i + 1); });
        down.setAttribute('aria-label', `下移 ${it.doc.name}`);
        up.disabled = i === 0;
        down.disabled = i === state.items.length - 1;
        const del = button('✕', 'btn-outline btn-sm', () => {
          URL.revokeObjectURL(it.url);
          bitmaps.get(it.doc.id)?.close();
          bitmaps.delete(it.doc.id);
          state.items.splice(i, 1);
          renderItems();
          refresh();
        });
        del.setAttribute('aria-label', `移除 ${it.doc.name}`);
        rowEl.append(img, name, up, down, del);
        listEl.appendChild(rowEl);
      });
      listBox.style.display = state.items.length ? '' : 'none';
    }

    function move(from, to) {
      if (to < 0 || to >= state.items.length) return;
      const [it] = state.items.splice(from, 1);
      state.items.splice(to, 0, it);
      renderItems();
      refresh();
    }

    // ---- 参数卡 ----
    const { card, body } = paramsCard();

    const dirSel = select([
      { value: 'h', label: '横向拼接（一行）' },
      { value: 'v', label: '纵向拼接（长图）' },
      { value: 'grid', label: '网格拼图（多列）' },
    ], 'h');
    dirSel.setAttribute('data-stitch-dir', '');
    body.appendChild(field('拼接方式', dirSel));

    const colsInp = numberInput(2, { min: 2, max: 8, step: 1 });
    colsInp.setAttribute('data-stitch-cols', '');
    const colsField = field('网格列数', colsInp);
    colsField.style.display = 'none';
    body.appendChild(colsField);

    const uniformChk = checkbox('统一尺寸（以第一张图为基准：横向等高 / 纵向等宽 / 网格等格）', true);
    uniformChk.querySelector('input').setAttribute('data-stitch-uniform', '');
    body.appendChild(uniformChk);

    const alignSel = select([
      { value: 'center', label: '居中' },
      { value: 'start', label: '靠起点（上/左）' },
      { value: 'end', label: '靠终点（下/右）' },
    ], 'center');
    const alignField = field('对齐（未统一尺寸时较窄图）', alignSel);
    alignField.style.display = 'none';
    body.appendChild(alignField);

    const sizeRow = document.createElement('div');
    sizeRow.className = 'field-row';
    const gapInp = numberInput(8, { min: 0, max: 200, step: 1 });
    gapInp.setAttribute('data-stitch-gap', '');
    const marginInp = numberInput(0, { min: 0, max: 200, step: 1 });
    marginInp.setAttribute('data-stitch-margin', '');
    sizeRow.append(
      field('图片间距（px）', gapInp),
      field('外边距（px）', marginInp),
    );
    body.appendChild(sizeRow);

    const colorRow = document.createElement('div');
    colorRow.className = 'field-row';
    const mkColor = (v, attr, label) => {
      const i = document.createElement('input');
      i.type = 'color';
      i.value = v;
      i.setAttribute(attr, '');
      return field(label, i);
    };
    const bgInp = mkColor('#ffffff', 'data-stitch-bg', '背景色');
    colorRow.append(bgInp);
    const radiusInp = numberInput(0, { min: 0, max: 48, step: 1 });
    radiusInp.setAttribute('data-stitch-radius', '');
    colorRow.append(field('圆角（px）', radiusInp));
    body.appendChild(colorRow);

    const fmtSel = select([
      { value: 'png', label: 'PNG（无损，支持透明）' },
      { value: 'jpg', label: 'JPG（体积小）' },
    ], 'png');
    fmtSel.setAttribute('data-stitch-fmt', '');
    const fmtField = field('输出格式', fmtSel);
    const qualityInp = numberInput(90, { min: 10, max: 100, step: 1 });
    qualityInp.setAttribute('data-stitch-quality', '');
    const qualityField = field('JPG 质量', qualityInp, '10-100，越大越清晰');
    qualityField.style.display = 'none';
    const fmtRow = document.createElement('div');
    fmtRow.className = 'field-row';
    fmtRow.append(fmtField, qualityField);
    const transparent = checkbox('透明背景', false);
    body.append(fmtRow, transparent);

    const goBtn = button('生成拼接图', 'btn-primary', () => exec());
    goBtn.style.cssText = 'width:100%;margin-top:14px';
    goBtn.disabled = true;

    // ---- 预览 ----
    const preview = document.createElement('div');
    preview.setAttribute('data-stitch-preview', '');
    preview.style.cssText = 'display:flex;justify-content:center;padding:12px;margin-top:14px;overflow:auto';
    const resultBox = document.createElement('div');

    container.append(panel.el, listBox, card, goBtn, preview, resultBox);

    function options() {
      return {
        dir: dirSel.value,
        cols: Math.round(Number(colsInp.value) || 2),
        uniform: uniformChk.querySelector('input').checked,
        align: alignSel.value,
        gap: Math.max(0, Number(gapInp.value) || 0),
        margin: Math.max(0, Number(marginInp.value) || 0),
        bg: fmtSel.value === 'png' && transparent._input.checked ? null : bgInp.querySelector('input').value,
        radius: Math.max(0, Number(radiusInp.value) || 0),
      };
    }

    async function ensureBitmap(doc) {
      let bmp = bitmaps.get(doc.id);
      if (!bmp) {
        try {
          bmp = await createImageBitmap(doc.file);
        } catch {
          throw new Error(`无法解码 ${doc.name}（GIF 取首帧，TIFF 不支持），请换一张`);
        }
        bitmaps.set(doc.id, bmp);
      }
      return bmp;
    }

    /** 全尺寸绘制拼接图到新 canvas；items 不足/超限抛错 */
    async function drawStitch() {
      if (!state.items.length) return null;
      const bmps = [];
      for (const it of state.items) bmps.push(await ensureBitmap(it.doc));
      const opts = options();
      const layout = computeStitchLayout(bmps.map((b) => ({ w: b.width, h: b.height })), opts);
      const { canvas, context: ctx } = outputCanvas(layout.w, layout.h, fmtSel.value, opts.bg);
      bmps.forEach((b, i) => {
        const s = layout.slots[i];
        ctx.save();
        if (opts.radius > 0) {
          roundRectPath(ctx, s.x, s.y, s.w, s.h, opts.radius);
          ctx.clip();
        }
        ctx.drawImage(b, s.x, s.y, s.w, s.h);
        ctx.restore();
      });
      return { canvas, layout };
    }

    // 预览防抖（codeshot 同款 120ms）
    let previewTimer = 0;
    function refresh() {
      goBtn.disabled = state.items.length === 0;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(async () => {
        if (!state.items.length) { preview.replaceChildren(); return; }
        try {
          const { canvas } = await drawStitch();
          canvas.style.cssText = 'max-width:100%;max-height:380px;width:auto;height:auto;border:1px solid var(--border);border-radius:8px';
          preview.replaceChildren(canvas);
        } catch (e) {
          const hint = document.createElement('div');
          hint.className = 'hint';
          hint.textContent = e.message || '预览失败';
          preview.replaceChildren(hint);
        }
      }, 120);
    }

    const syncFormVisibility = () => {
      const isGrid = dirSel.value === 'grid';
      colsField.style.display = isGrid ? '' : 'none';
      alignField.style.display = (!isGrid && !uniformChk.querySelector('input').checked) ? '' : 'none';
      qualityField.style.display = fmtSel.value === 'jpg' ? '' : 'none';
      transparent.style.display = fmtSel.value === 'png' ? '' : 'none';
      bgInp.style.display = fmtSel.value === 'png' && transparent._input.checked ? 'none' : '';
    };
    for (const el of [dirSel, uniformChk.querySelector('input'), fmtSel, transparent._input]) {
      el.addEventListener('change', () => { syncFormVisibility(); refresh(); });
    }
    for (const el of [colsInp, alignSel, gapInp, marginInp, radiusInp, bgInp.querySelector('input')]) {
      el.addEventListener('input', refresh);
      el.addEventListener('change', refresh);
    }

    const exec = runWithProgress(resultBox, async (setP) => {
      if (state.items.length < 2) throw new Error('至少选择 2 张图片才能拼接');
      setP(30, '绘制拼接图…');
      const { canvas } = await drawStitch();
      setP(70, '编码导出…');
      const fmt = fmtSel.value;
      const quality = Math.min(100, Math.max(10, Math.round(Number(qualityInp.value) || 90))) / 100;
      const opts = options();
      const art = {
        name: buildOutName(state.items[0].doc.name, `-拼接${state.items.length}张`, fmt),
        ...await encodeCanvas(canvas, fmt, quality),
      };
      addResultArtifacts([art], { folder: `图片拼接 · ${art.name}` }); // 本地构建产物入暂存区
      resultBox.replaceChildren(resultCard({
        arts: [art],
        summary: { 张数: state.items.length, 尺寸: `${canvas.width}×${canvas.height}` },
        toolId: 'img-stitch', toolName: '图片拼接',
        docNames: state.items.map((it) => it.doc.name),
        inputs: state.items.map((it) => it.doc),
        options: { ...opts, format: fmt },
      }));
      return { artifacts: [art] };
    });
  },
});
