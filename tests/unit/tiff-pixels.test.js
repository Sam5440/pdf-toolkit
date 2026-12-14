import { it, expect } from 'vitest';
import { decodeTiff, encodeTiff } from '../../src/core/tiff.js';

function testPage(photometric, components, pixels, extra = []) {
  const encoded = encodeTiff([{ data: new Uint8Array([0, 0]), gray: true, w: 2, h: 1 }]);
  const view = new DataView(encoded.buffer);
  const findTag = (tag) => {
    for (let offset = 10; offset < encoded.length; offset += 12) {
      if (view.getUint16(offset, true) === tag) return offset;
    }
    throw new Error('找不到 TIFF 标签');
  };
  view.setUint16(findTag(262) + 8, photometric, true);
  view.setUint16(findTag(277) + 8, components, true);
  view.setUint32(findTag(279) + 8, pixels.length, true);
  const start = view.getUint32(findTag(273) + 8, true);
  if (extra.length) {
    const tagOffset = findTag(284);
    view.setUint16(tagOffset, 320, true);
    view.setUint32(tagOffset + 4, extra.length, true);
    view.setUint32(tagOffset + 8, start + pixels.length, true);
  }
  const encodedPixels = new Uint8Array(start + pixels.length + extra.length * 2);
  encodedPixels.set(encoded.subarray(0, start));
  encodedPixels.set(pixels, start);
  const destination = new DataView(encodedPixels.buffer);
  extra.forEach((value, index) => destination.setUint16(start + pixels.length + index * 2, value, true));
  return encodedPixels;
}

it('TIFF WhiteIsZero 的灰度按原标签反向解码', async () => {
  const [page] = await decodeTiff(testPage(0, 1, [0, 245]));
  expect([...page.data]).toEqual([255, 255, 255, 255, 10, 10, 10, 255]);
});

it('TIFF 灰色和透明度采用独立的样本通道', async () => {
  const [page] = await decodeTiff(testPage(1, 2, [60, 128, 20, 255]));
  expect([...page.data]).toEqual([60, 60, 60, 128, 20, 20, 20, 255]);
});

it('TIFF 调色板图像不会成为完全透明的图片', async () => {
  const palette = new Uint16Array(768);
  palette[1] = 65535;
  palette[514] = 65535;
  const [page] = await decodeTiff(testPage(3, 1, [1, 2], palette));
  expect([...page.data]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
});
