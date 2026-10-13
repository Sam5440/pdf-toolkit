// 二维码生成（主线程）：包装 qrcode-generator（MIT），产出模块矩阵 / canvas / PNG bytes。
// 样式化渲染（点阵/码眼样式、前景双色渐变、中央 Logo）拆成两半：
//   qrShapes() 纯几何推导（node 可跑，单测直接锁形状规则）；
//   qrToCanvasStyled() 只负责把形状画上 canvas（DOM 仅在函数体内触碰）。
import qrcode from 'qrcode-generator';

// 库默认的 Byte 模式把 charCodeAt 截断为单字节，中文会损坏（扫码出乱码）——启用内置 UTF-8 编码器
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

/**
 * 生成 QR 模块矩阵
 * @param {string} text 内容（自动 UTF-8 编码为 Byte 模式）
 * @param {'L'|'M'|'Q'|'H'} ecLevel 纠错级别
 * @param {number} [typeNumber] 版本 1-40；0 = 自动选择
 * @returns {{size:number, modules:boolean[][], version:number}}
 */
export function qrMatrix(text, ecLevel = 'M', typeNumber = 0) {
  const content = String(text ?? '');
  let qr;
  if (typeNumber > 0) {
    qr = qrcode(typeNumber, ecLevel);
    qr.addData(content, 'Byte');
    qr.make();
  } else {
    // 自动选版：从 1 起逐个尝试（库对超容会抛异常）
    let lastErr = null;
    for (let t = 1; t <= 40; t++) {
      try {
        const q = qrcode(t, ecLevel);
        q.addData(content, 'Byte');
        q.make();
        qr = q;
        break;
      } catch (e) { lastErr = e; }
    }
    if (!qr) throw new Error(`内容过长，无法生成二维码（${content.length} 字符）：${lastErr?.message || ''}`);
  }
  const n = qr.getModuleCount();
  const modules = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
    modules.push(row);
  }
  return { size: n, modules, version: (qr.getModuleCount() - 17) / 4 };
}

const QUIET = 4; // 静区（模块数）

export const QR_MODULE_STYLES = ['square', 'rounded', 'dot'];
export const QR_EYE_STYLES = ['square', 'rounded', 'circle'];

/** 三个码眼（定位图案）的 7×7 区域，{r0,c0} 为区域左上（行,列） */
export function qrFinderRegions(size) {
  return [
    { r0: 0, c0: 0 },
    { r0: 0, c0: size - 7 },
    { r0: size - 7, c0: 0 },
  ];
}

function inFinder(r, c, regions) {
  return regions.some((g) => r >= g.r0 && r < g.r0 + 7 && c >= g.c0 && c < g.c0 + 7);
}

/**
 * 由模块矩阵推导绘制形状列表（纯函数，不触碰 DOM，可单测）。
 * 坐标为「模块单位」（1 模块 = 1），含静区偏移。
 * @param {{size:number, modules:boolean[][]}} matrix
 * @param {{moduleStyle?:'square'|'rounded'|'dot', eyeStyle?:'square'|'rounded'|'circle', quiet?:number}} opts
 * @returns {{quiet:number, total:number, shapes:Array}}
 *   形状：{t:'rect',x,y,w,h,r} | {t:'circle',cx,cy,r} | {t:'ring',cx,cy,ro,ri}
 *        | {t:'rring',cx,cy,wo,ho,ro,wi,hi,ri}（圆角矩形环，外沿 w×h 圆角 ro，内孔 wi×hi 圆角 ri）
 */
export function qrShapes(matrix, { moduleStyle = 'square', eyeStyle = 'square', quiet = QUIET } = {}) {
  const n = matrix.size;
  const off = quiet;
  const shapes = [];
  const regions = qrFinderRegions(n);

  // 码眼：非 square 样式时整体单独绘制（外环 + 中心 3×3），数据循环跳过码眼模块
  if (eyeStyle === 'rounded') {
    for (const g of regions) {
      shapes.push({ t: 'rring', cx: g.c0 + 3.5 + off, cy: g.r0 + 3.5 + off, wo: 7, ho: 7, ro: 2.2, wi: 5, hi: 5, ri: 1.4 });
      shapes.push({ t: 'rect', x: g.c0 + 2 + off, y: g.r0 + 2 + off, w: 3, h: 3, r: 1 });
    }
  } else if (eyeStyle === 'circle') {
    for (const g of regions) {
      shapes.push({ t: 'ring', cx: g.c0 + 3.5 + off, cy: g.r0 + 3.5 + off, ro: 3.5, ri: 2.5 });
      shapes.push({ t: 'circle', cx: g.c0 + 3.5 + off, cy: g.r0 + 3.5 + off, r: 1.5 });
    }
  }

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!matrix.modules[r][c]) continue;
      if (eyeStyle !== 'square' && inFinder(r, c, regions)) continue; // 码眼已单独绘制
      const x = c + off;
      const y = r + off;
      if (moduleStyle === 'dot') shapes.push({ t: 'circle', cx: x + 0.5, cy: y + 0.5, r: 0.5 });
      else if (moduleStyle === 'rounded') shapes.push({ t: 'rect', x, y, w: 1, h: 1, r: 0.3 });
      else shapes.push({ t: 'rect', x, y, w: 1, h: 1, r: 0 });
    }
  }
  return { quiet: off, total: n + off * 2, shapes };
}

