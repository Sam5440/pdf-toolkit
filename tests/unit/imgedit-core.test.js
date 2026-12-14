// 图片编辑簇共享纯逻辑单测：布局/守卫/比例约束/旋转变换/锚点/缩放/滤镜/命名
import { describe, it, expect } from 'vitest';
import {
  MAX_SIDE, canvasGuard, containSize, computeStitchLayout,
  clampBox, applyRatioToBox, computeRotateSize, anchorOffset,
  scaleTarget, filterCss, extOfName, mimeForExt, buildOutName,
} from '../../src/tools/more/imgedit-core.js';

describe('canvasGuard', () => {
  it('合法尺寸返回 null', () => {
    expect(canvasGuard(100, 200)).toBeNull();
    expect(canvasGuard(MAX_SIDE, 1)).toBeNull();
  });
  it('非法尺寸返回错误文案', () => {
    expect(canvasGuard(0, 10)).toContain('无效');
    expect(canvasGuard(-5, 10)).toContain('无效');
    expect(canvasGuard(NaN, 10)).toContain('无效');
    expect(canvasGuard(MAX_SIDE + 1, 10)).toContain('单边最大');
    expect(canvasGuard(30000, 20000)).toContain('超限'); // 面积或单边先命中
  });
});

describe('containSize', () => {
  it('缩小极窄图片时保留至少一像素', () => {
    expect(containSize(1, 2400, 100, 120)).toEqual({ w: 1, h: 120 });
  });
  it('等比放进目标框且不放大', () => {
    expect(containSize(200, 100, 100, 100)).toEqual({ w: 100, h: 50 });
    expect(containSize(50, 50, 100, 100)).toEqual({ w: 50, h: 50 });
    expect(containSize(100, 200, 100, 50)).toEqual({ w: 25, h: 50 });
  });
});

describe('computeStitchLayout', () => {
  const RED = { w: 240, h: 160 }; // 与 e2e 夹具 red.png 一致
  const BLUE = { w: 320, h: 200 }; // 与 e2e 夹具 blue.png 一致

  it('横向 uniform：以第一张高为基准，画布=各图宽和+间距+边距', () => {
    const L = computeStitchLayout([RED, BLUE], { dir: 'h', gap: 8, margin: 4, uniform: true });
    // blue 等高缩到 160：宽 = 320*160/200 = 256
    expect(L).toEqual({
      w: 4 + 240 + 8 + 256 + 4,
      h: 4 + 160 + 4,
      slots: [
        { x: 4, y: 4, w: 240, h: 160 },
        { x: 4 + 240 + 8, y: 4, w: 256, h: 160 },
      ],
    });
  });

  it('纵向 uniform：以第一张宽为基准', () => {
    const L = computeStitchLayout([RED, BLUE], { dir: 'v', gap: 0, margin: 0, uniform: true });
    // blue 等宽 240：高 = 200*240/320 = 150
    expect(L.w).toBe(240);
    expect(L.h).toBe(160 + 150);
    expect(L.slots[1]).toEqual({ x: 0, y: 160, w: 240, h: 150 });
  });

  it('非 uniform 时保持原尺寸，align 控制对齐（end 贴下缘）', () => {
    const L = computeStitchLayout([RED, BLUE], { dir: 'h', gap: 0, margin: 0, uniform: false, align: 'end' });
    expect(L.w).toBe(240 + 320);
    expect(L.h).toBe(200);
    expect(L.slots[0]).toEqual({ x: 0, y: 40, w: 240, h: 160 }); // 矮图贴底
    expect(L.slots[1]).toEqual({ x: 240, y: 0, w: 320, h: 200 });
  });

  it('grid uniform：以第一张为单元格，其余 contain 居中', () => {
    const L = computeStitchLayout([RED, BLUE, RED, BLUE], { dir: 'grid', cols: 2, gap: 10, margin: 0, uniform: true });
    expect(L.w).toBe(240 * 2 + 10);
    expect(L.h).toBe(160 * 2 + 10);
    // blue contain 到 240×160：240×150，水平居中偏 0，垂直居中偏 5
    expect(L.slots[1]).toEqual({ x: 240 + 10, y: 5, w: 240, h: 150 });
  });

  it('grid 非末行不满时行数向上取整，格内居中', () => {
    const L = computeStitchLayout([RED, BLUE, RED], { dir: 'grid', cols: 2, gap: 0, margin: 0, uniform: true });
    expect(L.h).toBe(160 * 2);
    expect(L.slots[2]).toEqual({ x: 0, y: 160, w: 240, h: 160 });
  });

  it('空列表抛错；画布超限抛 canvasGuard 文案', () => {
    expect(() => computeStitchLayout([], {})).toThrow('请先选择图片');
    const big = Array.from({ length: 40 }, () => ({ w: 8192, h: 8192 }));
    expect(() => computeStitchLayout(big, { dir: 'h', gap: 0, margin: 0 })).toThrow(/超限/);
  });
});

describe('clampBox / applyRatioToBox', () => {
  it('clampBox 夹取进图像范围', () => {
    expect(clampBox({ x: -10, y: 20, w: 300, h: 50 }, 240, 160)).toEqual({ x: 0, y: 20, w: 240, h: 50 });
    expect(clampBox({ x: 100, y: 100, w: 200, h: 200 }, 240, 160)).toEqual({ x: 100, y: 100, w: 140, h: 60 });
  });

  it('1:1 比例从扁框收缩为方框且中心不变', () => {
    const b = applyRatioToBox({ x: 20, y: 60, w: 200, h: 40 }, [1, 1], 240, 160);
    expect(b).toEqual({ x: 100, y: 60, w: 40, h: 40 });
  });

  it('16:9 比例优先撑满宽', () => {
    const b = applyRatioToBox({ x: 0, y: 0, w: 160, h: 90 }, [16, 9], 240, 160);
    expect(b.w).toBe(160);
    expect(b.h).toBe(90);
  });

  it('比例框超出图像时收缩到图像内且 w/h ≥ 1', () => {
    const b = applyRatioToBox({ x: 0, y: 0, w: 200, h: 300 }, [1, 1], 240, 160);
    expect(b.w).toBe(b.h);
    expect(b.w).toBeLessThanOrEqual(238);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
  });

  it('null 比例（自由）仅 clamp', () => {
    expect(applyRatioToBox({ x: -5, y: 0, w: 100, h: 100 }, null, 240, 160))
      .toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });
});

