// 图片编辑簇（img-stitch / img-crop / img-edit / img-text / img-merge）共享纯逻辑：
// 画布守卫、拼接布局、裁剪框归一化与比例约束、旋转变换、九宫格锚点、缩放目标、滤镜串、命名。
// 全部纯函数（无 DOM），供工具页与 node 单测共用；解码/绘制等 DOM 路径在各工具页内。

export const MAX_SIDE = 8192; // canvas 单边上限（与 codeshot clampScale 同规则）
export const MAX_AREA = 512e6; // 画布总面积上限（与 md2pdf 长图拼接守卫一致）

/** 九宫格锚点（与 core/watermark-model ANCHORS 同语义） */
export const ANCHOR_LIST = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

export const ANCHOR_LABELS = {
  tl: '左上', tc: '上中', tr: '右上',
  ml: '左中', mc: '正中', mr: '右中',
  bl: '左下', bc: '下中', br: '右下',
};

/** 画布尺寸守卫：合法返回 null，非法返回中文错误消息 */
export function canvasGuard(w, h) {
  const W = Math.round(Number(w));
  const H = Math.round(Number(h));
  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) return '输出尺寸无效';
  if (W > MAX_SIDE || H > MAX_SIDE) return `输出尺寸超限（单边最大 ${MAX_SIDE}px），请减少图片或降低尺寸`;
  if (W * H > MAX_AREA) return '输出画布面积超限，请减少图片数量或降低尺寸';
  return null;
}

/** contain 拟合：内容等比缩放放进目标框，返回 {w,h}（不放大、不裁切） */
export function containSize(sw, sh, tw, th) {
  if (sw <= 0 || sh <= 0 || tw <= 0 || th <= 0) return { w: 0, h: 0 };
  const k = Math.min(tw / sw, th / sh, 1);
  return { w: Math.max(1, Math.round(sw * k)), h: Math.max(1, Math.round(sh * k)) };
}

/**
 * 拼接布局：把 n 张图排进一张画布。
 * @param {Array<{w:number,h:number}>} items 图片原始尺寸（顺序即排列顺序）
 * @param {{dir?:'h'|'v'|'grid', cols?:number, uniform?:boolean, align?:'start'|'center'|'end',
 *          gap?:number, margin?:number}} opts
 *   dir h=横向一行 / v=纵向一列 / grid=网格；cols 网格列数（h/v 忽略）
 *   uniform 以第一张图为基准统一尺寸（h=等高、v=等宽、grid=等格 contain 居中）
 *   align 非 uniform 时较窄图在行/列内的对齐（h 模式管垂直、v 模式管水平；grid 恒居中）
 * @returns {{w:number,h:number,slots:Array<{x:number,y:number,w:number,h:number}>}}
 *   slots[i] 与 items[i] 一一对应；尺寸超限时抛 Error（canvasGuard 文案）
 */
