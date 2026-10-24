// 图片叠加合并（图片编辑簇）：底图 + 多张上层图合成一张——上层图按九宫格位置+偏移、
// 相对底图宽度的缩放、透明度、圆角逐张叠绘（贴纸/水印式合成），实时预览。
import { registerTool } from '../core.js';
import { inputPanel } from '../../components/input.js';
import { field, select, numberInput, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import { ANCHOR_LIST, ANCHOR_LABELS, anchorOffset, mimeForExt, buildOutName } from './imgedit-core.js';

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
  id: 'img-merge',
  name: '图片叠加合并',
  group: 'm-util',
  desc: '底图叠加多张上层图合成一张：位置、缩放、透明度、圆角，贴纸式合成',
  accepts: 'pdf',
  multiple: false,
  render(container) {
    const state = { base: null, baseBmp: null, tops: [] }; // tops: [{doc, bitmap}]
    let previewTimer = 0;
    let renderToken = 0;

    const basePanel = inputPanel({
      multiple: false,
      accept: ACCEPT,
      acceptTest: ACCEPT_TEST,
      acceptHint: '底图：合成后的画布尺寸以它为准',
      async onAdd(added) {
        if (!added.length) return;
        state.base = added[added.length - 1];
        try {
          state.baseBmp?.close?.();
          state.baseBmp = await createImageBitmap(state.base.file);
        } catch {
          state.base = null;
          state.baseBmp = null;
          toast('无法解码底图，请换一张', 'error');
        }
        sync();
      },
      onRemove() {
        state.base = null;
        state.baseBmp?.close?.();
        state.baseBmp = null;
        sync();
      },
    });
    // 第二面板：上层图（可多张）；隐藏其文件列表，用简短行显示
    const topPanel = inputPanel({
      multiple: true,
      accept: ACCEPT,
      acceptTest: ACCEPT_TEST,
      acceptHint: '上层图（可多张），按相同位置参数逐张叠加',
      async onAdd(added) {
        for (const d of added) {
          try {
            const bmp = await createImageBitmap(d.file);
            state.tops.push({ doc: d, bitmap: bmp });
          } catch {
            toast(`无法解码 ${d.name}，已跳过`, 'error');
          }
        }
        renderTops();
        sync();
      },
    });
    topPanel.el.querySelector('.file-list').style.display = 'none';
    const topListBox = document.createElement('div');
    topListBox.className = 'card';
    topListBox.style.marginTop = '10px';
    const topListBody = document.createElement('div');
    topListBody.className = 'card-body';
    const topListTitle = document.createElement('b');
    topListTitle.style.fontSize = '13.5px';
    topListTitle.textContent = '上层图列表';
    const topListEl = document.createElement('div');
    topListEl.style.marginTop = '6px';
    topListBody.append(topListTitle, topListEl);
    topListBox.appendChild(topListBody);
    topListBox.style.display = 'none';

    function renderTops() {
      topListEl.textContent = '';
      topListBox.style.display = state.tops.length ? '' : 'none';
      state.tops.forEach((it, i) => {
        const rowEl = document.createElement('div');
        rowEl.style.cssText = 'display:flex;align-items:center;gap:8px;padding:4px 0';
        const idx = document.createElement('span');
        idx.className = 'muted-sm';
        idx.textContent = `${i + 1}.`;
        const name = document.createElement('div');
        name.style.cssText = 'flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        name.textContent = `${it.doc.name}（${it.bitmap.width}×${it.bitmap.height}）`;
        const del = button('✕', 'btn-outline btn-sm', () => {
          it.bitmap.close?.();
          state.tops.splice(i, 1);
          renderTops();
          sync();
        });
        del.setAttribute('aria-label', `移除上层图 ${it.doc.name}`);
        rowEl.append(idx, name, del);
        topListEl.appendChild(rowEl);
      });
    }

    const { card, body } = paramsCard();

    const anchorSel = select(ANCHOR_LIST.map((a) => ({ value: a, label: ANCHOR_LABELS[a] })), 'br');
    anchorSel.setAttribute('data-im-anchor', '');
    const offXInp = numberInput(0, { min: -4000, max: 4000, step: 1 });
    offXInp.setAttribute('data-im-offx', '');
    const offYInp = numberInput(0, { min: -4000, max: 4000, step: 1 });
    offYInp.setAttribute('data-im-offy', '');
    const posRow = document.createElement('div');
    posRow.className = 'field-row';
    posRow.append(
      field('叠加位置', anchorSel),
      field('水平偏移（px）', offXInp),
      field('垂直偏移（px）', offYInp),
    );
    body.appendChild(posRow);

    const scaleInp = numberInput(30, { min: 1, max: 100, step: 1 });
    scaleInp.setAttribute('data-im-scale', '');
    const opacityInp = numberInput(100, { min: 5, max: 100, step: 5 });
    opacityInp.setAttribute('data-im-opacity', '');
    const radiusInp = numberInput(0, { min: 0, max: 200, step: 1 });
    radiusInp.setAttribute('data-im-radius', '');
    const effectRow = document.createElement('div');
    effectRow.className = 'field-row';
    effectRow.append(
      field('上层图宽（% 底图宽）', scaleInp),
      field('不透明度（%）', opacityInp),
      field('圆角（px）', radiusInp),
    );
    body.appendChild(effectRow);

    const fmtSel = select([
      { value: 'png', label: 'PNG（无损，支持透明）' },
      { value: 'jpg', label: 'JPG（体积小）' },
    ], 'png');
    fmtSel.setAttribute('data-im-fmt', '');
    body.appendChild(field('输出格式', fmtSel));

    const goBtn = button('合并图片', 'btn-primary', () => exec());
    goBtn.style.cssText = 'width:100%;margin-top:14px';

    const preview = document.createElement('div');
    preview.setAttribute('data-im-preview', '');
    preview.style.cssText = 'display:flex;justify-content:center;padding:12px;margin-top:14px;overflow:auto';
    const resultBox = document.createElement('div');

    container.append(basePanel.el, topPanel.el, topListBox, card, goBtn, preview, resultBox);

    function mergeOptions() {
      return {
        anchor: anchorSel.value,
        offX: Number(offXInp.value) || 0,
        offY: Number(offYInp.value) || 0,
        scale: Math.max(1, Math.min(100, Number(scaleInp.value) || 30)) / 100,
        opacity: Math.max(5, Math.min(100, Number(opacityInp.value) || 100)) / 100,
        radius: Math.max(0, Number(radiusInp.value) || 0),
      };
    }

    /** 叠加合成（预览与导出共用）：画布 = 底图尺寸 */
    function drawMerged() {
      if (!state.baseBmp) return null;
      const o = mergeOptions();
      const canvas = document.createElement('canvas');
      canvas.width = state.baseBmp.width;
      canvas.height = state.baseBmp.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(state.baseBmp, 0, 0);
      for (const it of state.tops) {
        const w = Math.max(1, Math.round(canvas.width * o.scale));
        const h = Math.max(1, Math.round((it.bitmap.height / it.bitmap.width) * w));
        const pos = anchorOffset(o.anchor, canvas.width, canvas.height, w, h);
        const x = Math.round(pos.x + o.offX);
        const y = Math.round(pos.y + o.offY);
        ctx.save();
        ctx.globalAlpha = o.opacity;
        if (o.radius > 0) {
          roundRectPath(ctx, x, y, w, h, o.radius);
          ctx.clip();
        }
        ctx.drawImage(it.bitmap, x, y, w, h);
        ctx.restore();
      }
      return canvas;
    }

    function sync() {
      schedulePreview();
    }

    function schedulePreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(renderPreview, 120);
    }

    function renderPreview() {
      const my = ++renderToken;
      if (!state.baseBmp) { preview.replaceChildren(); return; }
      const canvas = drawMerged();
      if (my !== renderToken) return;
      canvas.style.cssText = 'max-width:100%;max-height:420px;width:auto;height:auto;border:1px solid var(--border);border-radius:8px';
      preview.replaceChildren(canvas);
    }

    for (const el of [anchorSel, offXInp, offYInp, scaleInp, opacityInp, radiusInp]) {
      el.addEventListener('input', schedulePreview);
      el.addEventListener('change', schedulePreview);
    }

    const exec = runWithProgress(resultBox, async (setP) => {
      if (!state.baseBmp) throw new Error('请先选择底图');
      if (!state.tops.length) throw new Error('请至少添加 1 张上层图');
      setP(40, '叠加合成…');
      const canvas = drawMerged();
      setP(75, '编码导出…');
      const fmt = fmtSel.value;
      const blob = await new Promise((r) => canvas.toBlob(r, mimeForExt(fmt)));
      if (!blob) throw new Error('图片编码失败');
      const art = {
        name: buildOutName(state.base.name, '-合并', fmt),
        mime: mimeForExt(fmt),
        bytes: new Uint8Array(await blob.arrayBuffer()),
      };
      addResultArtifacts([art], { folder: `图片叠加 · ${art.name}` });
      const o = mergeOptions();
      resultBox.replaceChildren(resultCard({
        arts: [art],
        summary: { 底图: `${canvas.width}×${canvas.height}`, 上层: `${state.tops.length} 张` },
        toolId: 'img-merge', toolName: '图片叠加合并',
        docNames: [state.base.name, ...state.tops.map((t) => t.doc.name)],
        inputs: [state.base, ...state.tops.map((t) => t.doc)],
        options: { ...o, format: fmt },
      }));
      return { artifacts: [art] };
    });
  },
});
