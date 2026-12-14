import { describe, expect, it } from 'vitest';
import { crc32 } from 'node:zlib';
import { withImageDpi } from '../../src/core/image-dpi.js';

describe('withImageDpi', () => {
  it('添加 PNG pHYs 并在修改时只保留一个有效块', () => {
    const source = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const first = withImageDpi(source, 150);
    const result = Buffer.from(withImageDpi(first, 300));
    expect(result.length).toBe(source.length + 21);
    expect(result.readUInt32BE(33)).toBe(9);
    expect(result.toString('ascii', 37, 41)).toBe('pHYs');
    expect(result.readUInt32BE(41)).toBe(11811);
    expect(result.readUInt32BE(45)).toBe(11811);
    expect(result[49]).toBe(1);
    expect(result.readUInt32BE(50)).toBe(crc32(result.subarray(37, 50)));
    expect(result.subarray(54)).toEqual(source.subarray(33));
  });

  it('添加或更新 JPEG 的 JFIF 分辨率', () => {
    const source = Uint8Array.of(255, 216, 255, 217);
    const first = withImageDpi(source, 150);
    const result = Buffer.from(withImageDpi(first, 300));
    expect(result.length).toBe(source.length + 18);
    expect(result.toString('ascii', 6, 10)).toBe('JFIF');
    expect(result[13]).toBe(1);
    expect(result.readUInt16BE(14)).toBe(300);
    expect(result.readUInt16BE(16)).toBe(300);
  });

  it('忽略不支持的格式和无效 DPI', () => {
    const bytes = Uint8Array.of(1, 2, 3);
    expect(withImageDpi(bytes, 300)).toBe(bytes);
    expect(withImageDpi(bytes, 0)).toBe(bytes);
  });
});