describe('computeRotateSize', () => {
  it('0/180 保持；90/270 精确互换（无浮点误差）', () => {
    expect(computeRotateSize(240, 160, 0)).toEqual({ w: 240, h: 160 });
    expect(computeRotateSize(240, 160, 180)).toEqual({ w: 240, h: 160 });
    expect(computeRotateSize(240, 160, 90)).toEqual({ w: 160, h: 240 });
    expect(computeRotateSize(240, 160, -90)).toEqual({ w: 160, h: 240 });
    expect(computeRotateSize(240, 160, 270)).toEqual({ w: 160, h: 240 });
  });
  it('45° 外接尺寸向上取整', () => {
    const L = computeRotateSize(100, 50, 45);
    const expectW = Math.ceil((100 + 50) * Math.SQRT1_2);
    expect(L).toEqual({ w: expectW, h: expectW });
  });
});

describe('anchorOffset', () => {
  it('九宫格锚点映射到容器相对坐标', () => {
    expect(anchorOffset('tl', 200, 100, 40, 20)).toEqual({ x: 0, y: 0 });
    expect(anchorOffset('mc', 200, 100, 40, 20)).toEqual({ x: 80, y: 40 });
    expect(anchorOffset('br', 200, 100, 40, 20)).toEqual({ x: 160, y: 80 });
    expect(anchorOffset('bc', 200, 100, 40, 20)).toEqual({ x: 80, y: 80 });
  });
  it('内容大于容器时居中溢出（负坐标）', () => {
    expect(anchorOffset('mc', 100, 100, 200, 50)).toEqual({ x: -50, y: 25 });
  });
});

describe('scaleTarget', () => {
  it('超长图片缩放后保留一像素短边并限制长边', () => {
    expect(scaleTarget(1, 2000, 'percent', 800)).toEqual({ w: 4, h: 8192 });
  });
  it('none 原样；percent 百分比', () => {
    expect(scaleTarget(240, 160, 'none', 0)).toEqual({ w: 240, h: 160 });
    expect(scaleTarget(240, 160, 'percent', 50)).toEqual({ w: 120, h: 80 });
  });
  it('width/height：lockRatio 等比推另一边', () => {
    expect(scaleTarget(240, 160, 'width', 480)).toEqual({ w: 480, h: 320 });
    expect(scaleTarget(240, 160, 'height', 40)).toEqual({ w: 60, h: 40 });
    expect(scaleTarget(240, 160, 'width', 240)).toEqual({ w: 240, h: 160 });
  });
  it('不锁比例时另一边保持原值', () => {
    expect(scaleTarget(240, 160, 'width', 120, false)).toEqual({ w: 120, h: 160 });
  });
  it('超限等比回落到 MAX_SIDE 内', () => {
    const s = scaleTarget(4000, 3000, 'percent', 800);
    expect(s.w).toBeLessThanOrEqual(MAX_SIDE);
    expect(s.h).toBeLessThanOrEqual(MAX_SIDE);
    expect(Math.abs(s.w / s.h - 4000 / 3000)).toBeLessThan(0.01);
  });
});

describe('filterCss', () => {
  it('全中性返回 none', () => {
    expect(filterCss({})).toBe('none');
    expect(filterCss({ brightness: 100, contrast: 100, saturate: 100, grayscale: 0, sepia: 0, blur: 0 })).toBe('none');
  });
  it('组合滤镜串含各函数', () => {
    const css = filterCss({ brightness: 120, contrast: 80, saturate: 150, grayscale: 100, sepia: 50, blur: 2.5 });
    expect(css).toContain('brightness(1.200)');
    expect(css).toContain('contrast(0.800)');
    expect(css).toContain('saturate(1.500)');
    expect(css).toContain('grayscale(1.000)');
    expect(css).toContain('sepia(0.500)');
    expect(css).toContain('blur(2.50px)');
  });
  it('灰度/棕褐夹取 0-100', () => {
    expect(filterCss({ grayscale: 300 })).toBe('grayscale(1.000)');
    expect(filterCss({ sepia: -20 })).toBe('none');
  });
});

describe('extOfName / mimeForExt / buildOutName', () => {
  it('扩展名与 MIME 映射', () => {
    expect(extOfName('照片.JPG')).toBe('jpg');
    expect(extOfName('a.b.png')).toBe('png');
    expect(extOfName('无扩展名')).toBe('');
    expect(mimeForExt('jpg')).toBe('image/jpeg');
    expect(mimeForExt('png')).toBe('image/png');
    expect(mimeForExt('webp')).toBe('image/webp');
    expect(mimeForExt('')).toBe('image/png');
  });
  it('产物命名去扩展加后缀；非法字符安全化', () => {
    expect(buildOutName('photo.jpg', '-拼接', 'png')).toBe('photo-拼接.png');
    expect(buildOutName('a/b:c*.png', '-x', 'jpg')).toBe('a-b-c--x.jpg');
    expect(buildOutName('', '-拼接', 'png', '底图')).toBe('底图-拼接.png');
  });
});
