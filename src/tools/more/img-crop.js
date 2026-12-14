// 图片裁剪（图片编辑簇）：预览画布上拖动四边/四角手柄框选保留区域（暗色遮罩实时预览），
// 预设比例（自由/1:1/4:3/16:9/3:4/9:16）、数值精调、一键自动识别白边/黑边（复用 crop-detect）、
// 输出缩放与 PNG/JPG 导出。裁剪框坐标以原图像素存储，显示按比例换算。
import { registerTool } from '../core.js';
import { inputPanel } from '../../components/input.js';
import { field, select, numberInput, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import { detectBorders } from './crop-detect.js';
import { clampBox, applyRatioToBox, buildOutName, canvasGuard } from './imgedit-core.js';
import { outputCanvas, encodeCanvas } from './image-canvas.js';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif';
const ACCEPT_TEST = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const LINE_COLOR = '#e11d48';
const MIN_BOX = 16; // 原图像素，裁剪框最小边长

const RATIOS = [
  { value: 'free', label: '自由比例', ratio: null },
  { value: '1:1', label: '1:1 方形', ratio: [1, 1] },
  { value: '4:3', label: '4:3 横向', ratio: [4, 3] },
  { value: '16:9', label: '16:9 宽屏', ratio: [16, 9] },
  { value: '3:4', label: '3:4 纵向', ratio: [3, 4] },
  { value: '9:16', label: '9:16 竖屏', ratio: [9, 16] },
];

registerTool({
  id: 'img-crop',
  name: '图片裁剪',
  group: 'm-util',
  desc: '拖拽框选裁剪图片：预设比例、数值精调、自动识别白边黑边、输出缩放',
  accepts: 'pdf',
  multiple: false,
  defaultFav: true,
  render(container) {
    const state = {
      doc: null, bitmap: null,
      imgW: 0, imgH: 0, // 原图像素
      box: { x: 0, y: 0, w: 0, h: 0 }, // 裁剪框（原图像素）
    };
    let drag = null; // { axes, start:{x,y}, box0 }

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
        loadBitmap();
      },
      onRemove() {
        state.doc = null;
        state.bitmap?.close?.();
        state.bitmap = null;
        loadBitmap();
      },
    });

    // ---- 预览卡（画布 + 拖拽手柄） ----
    const previewCard = document.createElement('div');
    previewCard.className = 'card';
    previewCard.style.marginTop = '14px';
    const pbody = document.createElement('div');
    pbody.className = 'card-body';

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px';
    const pageInfo = document.createElement('span');
    pageInfo.className = 'muted-sm';
    pageInfo.setAttribute('data-ic-pageinfo', '');
    pageInfo.style.cssText = 'flex-basis:100%;min-width:0';
    pageInfo.textContent = '未选择图片';
    const detectBtn = button('自动识别边框', 'btn-outline btn-sm', () => detectEdges());
    detectBtn.setAttribute('data-ic-detect', '');
    detectBtn.style.marginLeft = 'auto';
    const fullBtn = button('恢复全图', 'btn-outline btn-sm', () => {
      setBox({ x: 0, y: 0, w: state.imgW, h: state.imgH });
    });
    fullBtn.setAttribute('data-ic-full', '');
    bar.append(detectBtn, fullBtn, pageInfo);

    const stage = document.createElement('div');
    stage.setAttribute('data-ic-stage', '');
    stage.hidden = true;
    stage.style.cssText = 'position:relative;display:inline-block;max-width:100%;background:#fff;box-shadow:var(--shadow)';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-ic-canvas', '');
    canvas.style.cssText = 'display:block;max-width:100%;max-height:66vh;width:auto;height:auto;touch-action:none';
    stage.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const emptyHint = document.createElement('div');
    emptyHint.className = 'muted-sm';
    emptyHint.style.cssText = 'padding:38px 0;text-align:center';
    emptyHint.textContent = '上传图片后在此拖动四边/四角手柄框选保留区域';
    const hintEl = document.createElement('div');
    hintEl.className = 'hint';
    hintEl.style.marginTop = '10px';
    hintEl.textContent = '暗色部分将被裁掉；切换预设比例会把当前框调整为对应比例；「自动识别边框」检测四周纯白/纯黑边。';
    pbody.append(bar, stage, emptyHint, hintEl);
    previewCard.appendChild(pbody);

    // 拖拽手柄（透明命中区，线条画在 canvas 上）
    const mkHandle = (css, attr) => {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;touch-action:none;${css}`;
      el.setAttribute('aria-hidden', 'true');
      if (attr) el.setAttribute(attr.name, attr.value);
      stage.appendChild(el);
      return el;
    };
    const EDGE_V = 'width:26px;margin-left:-13px;top:0;bottom:0;cursor:ew-resize';
    const EDGE_H = 'height:26px;margin-top:-13px;left:0;right:0;cursor:ns-resize';
    const hL = mkHandle(EDGE_V, { name: 'data-ic-edge', value: 'left' });
    const hR = mkHandle(EDGE_V, { name: 'data-ic-edge', value: 'right' });
    const hT = mkHandle(EDGE_H, { name: 'data-ic-edge', value: 'top' });
    const hB = mkHandle(EDGE_H, { name: 'data-ic-edge', value: 'bottom' });
    const CORNER = 'width:30px;height:30px;margin:-15px 0 0 -15px;';
    const cTL = mkHandle(`${CORNER}cursor:nwse-resize`, { name: 'data-ic-corner', value: 'tl' });
    const cTR = mkHandle(`${CORNER}cursor:nesw-resize`, { name: 'data-ic-corner', value: 'tr' });
    const cBR = mkHandle(`${CORNER}cursor:nwse-resize`, { name: 'data-ic-corner', value: 'br' });
    const cBL = mkHandle(`${CORNER}cursor:nesw-resize`, { name: 'data-ic-corner', value: 'bl' });

    // ---- 参数卡 ----
    const { card, body } = paramsCard();

    const ratioSel = select(RATIOS.map((r) => ({ value: r.value, label: r.label })), 'free');
    ratioSel.setAttribute('data-ic-ratio', '');
    body.appendChild(field('预设比例', ratioSel, '切换后把当前框调整为该比例（以框中心为锚）'));

    const valsRow = document.createElement('div');
    valsRow.className = 'field-row';
    const mkVal = (key, ph) => {
      const i = numberInput('', { min: 0, step: 1 });
      i.placeholder = ph;
      i.setAttribute(`data-ic-${key}`, '');
      i.style.cssText = 'flex:1 1 0;min-width:0';
      i.addEventListener('input', () => {
        if (!state.bitmap) return;
        const b = {
          x: Number(body.querySelector('[data-ic-x]').value) || 0,
          y: Number(body.querySelector('[data-ic-y]').value) || 0,
          w: Number(body.querySelector('[data-ic-w]').value) || 0,
          h: Number(body.querySelector('[data-ic-h]').value) || 0,
        };
        if (b.w > 0 && b.h > 0) setBox(b, { fromInputs: true });
        else goBtn.disabled = true;
      });
      return i;
    };
    const xInp = mkVal('x', 'X');
    const yInp = mkVal('y', 'Y');
    const wInp = mkVal('w', '宽');
    const hInp = mkVal('h', '高');
    valsRow.append(xInp, yInp, wInp, hInp);
    body.appendChild(field('裁剪框（X · Y · 宽 · 高，原图 px）', valsRow, '与预览拖拽联动'));

    const scaleInp = numberInput(100, { min: 10, max: 200, step: 5 });
    scaleInp.setAttribute('data-ic-scale', '');
    const fmtSel = select([
      { value: 'png', label: 'PNG（无损，支持透明）' },
      { value: 'jpg', label: 'JPG（体积小，透明处填白）' },
    ], 'png');
    fmtSel.setAttribute('data-ic-fmt', '');
    const outRow = document.createElement('div');
    outRow.className = 'field-row';
    outRow.append(
      field('输出缩放（%）', scaleInp),
      field('输出格式', fmtSel),
    );
    body.appendChild(outRow);

    const goBtn = button('裁剪并导出', 'btn-primary', () => exec());
    goBtn.setAttribute('data-ic-go', '');
    goBtn.style.cssText = 'width:100%;margin-top:14px';
    goBtn.disabled = true;

    const resultBox = document.createElement('div');
    container.append(panel.el, previewCard, card, goBtn, resultBox);

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const curRatio = () => RATIOS.find((r) => r.value === ratioSel.value)?.ratio || null;

    function setBox(box, { fromInputs = false } = {}) {
      if (!state.bitmap) return;
      const b0 = clampBox(box, state.imgW, state.imgH);
      const ratio = curRatio();
      const b = ratio ? applyRatioToBox(b0, ratio, state.imgW, state.imgH) : b0;
      state.box = b;
      paint();
      // 自由比例下输入驱动不回写（避免打断输入）；比例收敛后必须回写保持一致
      syncInputs(fromInputs && !ratio);
      goBtn.disabled = !(b.w >= 1 && b.h >= 1);
    }

    function syncInputs(skip = false) {
      if (skip) return; // 输入框驱动更新时不回写（避免打断输入）
      const r = (v) => String(Math.round(v));
      xInp.value = r(state.box.x);
      yInp.value = r(state.box.y);
      wInp.value = r(state.box.w);
      hInp.value = r(state.box.h);
    }

    function loadBitmap() {
      if (!state.bitmap) {
        stage.hidden = true;
        emptyHint.hidden = false;
        pageInfo.textContent = '未选择图片';
        goBtn.disabled = true;
        return;
      }
      state.imgW = state.bitmap.width;
      state.imgH = state.bitmap.height;
      // 显示画布：长边压到 720px 内（拖拽坐标按比例换算回原图像素）
      const k = Math.min(1, 720 / Math.max(state.imgW, state.imgH));
      canvas.width = Math.max(1, Math.round(state.imgW * k));
      canvas.height = Math.max(1, Math.round(state.imgH * k));
      pageInfo.textContent = `${state.doc.name} · ${state.imgW}×${state.imgH} px`;
      stage.hidden = false;
      emptyHint.hidden = true;
      setBox({ x: 0, y: 0, w: state.imgW, h: state.imgH });
    }

    const viewScale = () => (state.imgW ? canvas.width / state.imgW : 1);

    function paint() {
      if (!state.bitmap || !canvas.width) return;
      const k = viewScale();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(state.bitmap, 0, 0, canvas.width, canvas.height);
      const x0 = state.box.x * k;
      const y0 = state.box.y * k;
      const x1 = (state.box.x + state.box.w) * k;
      const y1 = (state.box.y + state.box.h) * k;
      ctx.fillStyle = 'rgba(15,23,42,0.55)';
      ctx.fillRect(0, 0, canvas.width, y0);
      ctx.fillRect(0, y1, canvas.width, canvas.height - y1);
      ctx.fillRect(0, y0, x0, y1 - y0);
      ctx.fillRect(x1, y0, canvas.width - x1, y1 - y0);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 3.5;
      strokeBox(x0, y0, x1, y1);
      ctx.strokeStyle = LINE_COLOR;
      ctx.lineWidth = 1.5;
      strokeBox(x0, y0, x1, y1);
      // 保留区尺寸标注（原图像素）
      const label = `${Math.round(state.box.w)} × ${Math.round(state.box.h)} px`;
      ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeText(label, x0 + 8, y0 + 8);
      ctx.fillStyle = LINE_COLOR;
      ctx.fillText(label, x0 + 8, y0 + 8);
      positionHandles();
    }

    function strokeBox(x0, y0, x1, y1) {
      ctx.beginPath();
      ctx.moveTo(x0, y0); ctx.lineTo(x1, y0);
      ctx.lineTo(x1, y1); ctx.lineTo(x0, y1);
      ctx.closePath();
      ctx.stroke();
    }

    function positionHandles() {
      const set = (el, xPct, yPct) => {
        if (xPct != null) el.style.left = `${xPct}%`;
        if (yPct != null) el.style.top = `${yPct}%`;
      };
      const xl = (state.box.x / state.imgW) * 100;
      const xr = ((state.box.x + state.box.w) / state.imgW) * 100;
      const yt = (state.box.y / state.imgH) * 100;
      const yb = ((state.box.y + state.box.h) / state.imgH) * 100;
      set(hL, xl, null); set(hR, xr, null); set(hT, null, yt); set(hB, null, yb);
      set(cTL, xl, yt); set(cTR, xr, yt); set(cBR, xr, yb); set(cBL, xl, yb);
    }

    // ---- 拖拽（clientX/Y → 原图像素） ----
    const evPt = (e) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.width ? ((e.clientX - rect.left) / rect.width) * state.imgW : 0,
        y: rect.height ? ((e.clientY - rect.top) / rect.height) * state.imgH : 0,
      };
    };

    function bindDrag(el, axes) {
      el.addEventListener('pointerdown', (e) => {
        if (!state.bitmap) return;
        e.preventDefault();
        drag = { axes, start: evPt(e), box0: { ...state.box } };
        el.setPointerCapture?.(e.pointerId);
      });
      el.addEventListener('pointermove', (e) => {
        if (!drag || !el.hasPointerCapture?.(e.pointerId)) return;
        const p = evPt(e);
        const dx = p.x - drag.start.x;
        const dy = p.y - drag.start.y;
        const o = drag.box0;
        let x0 = o.x;
        let y0 = o.y;
        let x1 = o.x + o.w;
        let y1 = o.y + o.h;
        if (drag.axes.l) x0 = clamp(o.x + dx, 0, x1 - MIN_BOX);
        if (drag.axes.r) x1 = clamp(o.x + o.w + dx, x0 + MIN_BOX, state.imgW);
        if (drag.axes.t) y0 = clamp(o.y + dy, 0, y1 - MIN_BOX);
        if (drag.axes.b) y1 = clamp(o.y + o.h + dy, y0 + MIN_BOX, state.imgH);
        state.box = { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
        paint();
        syncInputs();
      });
      const up = () => {
        if (!drag) return;
        drag = null;
        // 松手后按预设比例收敛（拖动过程自由，收敛以框中心为锚）
        if (curRatio()) setBox(state.box);
        else goBtn.disabled = !(state.box.w >= 1 && state.box.h >= 1);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
    bindDrag(hL, { l: true });
    bindDrag(hR, { r: true });
    bindDrag(hT, { t: true });
    bindDrag(hB, { b: true });
    bindDrag(cTL, { l: true, t: true });
    bindDrag(cTR, { r: true, t: true });
    bindDrag(cBR, { r: true, b: true });
    bindDrag(cBL, { l: true, b: true });

    ratioSel.addEventListener('change', () => {
      if (state.bitmap) setBox(state.box); // 切比例即收敛当前框
    });

    // ---- 自动识别白边/黑边（基于显示画布分辨率，换算回原图像素） ----
    function detectEdges() {
      if (!state.bitmap) { toast('请先选择图片', 'error'); return; }
      const { context } = outputCanvas(canvas.width, canvas.height, 'png');
      context.drawImage(state.bitmap, 0, 0, canvas.width, canvas.height);
      const m = detectBorders(context.getImageData(0, 0, canvas.width, canvas.height));
      if (m.uniform) {
        toast('整图近纯色，未识别到内容边界', 'error');
        return;
      }
      const k = 1 / viewScale(); // 显示像素 → 原图像素
      setBox({
        x: m.left * k,
        y: m.top * k,
        w: (canvas.width - m.left - m.right) * k,
        h: (canvas.height - m.top - m.bottom) * k,
      });
      toast(`已识别${m.bg === 'white' ? '白' : '黑'}边并框选内容区域`);
    }

    const exec = runWithProgress(resultBox, async (setP) => {
      if (!state.bitmap) throw new Error('请先选择图片');
      if (state.box.w < 1 || state.box.h < 1) throw new Error('裁剪区域无效，请调整裁剪框');
      const fmt = fmtSel.value;
      const scale = Math.max(10, Math.min(200, Number(scaleInp.value) || 100)) / 100;
      const outW = Math.max(1, Math.round(state.box.w * scale));
      const outH = Math.max(1, Math.round(state.box.h * scale));
      const err = canvasGuard(outW, outH);
      if (err) throw new Error(err);
      setP(40, '裁剪导出…');
      const { canvas: output, context } = outputCanvas(outW, outH, fmt);
      context.drawImage(
        state.bitmap,
        state.box.x, state.box.y, state.box.w, state.box.h,
        0, 0, outW, outH,
      );
      const art = {
        name: buildOutName(state.doc.name, '-裁剪', fmt),
        ...await encodeCanvas(output, fmt),
      };
      addResultArtifacts([art], { folder: `图片裁剪 · ${art.name}` });
      resultBox.replaceChildren(resultCard({
        arts: [art],
        summary: { 裁剪: `${Math.round(state.box.w)}×${Math.round(state.box.h)} → ${outW}×${outH}` },
        toolId: 'img-crop', toolName: '图片裁剪',
        docNames: [state.doc.name],
        inputs: [state.doc],
        options: {
          x: Math.round(state.box.x), y: Math.round(state.box.y),
          w: Math.round(state.box.w), h: Math.round(state.box.h),
          ratio: ratioSel.value, scalePct: Math.round(scale * 100), format: fmt,
        },
      }));
      return { artifacts: [art] };
    });
  },
});