export function computeStitchLayout(items, opts = {}) {
  if (!Array.isArray(items) || items.length === 0) throw new Error('请先选择图片');
  const dir = ['h', 'v', 'grid'].includes(opts.dir) ? opts.dir : 'h';
  const gap = Math.max(0, Math.round(Number(opts.gap) || 0));
  const margin = Math.max(0, Math.round(Number(opts.margin) || 0));
  const align = ['start', 'center', 'end'].includes(opts.align) ? opts.align : 'center';
  const uniform = opts.uniform !== false;
  const sizes = items.map((it) => ({
    w: Math.max(1, Math.round(it.w)),
    h: Math.max(1, Math.round(it.h)),
  }));
  const n = sizes.length;
  const slots = new Array(n);

  if (dir === 'h' || dir === 'v') {
    // 统一基准：以第一张图的对应边为准（h=统一高、v=统一宽）
    let draws = sizes;
    if (uniform) {
      const base = dir === 'h' ? sizes[0].h : sizes[0].w;
      draws = sizes.map((s) => {
        if (dir === 'h') return { w: Math.max(1, Math.round((s.w * base) / s.h)), h: base };
        return { w: base, h: Math.max(1, Math.round((s.h * base) / s.w)) };
      });
    }
    const total = draws.reduce((acc, s) => acc + (dir === 'h' ? s.w : s.h), 0);
    const maxCross = draws.reduce((acc, s) => Math.max(acc, dir === 'h' ? s.h : s.w), 0);
    // gap 只加在排列方向上，交叉方向仅留 margin
    const canvasW = (dir === 'h' ? total + gap * (n - 1) : maxCross) + margin * 2;
    const canvasH = (dir === 'h' ? maxCross : total + gap * (n - 1)) + margin * 2;
    const err = canvasGuard(canvasW, canvasH);
    if (err) throw new Error(err);
    let cursor = margin;
    for (let i = 0; i < n; i++) {
      const s = draws[i];
      if (dir === 'h') {
        const y = align === 'start' ? margin : align === 'end' ? canvasH - margin - s.h : margin + (maxCross - s.h) / 2;
        slots[i] = { x: cursor, y: Math.round(y), w: s.w, h: s.h };
        cursor += s.w + gap;
      } else {
        const x = align === 'start' ? margin : align === 'end' ? canvasW - margin - s.w : margin + (maxCross - s.w) / 2;
        slots[i] = { x: Math.round(x), y: cursor, w: s.w, h: s.h };
        cursor += s.h + gap;
      }
    }
    return { w: Math.round(canvasW), h: Math.round(canvasH), slots };
  }

  // grid：uniform 时以第一张图为单元格；非 uniform 时列宽=列内最大宽、行高=行内最大高，格内居中
  const cols = Math.min(16, Math.max(1, Math.round(Number(opts.cols) || 2)));
  const rows = Math.ceil(n / cols);
  let cellW;
  let cellH;
  if (uniform) {
    cellW = sizes[0].w;
    cellH = sizes[0].h;
  } else {
    cellW = 0;
    cellH = 0;
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const s = sizes[r * cols + c];
        if (s) cellW = Math.max(cellW, s.w);
      }
    }
    for (const s of sizes) cellH = Math.max(cellH, s.h);
  }
  const canvasW = cellW * cols + gap * (cols - 1) + margin * 2;
  const canvasH = cellH * rows + gap * (rows - 1) + margin * 2;
  const err = canvasGuard(canvasW, canvasH);
  if (err) throw new Error(err);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const ox = margin + c * (cellW + gap);
    const oy = margin + r * (cellH + gap);
    const fit = uniform ? containSize(sizes[i].w, sizes[i].h, cellW, cellH) : sizes[i];
    slots[i] = {
      x: Math.round(ox + (cellW - fit.w) / 2),
      y: Math.round(oy + (cellH - fit.h) / 2),
      w: fit.w,
      h: fit.h,
    };
  }
  return { w: Math.round(canvasW), h: Math.round(canvasH), slots };
}

/** 把 {x,y,w,h} 夹取进图像范围（不改变 w/h，只挪位置/截尺寸），保证 w/h ≥ 0 */
export function clampBox(box, imgW, imgH) {
  const x = Math.max(0, Math.min(Math.round(box.x), imgW));
  const y = Math.max(0, Math.min(Math.round(box.y), imgH));
  const w = Math.max(0, Math.min(Math.round(box.w), imgW - x));
  const h = Math.max(0, Math.min(Math.round(box.h), imgH - y));
  return { x, y, w, h };
}

/**
 * 裁剪框应用比例约束：以原框中心为锚，放大到比例允许的最大尺寸，
 * 再整体夹进图像范围（必要时沿轴向图像内收缩）。
 * @param {{x,y,w,h}} box 已 clamp 的框；@param {[number,number]|null} ratio [rw,rh]，null=自由
 * @returns {{x,y,w,h}} 整数框，w/h ≥ 1（图像本身 ≥1 时）
 */
export function applyRatioToBox(box, ratio, imgW, imgH) {
  const b = clampBox(box, imgW, imgH);
  if (!ratio || !(ratio[0] > 0) || !(ratio[1] > 0)) return b;
  const r = ratio[0] / ratio[1];
  let w = b.w;
  let h = w / r;
  if (h > b.h) { h = b.h; w = h * r; }
  // 图像放不下时按图像尺寸等比收缩（留 1px 余量防取整溢出）
  const maxW = imgW - 2;
  const maxH = imgH - 2;
  if (w > maxW) { w = Math.max(1, maxW); h = w / r; }
  if (h > maxH) { h = Math.max(1, maxH); w = h * r; }
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  let cx = b.x + b.w / 2;
  let cy = b.y + b.h / 2;
  cx = Math.max(w / 2, Math.min(cx, imgW - w / 2));
  cy = Math.max(h / 2, Math.min(cy, imgH - h / 2));
  return {
    x: Math.round(cx - w / 2),
    y: Math.round(cy - h / 2),
    w,
    h,
  };
}