/** 圆角矩形路径（手写 arcTo，兼容无 ctx.roundRect 的环境） */
function pathRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

function paintShape(ctx, s, k) {
  if (s.t === 'rect') {
    ctx.beginPath();
    pathRoundRect(ctx, s.x * k, s.y * k, s.w * k, s.h * k, (s.r || 0) * k);
    ctx.fill();
  } else if (s.t === 'circle') {
    ctx.beginPath();
    ctx.arc(s.cx * k, s.cy * k, s.r * k, 0, Math.PI * 2);
    ctx.fill();
  } else if (s.t === 'ring') {
    ctx.beginPath();
    ctx.arc(s.cx * k, s.cy * k, s.ro * k, 0, Math.PI * 2);
    ctx.arc(s.cx * k, s.cy * k, s.ri * k, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
  } else if (s.t === 'rring') {
    ctx.beginPath();
    pathRoundRect(ctx, (s.cx - s.wo / 2) * k, (s.cy - s.ho / 2) * k, s.wo * k, s.ho * k, s.ro * k);
    pathRoundRect(ctx, (s.cx - s.wi / 2) * k, (s.cy - s.hi / 2) * k, s.wi * k, s.hi * k, s.ri * k);
    ctx.fill('evenodd');
  }
}

/**
 * 样式化渲染到 canvas。
 * @param {{size:number, modules:boolean[][]}} matrix
 * @param {{
 *   scale?:number, moduleStyle?:'square'|'rounded'|'dot', eyeStyle?:'square'|'rounded'|'circle',
 *   dark?:string, dark2?:string, light?:string,
 *   logo?:CanvasImageSource|null, logoScale?:number,
 * }} opts
 *   dark2 非空时前景走左上→右下线性渐变（dark → dark2）；
 *   logo 传可绘制的图像源（HTMLImageElement / ImageBitmap / canvas），居中留白，logoScale 为
 *   Logo 边长占码区（不含静区）比例（0.1-0.3，过大影响识别，UI 建议配 H 级纠错）。
 */
export function qrToCanvasStyled(matrix, {
  scale = 8,
  moduleStyle = 'square',
  eyeStyle = 'square',
  dark = '#000000',
  dark2 = '',
  light = '#ffffff',
  logo = null,
  logoScale = 0.22,
} = {}) {
  const { total, shapes } = qrShapes(matrix, { moduleStyle, eyeStyle });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = total * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (dark2) {
    const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    g.addColorStop(0, dark);
    g.addColorStop(1, dark2);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = dark;
  }
  for (const s of shapes) paintShape(ctx, s, scale);
  if (logo) {
    const box = matrix.size * Math.min(0.35, Math.max(0.08, Number(logoScale) || 0.22)) * scale;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    ctx.fillStyle = light; // 居中留白底板（遮挡码点，靠纠错级别补偿）
    ctx.beginPath();
    pathRoundRect(ctx, cx - box / 2, cy - box / 2, box, box, box * 0.16);
    ctx.fill();
    const lw = logo.width || 0;
    const lh = logo.height || 0;
    if (lw > 0 && lh > 0) {
      const pad = box * 0.12;
      const k = Math.min((box - pad * 2) / lw, (box - pad * 2) / lh);
      const w = lw * k;
      const h = lh * k;
      ctx.drawImage(logo, cx - w / 2, cy - h / 2, w, h);
    }
  }
  return canvas;
}

/** 渲染到 canvas（黑模块/白底，含静区）——向后兼容入口 */
export function qrToCanvas(matrix, { scale = 8, dark = '#000000', light = '#ffffff' } = {}) {
  return qrToCanvasStyled(matrix, { scale, dark, light });
}

/** 渲染为 PNG Uint8Array（style 为 qrToCanvasStyled 的样式选项，可选） */
export async function qrPng(text, { ecLevel = 'M', scale = 8, ...style } = {}) {
  const matrix = qrMatrix(text, ecLevel);
  const canvas = qrToCanvasStyled(matrix, { scale, ...style });
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), size: matrix.size, version: matrix.version };
}
