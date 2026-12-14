// 图片调整（图片编辑簇）：批量旋转（90° 步进/任意角度+补角背景）、水平/垂直翻转、
// 按百分比或宽高等比缩放、亮度/对比度/饱和度/灰度/棕褐/模糊调色滤镜，首图实时预览。
import { registerTool } from '../core.js';
import { inputPanel } from '../../components/input.js';
import { field, select, numberInput, checkbox, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import {
  canvasGuard, computeRotateSize, scaleTarget, filterCss, buildOutName, MAX_SIDE,
} from './imgedit-core.js';
import { outputCanvas, encodeCanvas } from './image-canvas.js';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif';
const ACCEPT_TEST = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

registerTool({
  id: 'img-edit',
  name: '图片调整',
  group: 'm-util',
  desc: '批量旋转翻转缩放图片，亮度对比度饱和度等调色滤镜，实时预览',
  accepts: 'pdf',
  multiple: true,
  render(container) {
    const state = { docs: [] };
    const bitmaps = new Map(); // docId → ImageBitmap
    let previewTimer = 0;
    let renderToken = 0; // 异步预览防竞态

    const panel = inputPanel({
      multiple: true,
      accept: ACCEPT,
      acceptTest: ACCEPT_TEST,
      acceptHint: '支持 PNG/JPG/WebP/GIF/BMP/AVIF（可多选批量处理）',
      onAdd(added) {
        state.docs.push(...added);
        sync();
      },
      onRemove(removed) {
        state.docs = state.docs.filter((d) => d.id !== removed.id);
        bitmaps.get(removed.id)?.close();
        bitmaps.delete(removed.id);
        sync();
      },
    });

    const { card, body } = paramsCard();

    // ---- 变换 ----
    const rotateSel = select([
      { value: '0', label: '不旋转' },
      { value: '90', label: '旋转 90°' },
      { value: '180', label: '旋转 180°' },
      { value: '270', label: '旋转 270°' },
      { value: 'custom', label: '自定义角度' },
    ], '0');
    rotateSel.setAttribute('data-ie-rotate', '');
    const rotateRow = document.createElement('div');
    rotateRow.className = 'field-row';
    const angleInp = numberInput(15, { min: -180, max: 180, step: 1 });
    angleInp.setAttribute('data-ie-angle', '');
    const angleField = field('角度（°）', angleInp, '任意角度，空白处用背景色填充');
    angleField.style.display = 'none';
    rotateRow.append(field('旋转', rotateSel), angleField);
    body.appendChild(rotateRow);

    const bgInput = document.createElement('input');
    bgInput.type = 'color';
    bgInput.value = '#ffffff';
    bgInput.setAttribute('data-ie-bg', '');
    const bgField = field('补角背景色', bgInput, '自定义角度旋转后的画布空角颜色');
    bgField.style.display = 'none';
    body.appendChild(bgField);

    const flipRow = document.createElement('div');
    flipRow.className = 'field-row';
    const flipHChk = checkbox('水平翻转', false);
    flipHChk.querySelector('input').setAttribute('data-ie-fliph', '');
    const flipVChk = checkbox('垂直翻转', false);
    flipVChk.querySelector('input').setAttribute('data-ie-flipv', '');
    flipRow.append(flipHChk, flipVChk);
    body.appendChild(flipRow);

    // ---- 缩放 ----
    const scaleRow = document.createElement('div');
    scaleRow.className = 'field-row';
    const scaleMode = select([
      { value: 'none', label: '不缩放' },
      { value: 'percent', label: '按百分比' },
      { value: 'width', label: '按宽度' },
      { value: 'height', label: '按高度' },
    ], 'none');
    scaleMode.setAttribute('data-ie-scalemode', '');
    const scaleVal = numberInput(100, { min: 1, max: 800, step: 1 });
    scaleVal.setAttribute('data-ie-scaleval', '');
    const scaleValField = field('数值', scaleVal, '百分比 / 目标宽 / 目标高 px');
    scaleValField.style.display = 'none';
    const lockChk = checkbox('锁定宽高比', true);
    lockChk.querySelector('input').setAttribute('data-ie-lock', '');
    scaleRow.append(field('缩放方式', scaleMode), scaleValField, lockChk);
    body.appendChild(scaleRow);

    // ---- 滤镜 ----
    const filterBox = document.createElement('div');
    const filterTitle = document.createElement('b');
    filterTitle.style.fontSize = '13.5px';
    filterTitle.textContent = '调色滤镜（100 / 0 为原样）';
    filterBox.appendChild(filterTitle);
    const mkSlider = (label, val, { min, max, attr }) => {
      const i = numberInput(val, { min, max, step: 1 });
      i.setAttribute(attr, '');
      return field(label, i);
    };
    const filterRow1 = document.createElement('div');
    filterRow1.className = 'field-row';
    filterRow1.append(
      mkSlider('亮度', 100, { min: 0, max: 200, attr: 'data-ie-brightness' }),
      mkSlider('对比度', 100, { min: 0, max: 200, attr: 'data-ie-contrast' }),
      mkSlider('饱和度', 100, { min: 0, max: 200, attr: 'data-ie-saturate' }),
    );
    const filterRow2 = document.createElement('div');
    filterRow2.className = 'field-row';
    filterRow2.append(
      mkSlider('灰度', 0, { min: 0, max: 100, attr: 'data-ie-grayscale' }),
      mkSlider('棕褐', 0, { min: 0, max: 100, attr: 'data-ie-sepia' }),
      mkSlider('模糊（px）', 0, { min: 0, max: 20, attr: 'data-ie-blur' }),
    );
    filterBox.append(filterRow1, filterRow2);
    body.appendChild(filterBox);

    // ---- 输出 ----
    const fmtRow = document.createElement('div');
    fmtRow.className = 'field-row';
    const fmtSel = select([
      { value: 'png', label: 'PNG（无损，支持透明）' },
      { value: 'jpg', label: 'JPG（体积小，透明处填白）' },
    ], 'png');
    fmtSel.setAttribute('data-ie-fmt', '');
    const qualityInp = numberInput(90, { min: 10, max: 100, step: 1 });
    qualityInp.setAttribute('data-ie-quality', '');
    const qualityField = field('JPG 质量', qualityInp);
    qualityField.style.display = 'none';
    fmtRow.append(field('输出格式', fmtSel), qualityField);
    body.appendChild(fmtRow);

    const goBtn = button('开始调整图片', 'btn-primary', () => exec());
    goBtn.style.cssText = 'width:100%;margin-top:14px';

    const preview = document.createElement('div');
    preview.setAttribute('data-ie-preview', '');
    preview.style.cssText = 'display:flex;justify-content:center;padding:12px;margin-top:14px;overflow:auto';
    const resultBox = document.createElement('div');

    container.append(panel.el, card, goBtn, preview, resultBox);

    function transformOptions() {
      const rot = rotateSel.value === 'custom'
        ? Math.max(-180, Math.min(180, Number(angleInp.value) || 0))
        : Number(rotateSel.value);
      return {
        rotate: rot,
        flipH: flipHChk.querySelector('input').checked,
        flipV: flipVChk.querySelector('input').checked,
        bg: bgInput.value,
      };
    }

    function scaleOptions() {
      return {
        mode: scaleMode.value,
        value: Number(scaleVal.value) || 100,
        lockRatio: lockChk.querySelector('input').checked,
      };
    }

    function filterOptions() {
      const num = (sel) => {
        const el = body.querySelector(sel);
        return el ? Number(el.value) : undefined;
      };
      return {
        brightness: num('[data-ie-brightness]'),
        contrast: num('[data-ie-contrast]'),
        saturate: num('[data-ie-saturate]'),
        grayscale: num('[data-ie-grayscale]'),
        sepia: num('[data-ie-sepia]'),
        blur: num('[data-ie-blur]'),
      };
    }

    async function ensureBitmap(doc) {
      let bmp = bitmaps.get(doc.id);
      if (!bmp) {
        try {
          bmp = await createImageBitmap(doc.file);
        } catch {
          throw new Error(`无法解码 ${doc.name}，请换一张（TIFF 不支持）`);
        }
        bitmaps.set(doc.id, bmp);
      }
      return bmp;
    }

    /** 变换+滤镜绘制到新 canvas（预览与导出共用同一代码路径） */
    async function drawEdited(doc, transform, scaling, filters, format) {
      const bmp = await ensureBitmap(doc);
      // 先旋转定外接尺寸，再缩放
      const rotated = computeRotateSize(bmp.width, bmp.height, transform.rotate);
      const target = scaling.mode === 'none'
        ? { w: rotated.w, h: rotated.h }
        : scaleTarget(rotated.w, rotated.h, scaling.mode, scaling.value, scaling.lockRatio);
      const err = canvasGuard(target.w, target.h);
      if (err) throw new Error(err);
      const { canvas, context: ctx } = outputCanvas(target.w, target.h, format, transform.rotate % 90 ? transform.bg : null);
      ctx.save();
      ctx.filter = filterCss(filters);
      ctx.translate(target.w / 2, target.h / 2);
      ctx.scale((transform.flipH ? -1 : 1) * target.w / rotated.w, (transform.flipV ? -1 : 1) * target.h / rotated.h);
      ctx.rotate((transform.rotate * Math.PI) / 180);
      ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
      ctx.restore();
      return canvas;
    }

    function sync() {
      schedulePreview();
    }

    function schedulePreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(renderPreview, 120);
    }

    async function renderPreview() {
      const my = ++renderToken;
      if (!state.docs.length) { preview.replaceChildren(); return; }
      try {
        const canvas = await drawEdited(state.docs[0], transformOptions(), scaleOptions(), filterOptions(), fmtSel.value);
        if (my !== renderToken) return;
        canvas.style.cssText = 'max-width:100%;max-height:380px;width:auto;height:auto;border:1px solid var(--border);border-radius:8px';
        const size = document.createElement('span');
        size.className = 'hint';
        size.textContent = `首图输出 ${canvas.width} × ${canvas.height} px · ${fmtSel.value.toUpperCase()}`;
        preview.style.flexDirection = 'column';
        preview.style.alignItems = 'center';
        preview.replaceChildren(canvas, size);
      } catch (e) {
        if (my !== renderToken) return;
        const hint = document.createElement('div');
        hint.className = 'hint';
        hint.textContent = e.message || '预览失败';
        preview.replaceChildren(hint);
      }
    }

    const syncFormVisibility = () => {
      const custom = rotateSel.value === 'custom';
      angleField.style.display = custom ? '' : 'none';
      bgField.style.display = custom ? '' : 'none';
      scaleValField.style.display = scaleMode.value === 'none' ? 'none' : '';
      scaleVal.max = String(scaleMode.value === 'percent' ? 800 : MAX_SIDE);
      lockChk.style.display = ['width', 'height'].includes(scaleMode.value) ? '' : 'none';
      qualityField.style.display = fmtSel.value === 'jpg' ? '' : 'none';
    };
    for (const el of [rotateSel, scaleMode, fmtSel]) {
      el.addEventListener('change', () => { syncFormVisibility(); schedulePreview(); });
    }
    for (const el of body.querySelectorAll('[data-ie-angle],[data-ie-bg],[data-ie-fliph],[data-ie-flipv],[data-ie-scaleval],[data-ie-lock],[data-ie-brightness],[data-ie-contrast],[data-ie-saturate],[data-ie-grayscale],[data-ie-sepia],[data-ie-blur]')) {
      el.addEventListener('input', schedulePreview);
      el.addEventListener('change', schedulePreview);
    }
    syncFormVisibility(); // 初始按默认参数隐藏条件字段

    const exec = runWithProgress(resultBox, async (setP) => {
      if (!state.docs.length) throw new Error('请先选择图片');
      const fmt = fmtSel.value;
      const quality = Math.min(100, Math.max(10, Math.round(Number(qualityInp.value) || 90))) / 100;
      const arts = [];
      const t = transformOptions();
      const sc = scaleOptions();
      const flt = filterOptions();
      const docs = [...state.docs];
      for (const [index, doc] of docs.entries()) {
        setP(10 + Math.round((index / docs.length) * 80), `处理 ${doc.name}…`);
        const canvas = await drawEdited(doc, t, sc, flt, fmt);
        arts.push({ name: buildOutName(doc.name, '-调整', fmt), ...await encodeCanvas(canvas, fmt, quality) });
        if (index > 0) {
          bitmaps.get(doc.id)?.close();
          bitmaps.delete(doc.id);
        }
      }
      addResultArtifacts(arts, { folder: '图片调整' });
      resultBox.replaceChildren(resultCard({
        arts,
        summary: { 张数: arts.length, 格式: fmt.toUpperCase() },
        toolId: 'img-edit', toolName: '图片调整',
        docNames: docs.map((doc) => doc.name),
        inputs: docs,
        options: {
          rotate: t.rotate, flipH: t.flipH, flipV: t.flipV, bg: t.bg,
          scaleMode: sc.mode, scaleValue: sc.value, lockRatio: sc.lockRatio,
          filter: flt, format: fmt,
        },
      }));
      return { artifacts: arts };
    });
  },
});
