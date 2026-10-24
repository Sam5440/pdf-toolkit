// 收藏管理单元测试（node 环境：localStorage 缺失 → 内存兜底，持久化由 e2e 覆盖）
import { describe, it, expect, beforeEach } from 'vitest';
import {
  defaultFavoriteIds,
  getFavorites,
  isFavorite,
  isMoreGroup,
  toggleFavorite,
  resetFavorites,
} from '../../src/core/favorites.js';
import { TOOLS, GROUPS } from '../../src/tools/registry.js';

describe('favorites', () => {
  beforeEach(() => resetFavorites());

  it('默认收藏 = 核心工具 + defaultFav 标记工具（15 核心 + 17 个常用扩展工具）', () => {
    const def = defaultFavoriteIds();
    expect(def).toHaveLength(32);
    for (const id of def) expect(isFavorite(id)).toBe(true);
    expect(getFavorites().size).toBe(32);
    expect(isFavorite('crop')).toBe(true); // 裁剪 PDF 默认收藏
    expect(isFavorite('md2pdf')).toBe(true); // Markdown 转 PDF 默认收藏
    expect(isFavorite('convert')).toBe(true); // 万能格式转换默认收藏
    for (const id of ['qrcode-scan', 'hash-calc', 'crypt', 'imgocr', 'filebed', 'qrcode', 'clipboard-files', 'font-unembed', 'invoice']) {
      expect(isFavorite(id)).toBe(true); // 常用小功能批次 + 实用工具整组默认收藏
    }
    for (const id of ['img-stitch', 'img-crop', 'img-text']) {
      expect(isFavorite(id)).toBe(true); // 图片编辑簇高频三件默认收藏
    }
  });

  it('「更多」工具除 defaultFav 外默认全部不收藏', () => {
    const moreTools = TOOLS.filter((t) => isMoreGroup(t.group));
    expect(moreTools.length).toBe(45);
    for (const t of moreTools) {
      if (t.defaultFav) continue;
      expect(isFavorite(t.id)).toBe(false);
    }
    expect(moreTools.filter((t) => t.defaultFav).map((t) => t.id)).toEqual(
      ['crop', 'md2pdf', 'qrcode', 'qrcode-scan', 'hash-calc', 'crypt', 'imgocr', 'filebed', 'image-bed', 'textbed', 'clipboard-files', 'font-unembed', 'invoice', 'convert', 'img-stitch', 'img-crop', 'img-text'],
    );
  });

  it('切换收藏：加 → 删', () => {
    expect(isFavorite('metaclean')).toBe(false);
    toggleFavorite('metaclean');
    expect(isFavorite('metaclean')).toBe(true);
    toggleFavorite('metaclean');
    expect(isFavorite('metaclean')).toBe(false);
  });

  it('核心工具可取消收藏（首页不再显示的语义）', () => {
    toggleFavorite('compress');
    expect(isFavorite('compress')).toBe(false);
    expect(getFavorites().size).toBe(31);
  });

  it('defaultFav 工具也可取消收藏', () => {
    toggleFavorite('md2pdf');
    expect(isFavorite('md2pdf')).toBe(false);
    expect(getFavorites().size).toBe(31);
  });

  it('resetFavorites 恢复默认（含全部 defaultFav 工具）', () => {
    toggleFavorite('metaclean');
    toggleFavorite('compress');
    toggleFavorite('md2pdf');
    resetFavorites();
    expect(isFavorite('compress')).toBe(true);
    expect(isFavorite('crop')).toBe(true);
    expect(isFavorite('md2pdf')).toBe(true);
    expect(isFavorite('convert')).toBe(true);
    for (const id of ['qrcode-scan', 'hash-calc', 'crypt', 'imgocr', 'filebed', 'qrcode', 'clipboard-files', 'font-unembed', 'invoice']) {
      expect(isFavorite(id)).toBe(true);
    }
    expect(isFavorite('metaclean')).toBe(false);
    expect(getFavorites().size).toBe(32);
  });

  it('isMoreGroup 只认 hiddenOnHome 分组', () => {
    expect(isMoreGroup('m-page')).toBe(true);
    expect(isMoreGroup('m-util')).toBe(true);
    expect(isMoreGroup('optimize')).toBe(false);
    expect(isMoreGroup('not-exist')).toBe(false);
  });

  it('hiddenOnHome 分组共 7 个；默认收藏的扩展工具均带 defaultFav 标记', () => {
    const more = GROUPS.filter((g) => g.hiddenOnHome);
    expect(more.map((g) => g.id).sort()).toEqual(
      ['m-edit', 'm-fix', 'm-page', 'm-secure', 'm-topdf', 'm-util', 'm-view'].sort(),
    );
    const def = new Set(defaultFavoriteIds());
    for (const g of more) {
      for (const t of TOOLS.filter((x) => x.group === g.id)) {
        if (def.has(t.id)) expect(t.defaultFav).toBe(true);
        else expect(t.defaultFav).toBeFalsy();
      }
    }
  });
});
