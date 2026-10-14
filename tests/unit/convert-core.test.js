// 格式转换核心单测：源格式识别 + 转换矩阵一致性（node 环境，无 DOM）
import { describe, it, expect } from 'vitest';
import {
  SOURCES,
  CONVERT_PAIRS,
  TARGET_LABELS,
  detectSourceType,
  targetsFor,
  sourceLabel,
  sourceIsMulti,
} from '../../src/tools/more/convert-core.js';

describe('detectSourceType 后缀识别', () => {
  it('常见格式各归其源', () => {
    expect(detectSourceType('a.pdf')).toBe('pdf');
    expect(detectSourceType('报告.docx')).toBe('office');
    expect(detectSourceType('slides.PPTX')).toBe('office'); // 大小写不敏感
    expect(detectSourceType('old.doc')).toBe('office');
    expect(detectSourceType('表.xlsx')).toBe('excel');
    expect(detectSourceType('notes.txt')).toBe('text');
    expect(detectSourceType('data.csv')).toBe('text');
    expect(detectSourceType('日志.log')).toBe('text');
    expect(detectSourceType('doc.rtf')).toBe('rtf');
    expect(detectSourceType('book.epub')).toBe('epub');
    expect(detectSourceType('文.odt')).toBe('odf');
    expect(detectSourceType('表.ods')).toBe('odf');
    expect(detectSourceType('片.odp')).toBe('odf');
    expect(detectSourceType('图.odg')).toBe('odf');
    expect(detectSourceType('logo.svg')).toBe('svg');
    expect(detectSourceType('scan.tif')).toBe('tiff');
    expect(detectSourceType('scan.tiff')).toBe('tiff');
    expect(detectSourceType('IMG_0001.heic')).toBe('heic');
    expect(detectSourceType('IMG_0002.heif')).toBe('heic');
    expect(detectSourceType('photo.webp')).toBe('webp');
    expect(detectSourceType('pic.png')).toBe('image');
    expect(detectSourceType('pic.jpg')).toBe('image');
    expect(detectSourceType('pic.jpeg')).toBe('image');
    expect(detectSourceType('pic.bmp')).toBe('image');
    expect(detectSourceType('pic.gif')).toBe('image');
  });

  it('无后缀 / 未知后缀返回 null', () => {
    expect(detectSourceType('README')).toBe(null);
    expect(detectSourceType('a.xyz')).toBe(null);
    expect(detectSourceType('')).toBe(null);
    expect(detectSourceType(undefined)).toBe(null);
  });
});

describe('转换矩阵', () => {
  it('矩阵覆盖全部源；目标标签齐全', () => {
    for (const s of SOURCES) {
      expect(Array.isArray(CONVERT_PAIRS[s.id]), `源 ${s.id} 缺矩阵`).toBe(true);
      expect(CONVERT_PAIRS[s.id].length).toBeGreaterThan(0);
      for (const t of CONVERT_PAIRS[s.id]) {
        expect(TARGET_LABELS[t], `目标 ${t} 缺标签`).toBeTruthy();
      }
    }
    for (const id of Object.keys(CONVERT_PAIRS)) {
      expect(SOURCES.some((s) => s.id === id), `矩阵孤儿源 ${id}`).toBe(true);
    }
  });

  it('PDF 12 个目标与旧工具能力面一致', () => {
    expect(targetsFor('pdf').map((t) => t.id)).toEqual(
      ['images', 'docx', 'pptx', 'pptximg', 'xlsx', 'html', 'md', 'rtf', 'epub', 'odf', 'tiff', 'svg'],
    );
  });

  it('文档族只能转 PDF；图像族可转 jpg/png/pdf', () => {
    for (const id of ['office', 'excel', 'text', 'rtf', 'epub', 'odf', 'svg', 'tiff']) {
      expect(CONVERT_PAIRS[id]).toEqual(['pdf']);
    }
    for (const id of ['heic', 'webp', 'image']) {
      expect(CONVERT_PAIRS[id]).toEqual(['jpg', 'png', 'pdf']);
    }
  });

  it('targetsFor 返回 {id,label}；sourceLabel/sourceIsMulti 正确', () => {
    expect(targetsFor('office')).toEqual([{ id: 'pdf', label: 'PDF 文档' }]);
    expect(sourceLabel('pdf')).toBe('PDF 文档');
    expect(sourceLabel('nope')).toBe('nope');
    expect(sourceIsMulti('image')).toBe(true);
    expect(sourceIsMulti('svg')).toBe(true);
    expect(sourceIsMulti('pdf')).toBe(false);
    expect(sourceIsMulti('office')).toBe(false);
  });
});
