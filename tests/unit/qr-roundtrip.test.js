// 生成二维码（含中文 UTF-8 修复）往返锁：qrMatrix → 位图（RGBA，含静区）→ jsQR 解码
// 样式化部分：qrShapes 纯几何（node 无 DOM 也可跑）→ 按形状规则手绘 RGBA → jsQR 往返
import { describe, it, expect } from 'vitest';
import jsQR from 'jsqr';
import { qrMatrix, qrShapes } from '../../src/core/qr.js';

function matrixToRgba(matrix, scale = 6) {
  const quiet = 4;
  const n = (matrix.size + quiet * 2) * scale;
  const data = new Uint8ClampedArray(n * n * 4).fill(255); // 白底
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (!matrix.modules[r][c]) continue;
      for (let dy = 0; dy < scale; dy++) {
        const y = (r + quiet) * scale + dy;
        for (let dx = 0; dx < scale; dx++) {
          const x = (c + quiet) * scale + dx;
          const i = (y * n + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0; // 黑模块
        }
      }
    }
  }
  return { data, width: n, height: n };
}

// ---- 样式化形状 → RGBA（非黑前景色 #1a2b3c）----

const FG = [0x1a, 0x2b, 0x3c];

function inRoundRect(px, py, { x, y, w, h, r }) {
  if (px < x || px > x + w || py < y || py > y + h) return false;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const cx = Math.max(x + rr, Math.min(px, x + w - rr));
  const cy = Math.max(y + rr, Math.min(py, y + h - rr));
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= rr * rr + 1e-9;
}

function covered(shapes, px, py) {
  for (const s of shapes) {
    if (s.t === 'rect' && inRoundRect(px, py, s)) return true;
    if (s.t === 'circle') {
      const dx = px - s.cx;
      const dy = py - s.cy;
      if (dx * dx + dy * dy <= s.r * s.r + 1e-9) return true;
    }
    if (s.t === 'ring') {
      const d2 = (px - s.cx) ** 2 + (py - s.cy) ** 2;
      if (d2 <= s.ro * s.ro + 1e-9 && d2 >= s.ri * s.ri - 1e-9) return true;
    }
    if (s.t === 'rring') {
      const outer = { x: s.cx - s.wo / 2, y: s.cy - s.ho / 2, w: s.wo, h: s.ho, r: s.ro };
      const inner = { x: s.cx - s.wi / 2, y: s.cy - s.hi / 2, w: s.wi, h: s.hi, r: s.ri };
      if (inRoundRect(px, py, outer) && !inRoundRect(px, py, inner)) return true;
    }
  }
  return false;
}

function shapesToRgba(shapes, total, scale = 6) {
  const n = total * scale;
  const data = new Uint8ClampedArray(n * n * 4).fill(255); // 白底
  for (let py = 0; py < n; py++) {
    for (let px = 0; px < n; px++) {
      if (!covered(shapes, (px + 0.5) / scale, (py + 0.5) / scale)) continue;
      const i = (py * n + px) * 4;
      data[i] = FG[0];
      data[i + 1] = FG[1];
      data[i + 2] = FG[2];
    }
  }
  return { data, width: n, height: n };
}

describe('二维码生成 → 解码往返', () => {
  it('中英文与 URL（中文 UTF-8 编码正确，扫码不再乱码）', () => {
    for (const text of ['你好，世界 hello', 'https://pdftools.isam.top/', 'A1 #测试 2026']) {
      const img = matrixToRgba(qrMatrix(text, 'M'));
      const code = jsQR(img.data, img.width, img.height);
      expect(code).not.toBeNull();
      expect(code.data).toBe(text);
    }
  });

  it('不同纠错级别均可往返', () => {
    for (const ec of ['L', 'M', 'Q', 'H']) {
      const img = matrixToRgba(qrMatrix('qr-roundtrip-42', ec));
      expect(jsQR(img.data, img.width, img.height)?.data).toBe('qr-roundtrip-42');
    }
  });
});

