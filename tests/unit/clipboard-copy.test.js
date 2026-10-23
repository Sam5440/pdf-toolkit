// 产物复制到剪贴板：写入尝试序列（纯函数）+ Web Share 分享（navigator 注入可测）+ 暂存区详情视图纯助手
import { describe, it, expect } from 'vitest';
import {
  planClipboardWrites, artifactToShareFile, canShareArtifact, shareArtifact,
} from '../../src/core/clipboard-file.js';
import { trayTypeLabel, compareTrayItems } from '../../src/core/tray.js';

describe('planClipboardWrites（Chromium 只接受 image/png 写入的策略表）', () => {
  it('image/png 单次原生写', () => {
    expect(planClipboardWrites('image/png')).toEqual(['native']);
  });

  it('其他图片：原生尝试失败后转 PNG 重试', () => {
    expect(planClipboardWrites('image/jpeg')).toEqual(['native', 'png']);
    expect(planClipboardWrites('image/webp')).toEqual(['native', 'png']);
  });

  it('PDF/ZIP/DOCX 等非图片仅原生尝试（被拒则由调用方降级提示）', () => {
    expect(planClipboardWrites('application/pdf')).toEqual(['native']);
    expect(planClipboardWrites('application/zip')).toEqual(['native']);
    expect(planClipboardWrites('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toEqual(['native']);
  });

  it('缺失/未知 MIME 按原生尝试处理', () => {
    expect(planClipboardWrites('')).toEqual(['native']);
    expect(planClipboardWrites('application/octet-stream')).toEqual(['native']);
  });
});

describe('artifactToShareFile / canShareArtifact / shareArtifact（Web Share API）', () => {
  const PDF = new Uint8Array([37, 80, 68, 70]); // %PDF

  it('artifactToShareFile：name/mime 进 File，裸 bytes 包装为 blob', () => {
    const f = artifactToShareFile({ name: 'a.pdf', mime: 'application/pdf', bytes: PDF });
    expect(f).toBeInstanceOf(File);
    expect(f.name).toBe('a.pdf');
    expect(f.type).toBe('application/pdf');
    expect(f.size).toBe(4);
  });

  it('artifactToShareFile：blob 优先；bytes 为 Blob 时 mime 取其 type；缺名兜底 file', () => {
    const blob = new Blob([PDF], { type: 'application/pdf' });
    expect(artifactToShareFile({ bytes: blob, name: 'b.pdf' }).type).toBe('application/pdf');
    expect(artifactToShareFile({ blob, name: 'b.pdf' }).type).toBe('application/octet-stream');
    expect(artifactToShareFile({ bytes: PDF, mime: 'application/pdf' }).name).toBe('file');
  });

  it('canShareArtifact：canShare({files}) 探测，缺失/异常一律视为不支持', () => {
    const art = { name: 'a.pdf', mime: 'application/pdf', bytes: PDF };
    expect(canShareArtifact(art, { canShare: () => true })).toBe(true);
    expect(canShareArtifact(art, { canShare: () => false })).toBe(false);
    expect(canShareArtifact(art, {})).toBe(false);
    expect(canShareArtifact(art, { canShare: () => { throw new Error('x'); } })).toBe(false);
  });

  it('shareArtifact：成功转交 files+title；用户取消面板（AbortError）不算失败', async () => {
    let got = null;
    const nav = { canShare: () => true, share: async (d) => { got = d; } };
    await expect(shareArtifact({ name: 'b.pdf', mime: 'application/pdf', bytes: PDF }, nav)).resolves.toBe('shared');
    expect(got.files).toHaveLength(1);
    expect(got.files[0].name).toBe('b.pdf');
    expect(got.files[0].type).toBe('application/pdf');
    expect(got.title).toBe('b.pdf');
    const cancelNav = { canShare: () => true, share: async () => { throw new DOMException('abort', 'AbortError'); } };
    await expect(shareArtifact({ name: 'b.pdf', mime: 'application/pdf', bytes: PDF }, cancelNav)).resolves.toBe('cancelled');
  });

  it('shareArtifact：环境不支持抛面向用户的错误', async () => {
    await expect(shareArtifact({ name: 'b.pdf', bytes: PDF }, {})).rejects.toThrow('不支持文件分享');
  });
});

describe('tray 详情视图纯助手', () => {
  const mk = (name, size, addedAt) => ({ name, size, addedAt });

  it('trayTypeLabel：PDF/图片扩展名/其他扩展名/兜底', () => {
    expect(trayTypeLabel('a.pdf', '')).toBe('PDF');
    expect(trayTypeLabel('b.jpg', 'image/jpeg')).toBe('JPG');
    expect(trayTypeLabel('c.png', '')).toBe('PNG');
    expect(trayTypeLabel('d.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('DOCX');
    expect(trayTypeLabel('无扩展名', '')).toBe('文件');
    expect(trayTypeLabel('e.zip', 'application/zip')).toBe('ZIP');
  });

  it('compareTrayItems：size 数值序、name 中文 locale、并列时按加入时间稳定', () => {
    const a = mk('b.pdf', 100, 10);
    const b = mk('a.pdf', 300, 20);
    expect(compareTrayItems(a, b, 'size', -1)).toBe(200); // dir=-1 降序：大在前（b 先）
    expect(compareTrayItems(a, b, 'size', 1)).toBe(-200); // dir=1 升序：小在前（a 先）
    expect(compareTrayItems(b, a, 'name', 1)).toBeLessThan(0); // 升序：'a.pdf' < 'b.pdf'
    expect(compareTrayItems(a, b, 'added', -1)).toBeGreaterThan(0); // 新的在前
    const c = mk('x.pdf', 100, 30);
    expect(compareTrayItems(a, c, 'size', 1)).toBeLessThan(0); // size 并列 → added 稳定
  });
});
