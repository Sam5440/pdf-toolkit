import { describe, expect, it } from 'vitest';
import { rasterImagePlacement } from '../../src/core/watermark-raster-page.js';

describe('水印图片型 PDF 的整页图片定位', () => {
  it.each([
    [0, -14, 32, 200, 300],
    [90, 186, 32, 300, 200],
    [180, 186, 332, 200, 300],
    [270, -14, 332, 300, 200],
  ])('旋转 %i° 时对齐偏移后的可视框并抵消页面旋转', (rotate, left, bottom, width, height) => {
    const placement = rasterImagePlacement({ view: [-14, 32, 186, 332], rotate });
    expect(placement).toMatchObject({ x: left, y: bottom, width, height, rotate: { angle: rotate } });
  });
});
