import { it, expect } from 'vitest';
import { jpegTransform } from '../../src/core/jpeg-orientation.js';

const photo = Buffer.from('ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000ffd9', 'hex');

it('JPEG 旋转与镜像同时影响图像朝向和页面尺寸', () => {
  const bytes = new Uint8Array(photo);
  expect(jpegTransform(bytes)).toEqual({ matrix: [0, -1, 1, 0], swap: true });
  bytes[31] = 2;
  expect(jpegTransform(bytes)).toEqual({ matrix: [-1, 0, 0, 1], swap: false });
  bytes[31] = 1;
  expect(jpegTransform(bytes)).toBeNull();
});

it('缺少有效 EXIF 时不旋转图片', () => {
  expect(jpegTransform(photo.subarray(0, 26))).toBeNull();
  expect(jpegTransform(new Uint8Array())).toBeNull();
});