describe('qrShapes 样式化几何', () => {
  const TEXT = 'qr-styled-42';
  const matrix = qrMatrix(TEXT, 'M');

  it('形状全部落在静区内边界（quiet=4，total=size+8）', () => {
    const { quiet, total, shapes } = qrShapes(matrix, { moduleStyle: 'dot', eyeStyle: 'circle' });
    expect(quiet).toBe(4);
    expect(total).toBe(matrix.size + 8);
    for (const s of shapes) {
      const bb = s.t === 'rect'
        ? { x0: s.x, y0: s.y, x1: s.x + s.w, y1: s.y + s.h }
        : s.t === 'circle'
          ? { x0: s.cx - s.r, y0: s.cy - s.r, x1: s.cx + s.r, y1: s.cy + s.r }
          : s.t === 'ring'
            ? { x0: s.cx - s.ro, y0: s.cy - s.ro, x1: s.cx + s.ro, y1: s.cy + s.ro }
            : { x0: s.cx - s.wo / 2, y0: s.cy - s.ho / 2, x1: s.cx + s.wo / 2, y1: s.cy + s.ho / 2 };
      expect(bb.x0).toBeGreaterThanOrEqual(quiet);
      expect(bb.y0).toBeGreaterThanOrEqual(quiet);
      expect(bb.x1).toBeLessThanOrEqual(total - quiet);
      expect(bb.y1).toBeLessThanOrEqual(total - quiet);
    }
  });

  it('码眼形状数量正确；square 时不产生特殊形状', () => {
    for (const [eyeStyle, rings, circles] of [['circle', 3, 3], ['rounded', 0, 0]]) {
      const { shapes } = qrShapes(matrix, { moduleStyle: 'square', eyeStyle });
      expect(shapes.filter((s) => s.t === 'ring')).toHaveLength(rings);
      expect(shapes.filter((s) => s.t === 'circle')).toHaveLength(circles);
      expect(shapes.filter((s) => s.t === 'rring')).toHaveLength(eyeStyle === 'rounded' ? 3 : 0);
    }
    const sq = qrShapes(matrix, { moduleStyle: 'square', eyeStyle: 'square' });
    expect(sq.shapes.every((s) => s.t === 'rect' && (!s.r || s.r === 0))).toBe(true);
  });

  it('非 square 码眼样式下，数据模块不侵入码眼 7×7 区域', () => {
    const regions = [[0, 0], [0, matrix.size - 7], [matrix.size - 7, 0]];
    const inAnyFinder = (r, c) => regions.some(([r0, c0]) => r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7);
    for (const moduleStyle of ['dot', 'rounded']) {
      const { shapes } = qrShapes(matrix, { moduleStyle, eyeStyle: 'circle' });
      // 每模块一个形状（circle 或 1×1 rect），其模块格必须不在码眼内
      for (const s of shapes) {
        const isDataModule = (s.t === 'circle' && s.r === 0.5) || (s.t === 'rect' && s.w === 1 && s.h === 1);
        if (!isDataModule) continue; // 码眼形状（ring/rring/3×3/r=1.5）本就在码眼区域内
        if (s.t === 'circle') {
          expect(inAnyFinder(Math.round(s.cy - 0.5) - 4, Math.round(s.cx - 0.5) - 4)).toBe(false);
        } else {
          expect(inAnyFinder(s.y - 4, s.x - 4)).toBe(false);
        }
      }
    }
  });

  it('点阵几何：圆点盖住模块中心、不盖角落；圆角盖中心、切角', () => {
    // 找一个码眼外的暗模块做采样
    let target = null;
    for (let r = 8; r < matrix.size && !target; r++) {
      for (let c = 8; c < matrix.size; c++) {
        if (matrix.modules[r][c]) { target = { r, c }; break; }
      }
    }
    expect(target).toBeTruthy();
    const { r, c } = target;
    const dot = qrShapes(matrix, { moduleStyle: 'dot', eyeStyle: 'square' });
    const rounded = qrShapes(matrix, { moduleStyle: 'rounded', eyeStyle: 'square' });
    const square = qrShapes(matrix, { moduleStyle: 'square', eyeStyle: 'square' });
    const center = [c + 4.5, r + 4.5]; // 模块中心（含静区偏移）
    const corner = [c + 4.08, r + 4.08]; // 模块角部内侧
    expect(covered(dot.shapes, ...center)).toBe(true);
    expect(covered(dot.shapes, ...corner)).toBe(false); // 圆点半径 0.5，角落留白
    expect(covered(rounded.shapes, ...center)).toBe(true);
    expect(covered(rounded.shapes, ...corner)).toBe(false); // 圆角 r=0.3，角被切
    expect(covered(square.shapes, ...corner)).toBe(true); // 方块完整覆盖
  });

  it('样式选项下矩阵不变且全部可解码（圆点/圆角点阵 × 方/圆角/圆码眼 + 非黑前景色）', () => {
    const snapshot = JSON.stringify(matrix.modules);
    for (const moduleStyle of ['dot', 'rounded']) {
      for (const eyeStyle of ['square', 'rounded', 'circle']) {
        const { shapes, total } = qrShapes(matrix, { moduleStyle, eyeStyle });
        expect(JSON.stringify(matrix.modules)).toBe(snapshot); // 几何推导不得改矩阵
        const img = shapesToRgba(shapes, total);
        const code = jsQR(img.data, img.width, img.height);
        expect(code, `${moduleStyle}/${eyeStyle} 应可解码`).not.toBeNull();
        expect(code.data).toBe(TEXT);
      }
    }
  });

  it('码眼区域明暗与原矩阵一致（square 眼 = 逐模块重绘）', () => {
    const { quiet, shapes } = qrShapes(matrix, { moduleStyle: 'square', eyeStyle: 'square' });
    for (const g of [[0, 0], [0, matrix.size - 7], [matrix.size - 7, 0]]) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          expect(covered(shapes, c + g[1] + quiet + 0.5, r + g[0] + quiet + 0.5)).toBe(matrix.modules[g[0] + r][g[1] + c]);
        }
      }
    }
  });
});