/** 任意角度旋转后的外接画布尺寸；90° 倍数精确互换（消除浮点误差） */
export function computeRotateSize(w, h, angleDeg) {
  let a = Number(angleDeg) || 0;
  a = ((a % 360) + 360) % 360;
  if (a === 0) return { w: Math.round(w), h: Math.round(h) };
  if (a === 180) return { w: Math.round(w), h: Math.round(h) };
  if (a === 90 || a === 270) return { w: Math.round(h), h: Math.round(w) };
  const rad = (a * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return { w: Math.ceil(w * cos + h * sin), h: Math.ceil(w * sin + h * cos) };
}

/** 九宫格锚点：内容 (ow×oh) 放进容器 (cw×ch) 的左上坐标（不夹取，允许溢出居中） */
export function anchorOffset(anchor, cw, ch, ow, oh) {
  const fx = { l: 0, c: 0.5, r: 1 }[anchor[1]] ?? 0.5;
  const fy = { t: 0, m: 0.5, b: 1 }[anchor[0]] ?? 0.5;
  return { x: (cw - ow) * fx, y: (ch - oh) * fy };
}

/**
 * 缩放目标尺寸：mode none/percent/width/height；lockRatio 时按宽或高等比推另一边；
 * 结果等比 clamp 到 [1, MAX_SIDE]（超限时整体回落而非截断变形）。
 */
export function scaleTarget(sw, sh, mode, value, lockRatio = true) {
  let w = sw;
  let h = sh;
  const v = Number(value);
  if (mode === 'percent') {
    const p = Math.max(1, Math.min(800, Number.isFinite(v) ? v : 100));
    w = (sw * p) / 100;
    h = (sh * p) / 100;
  } else if (mode === 'width' && Number.isFinite(v) && v > 0) {
    w = Math.min(MAX_SIDE, v);
    h = lockRatio ? (w * sh) / sw : sh;
  } else if (mode === 'height' && Number.isFinite(v) && v > 0) {
    h = Math.min(MAX_SIDE, v);
    w = lockRatio ? (h * sw) / sh : sw;
  }
  const scale = Math.min(1, MAX_SIDE / w, MAX_SIDE / h);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/**
 * 滤镜参数 → canvas ctx.filter 字符串。
 * @param {{brightness?:number, contrast?:number, saturate?:number, grayscale?:number,
 *          sepia?:number, blur?:number}} f 亮度/对比度/饱和度按 100=原样；灰度/棕褐 0-100；模糊 px
 * @returns {string} 全中性时 'none'
 */
export function filterCss(f = {}) {
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const parts = [];
  const br = num(f.brightness, 100) / 100;
  const co = num(f.contrast, 100) / 100;
  const sa = num(f.saturate, 100) / 100;
  const gr = Math.max(0, Math.min(100, num(f.grayscale, 0))) / 100;
  const se = Math.max(0, Math.min(100, num(f.sepia, 0))) / 100;
  const bl = Math.max(0, num(f.blur, 0));
  if (br !== 1) parts.push(`brightness(${br.toFixed(3)})`);
  if (co !== 1) parts.push(`contrast(${co.toFixed(3)})`);
  if (sa !== 1) parts.push(`saturate(${sa.toFixed(3)})`);
  if (gr > 0) parts.push(`grayscale(${gr.toFixed(3)})`);
  if (se > 0) parts.push(`sepia(${se.toFixed(3)})`);
  if (bl > 0) parts.push(`blur(${bl.toFixed(2)}px)`);
  return parts.length ? parts.join(' ') : 'none';
}

/** 文件名 → 小写扩展名（无扩展名返回 ''） */
export function extOfName(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/** 扩展名 → MIME（未知按 PNG 兜底，浏览器导出只认标准 mime） */
export function mimeForExt(ext) {
  switch (String(ext || '').toLowerCase()) {
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'bmp': return 'image/bmp';
    case 'avif': return 'image/avif';
    default: return 'image/png';
  }
}

/** 产物命名：源名去扩展 + 后缀 + .ext（源名空时用 fallback） */
export function buildOutName(srcName, suffix, ext, fallback = '图片') {
  const base = String(srcName || '').replace(/\.[a-z0-9]+$/i, '').trim() || fallback;
  const safe = base.replace(/[\\/:*?"<>|\r\n]+/g, '-').slice(0, 80) || fallback;
  return `${safe}${suffix}.${ext}`;
}
