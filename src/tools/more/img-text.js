// 图片加文字（图片编辑簇）：多行文字叠加到图片上，九宫格位置+偏移、字号按画宽百分比、
// 描边/阴影/透明度/旋转、单次或平铺（平铺复用 core/watermark-model fullscreenLayout），实时预览。
import { registerTool } from '../core.js';
import { inputPanel } from '../../components/input.js';
import { field, select, numberInput, checkbox, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import { fullscreenLayout } from '../../core/watermark-model.js';
import { ANCHOR_LIST, ANCHOR_LABELS, anchorOffset, mimeForExt, buildOutName } from './imgedit-core.js';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif';
const ACCEPT_TEST = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

const FONT_STACKS = {
  sans: '"PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif',
  serif: '"Songti SC", "SimSun", Georgia, serif',
  mono: '"SF Mono", "JetBrains Mono", Consolas, monospace',
};

registerTool({
  id: 'img-text',
  name: '图片加文字',
  group: 'm-util',
  desc: '在图片上叠加多行文字：位置、字号、颜色、描边阴影、透明度旋转、平铺',
  accepts: 'pdf',
  multiple: false,
  defaultFav: true,
  render(container) {
    const state = { doc: null, bitmap: null };
    let previewTimer = 0;
    let renderToken = 0;

    const panel = inputPanel({
      multiple: false,
      accept: ACCEPT,
      acceptTest: ACCEPT_TEST,
      acceptHint: '选择 1 张图片（PNG/JPG/WebP/GIF/BMP/AVIF）',
      async onAdd(added) {
        if (!added.length) return;
        state.doc = added[added.length - 1];
        try {
          state.bitmap?.close?.();
          state.bitmap = await createImageBitmap(state.doc.file);
        } catch {
          state.bitmap = null;
          state.doc = null;
          toast('无法解码该图片，请换一张（TIFF 不支持）', 'error');
        }
        sync();
      },
      onRemove() {
        state.doc = null;
        state.bitmap?.close?.();
        state.bitmap = null;
        sync();
      },
    });

    const { card, body } = paramsCard();

    const textArea = document.createElement('textarea');
    textArea.rows = 3;
    textArea.placeholder = '输入要叠加的文字，换行生效';
    textArea.setAttribute('data-it-text', '');
    textArea.style.cssText = 'width:100%;min-height:72px;resize:vertical;font:inherit;padding:8px 10px;'
      + 'border:1px solid var(--border);border-radius:var(--radius-sm,8px);background:var(--bg,#fff);color:inherit';
    body.appendChild(field('文字内容', textArea));

    const styleRow1 = document.createElement('div');
    styleRow1.className = 'field-row';
    const fontSel = select([
      { value: 'sans', label: '无衬线（系统默认）' },
      { value: 'serif', label: '衬线（宋体/Georgia）' },
      { value: 'mono', label: '等宽（代码风）' },
    ], 'sans');
    fontSel.setAttribute('data-it-font', '');
    const sizeInp = numberInput(6, { min: 1, max: 30, step: 0.5 });
    sizeInp.setAttribute('data-it-size', '');
    const lineHeightInp = numberInput(1.4, { min: 1, max: 3, step: 0.1 });
    lineHeightInp.setAttribute('data-it-lineheight', '');
    styleRow1.append(
      field('字体', fontSel),
      field('字号（画宽 %）', sizeInp),
      field('行距（倍）', lineHeightInp),
    );
    body.appendChild(styleRow1);

    const styleRow2 = document.createElement('div');
    styleRow2.className = 'field-row';
    const mkColor = (v, attr) => {
      const i = document.createElement('input');
      i.type = 'color';
      i.value = v;
      i.setAttribute(attr, '');
      return i;
    };
    const colorInp = mkColor('#ffffff', 'data-it-color');
    const strokeColorInp = mkColor('#000000', 'data-it-strokecolor');
    styleRow2.append(
      field('文字颜色', colorInp),
      field('描边颜色', strokeColorInp),
    );
    const styleRow3 = document.createElement('div');
    styleRow3.className = 'field-row';
    const strokeInp = numberInput(0, { min: 0, max: 20, step: 0.5 });
    strokeInp.setAttribute('data-it-stroke', '');
    const opacityInp = numberInput(100, { min: 5, max: 100, step: 5 });
    opacityInp.setAttribute('data-it-opacity', '');
    const rotateInp = numberInput(0, { min: -180, max: 180, step: 1 });
    rotateInp.setAttribute('data-it-rotate', '');
    styleRow3.append(
      field('描边宽（0=无）', strokeInp),
      field('不透明度（%）', opacityInp),
      field('旋转（°）', rotateInp),
    );
    body.appendChild(styleRow2);
    body.appendChild(styleRow3);

    const boldChk = checkbox('粗体', true);
    boldChk.querySelector('input').setAttribute('data-it-bold', '');
    const italicChk = checkbox('斜体', false);
    italicChk.querySelector('input').setAttribute('data-it-italic', '');
    const shadowChk = checkbox('文字阴影', false);
    shadowChk.querySelector('input').setAttribute('data-it-shadow', '');
    const chkRow = document.createElement('div');
    chkRow.className = 'field-row';
    chkRow.append(boldChk, italicChk, shadowChk);
    body.appendChild(chkRow);

    // ---- 位置 ----
    const posRow = document.createElement('div');
    posRow.className = 'field-row';
    const anchorSel = select(ANCHOR_LIST.map((a) => ({ value: a, label: ANCHOR_LABELS[a] })), 'mc');
    anchorSel.setAttribute('data-it-anchor', '');
    const offXInp = numberInput(0, { min: -2000, max: 2000, step: 1 });
    offXInp.setAttribute('data-it-offx', '');
    const offYInp = numberInput(0, { min: -2000, max: 2000, step: 1 });
    offYInp.setAttribute('data-it-offy', '');
    posRow.append(
      field('位置', anchorSel),
      field('水平偏移（px）', offXInp),
      field('垂直偏移（px）', offYInp),
    );
    body.appendChild(posRow);

    const modeSel = select([
      { value: 'single', label: '单次（按位置放一次）' },
      { value: 'tile', label: '平铺（满图重复，防盗水印）' },
    ], 'single');
    modeSel.setAttribute('data-it-mode', '');
    const densityInp = numberInput(4, { min: 1, max: 8, step: 1 });
    densityInp.setAttribute('data-it-density', '');
    const densityField = field('平铺密度（列数）', densityInp);
    densityField.style.display = 'none';
    const modeRow = document.createElement('div');
    modeRow.className = 'field-row';
    modeRow.append(field('布局模式', modeSel), densityField);
    body.appendChild(modeRow);

    const fmtSel = select([
      { value: 'png', label: 'PNG（无损）' },
      { value: 'jpg', label: 'JPG（体积小）' },
    ], 'png');
    fmtSel.setAttribute('data-it-fmt', '');
    body.appendChild(field('输出格式', fmtSel));

    const goBtn = button('生成文字图', 'btn-primary', () => exec());
    goBtn.style.cssText = 'width:100%;margin-top:14px';
    goBtn.disabled = true;

    const preview = document.createElement('div');
    preview.setAttribute('data-it-preview', '');
    preview.style.cssText = 'display:flex;justify-content:center;padding:12px;margin-top:14px;overflow:auto';
    const resultBox = document.createElement('div');

    container.append(panel.el, card, goBtn, preview, resultBox);

    function textOptions() {
      return {
        text: textArea.value,
        font: fontSel.value,
        sizePct: Math.max(0.5, Math.min(30, Number(sizeInp.value) || 6)),
        lineHeight: Math.max(1, Math.min(3, Number(lineHeightInp.value) || 1.4)),
        color: colorInp.value,
        strokeColor: strokeColorInp.value,
        stroke: Math.max(0, Math.min(20, Number(strokeInp.value) || 0)),
        opacity: Math.max(5, Math.min(100, Number(opacityInp.value) || 100)) / 100,
        rotate: Math.max(-180, Math.min(180, Number(rotateInp.value) || 0)),
        bold: boldChk.querySelector('input').checked,
        italic: italicChk.querySelector('input').checked,
        shadow: shadowChk.querySelector('input').checked,
        anchor: anchorSel.value,
        offX: Number(offXInp.value) || 0,
        offY: Number(offYInp.value) || 0,
        mode: modeSel.value,
        density: Math.max(1, Math.min(8, Math.round(Number(densityInp.value) || 4))),
      };
    }

    /** 绘制文字块（多行，行距生效）到 ctx 的 (0,0)：返回块尺寸 */
    function drawTextBlock(ctx, lines, o) {
      const font = `${o.italic ? 'italic ' : ''}${o.bold ? '700 ' : '400 '}${ctx._fontSize}px ${FONT_STACKS[o.font] || FONT_STACKS.sans}`;
      ctx.font = font;
      ctx.textBaseline = 'alphabetic';
      const widths = lines.map((ln) => ctx.measureText(ln).width);
      const blockW = Math.max(1, ...widths);
      const lh = ctx._fontSize * o.lineHeight;
      const blockH = lh * lines.length;
      lines.forEach((ln, i) => {
        const x = 0;
        const y = ctx._fontSize + i * lh; // 基线
        if (o.shadow) {
          ctx.shadowColor = 'rgba(0,0,0,0.45)';
          ctx.shadowBlur = ctx._fontSize * 0.25;
          ctx.shadowOffsetX = ctx._fontSize * 0.06;
          ctx.shadowOffsetY = ctx._fontSize * 0.06;
        }
        if (o.stroke > 0) {
          ctx.strokeStyle = o.strokeColor;
          ctx.lineWidth = o.stroke;
          ctx.lineJoin = 'round';
          ctx.strokeText(ln, x, y);
        }
        ctx.fillStyle = o.color;
        ctx.fillText(ln, x, y);
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      });
      return { w: blockW, h: blockH };
    }

    /** 变换+滤镜绘制到新 canvas（预览与导出共用） */
    function drawTexted() {
      if (!state.bitmap) return null;
      const o = textOptions();
      const bmp = state.bitmap;
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const lines = o.text.split(/\r?\n/);
      while (lines.length && lines[0].trim() === '') lines.shift();
      while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
      if (!lines.length) return canvas;
      ctx.globalAlpha = o.opacity;
      // 块尺寸先在独立的小离屏画布上测量（getContext 两次返回同一实例，不能复用主画布）
      const probe = document.createElement('canvas');
      probe.width = 8;
      probe.height = 8;
      const pctx = probe.getContext('2d');
      pctx._fontSize = Math.max(8, Math.round((bmp.width * o.sizePct) / 100));
      const block = drawTextBlock(pctx, lines, { ...o, opacity: 1 });
      ctx._fontSize = pctx._fontSize;
      const places = [];
      if (o.mode === 'tile') {
        for (const p of fullscreenLayout({ vw: canvas.width, vh: canvas.height, density: o.density, stagger: true })) {
          places.push({ cx: p.cx, cy: p.cy });
        }
      } else {
        const pos = anchorOffset(o.anchor, canvas.width, canvas.height, block.w, block.h);
        places.push({ cx: pos.x + o.offX + block.w / 2, cy: pos.y + o.offY + block.h / 2 });
      }
      for (const p of places) {
        ctx.save();
        ctx.translate(p.cx, p.cy);
        ctx.rotate((o.rotate * Math.PI) / 180);
        ctx.translate(-block.w / 2, -block.h / 2);
        drawTextBlock(ctx, lines, o);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      return canvas;
    }

    function sync() {
      goBtn.disabled = !state.bitmap;
      schedulePreview();
    }

    function schedulePreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(renderPreview, 120);
    }

    function renderPreview() {
      const my = ++renderToken;
      if (!state.bitmap) { preview.replaceChildren(); return; }
      const canvas = drawTexted();
      if (my !== renderToken) return;
      canvas.style.cssText = 'max-width:100%;max-height:420px;width:auto;height:auto;border:1px solid var(--border);border-radius:8px';
      preview.replaceChildren(canvas);
    }

    const syncFormVisibility = () => {
      densityField.style.display = modeSel.value === 'tile' ? '' : 'none';
    };
    modeSel.addEventListener('change', () => { syncFormVisibility(); schedulePreview(); });
    for (const el of [textArea, fontSel, sizeInp, lineHeightInp, colorInp, strokeColorInp,
      strokeInp, opacityInp, rotateInp, offXInp, offYInp, densityInp,
      boldChk.querySelector('input'), italicChk.querySelector('input'), shadowChk.querySelector('input')]) {
      el.addEventListener('input', schedulePreview);
      el.addEventListener('change', schedulePreview);
    }
    syncFormVisibility();

    const exec = runWithProgress(resultBox, async (setP) => {
      if (!state.bitmap) throw new Error('请先选择图片');
      const text = textArea.value.trim();
      if (!text) throw new Error('请输入文字内容');
      setP(40, '绘制文字…');
      const canvas = drawTexted();
      setP(75, '编码导出…');
      const fmt = fmtSel.value;
      const blob = await new Promise((r) => canvas.toBlob(r, mimeForExt(fmt)));
      if (!blob) throw new Error('图片编码失败');
      const art = {
        name: buildOutName(state.doc.name, '-文字', fmt),
        mime: mimeForExt(fmt),
        bytes: new Uint8Array(await blob.arrayBuffer()),
      };
      addResultArtifacts([art], { folder: `图片加文字 · ${art.name}` });
      const o = textOptions();
      resultBox.replaceChildren(resultCard({
        arts: [art],
        summary: { 尺寸: `${canvas.width}×${canvas.height}`, 模式: o.mode === 'tile' ? '平铺' : '单次' },
        toolId: 'img-text', toolName: '图片加文字',
        docNames: [state.doc.name],
        inputs: [state.doc],
        options: { ...o, text: text.slice(0, 200), format: fmt },
      }));
      return { artifacts: [art] };
    });
  },
});
