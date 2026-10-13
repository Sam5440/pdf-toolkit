// 上传链接二维码缩略图公共助手：纯函数部分（纠错级别选择 / 下载文件名）
// 缩略图与放大视图的 DOM/Canvas 逻辑归 e2e（tests/e2e/upload-qr.spec.js），node 无 DOM 不可直接调用。
// 本文件同时验证 tools/more/common.js 全链路在 node 环境可安全 import（顶层禁触 document/window）。
import { describe, it, expect } from 'vitest';
import { qrEcLevelFor, qrDownloadName, qrThumbCache } from '../../src/tools/more/common.js';

describe('链接二维码：纠错级别选择（qrEcLevelFor）', () => {
  it('常规链接用 M 级', () => {
    expect(qrEcLevelFor('https://onlyfiles.com/e2emock01/alpha.png')).toBe('M');
    expect(qrEcLevelFor('https://rentry.co/abc123')).toBe('M');
    expect(qrEcLevelFor('')).toBe('M');
  });

  it('超长链接（带签名参数的直链）降到 L 级提升容量', () => {
    const long = `https://x.test/${'a'.repeat(1800)}`;
    expect(long.length).toBeGreaterThan(1800);
    expect(qrEcLevelFor(long)).toBe('L');
  });
});

describe('链接二维码：下载文件名（qrDownloadName）', () => {
  it('host + 路径末段，保留可读原名（URL 编码路径段先解码）', () => {
    expect(qrDownloadName('https://onlyfiles.com/e2emock01/alpha.png')).toBe('onlyfiles.com-alpha.png');
    expect(qrDownloadName('https://rentry.co/abc123')).toBe('rentry.co-abc123.png');
    expect(qrDownloadName('https://raw.githubusercontent.com/o/r/main/pdftoolkit/图.png')).toBe('raw.githubusercontent.com-图.png');
    expect(qrDownloadName('https://x.test/a/b%20c.png')).toBe('x.test-b-c.png'); // 空格属非法字符转连字符
  });

  it('无路径段 / 非法 URL 回退并安全化', () => {
    expect(qrDownloadName('https://x.test/')).toBe('x.test.png');
    expect(qrDownloadName('not a url')).toBe('not-a-url.png');
    expect(qrDownloadName('')).toBe('qrcode.png');
  });

  it('剔除文件系统非法字符；末段已带 .png 不重复追加', () => {
    expect(qrDownloadName('https://x.test/a*b')).toBe('x.test-a-b.png');
    expect(qrDownloadName('https://x.test/alpha.png')).toBe('x.test-alpha.png');
    expect(qrDownloadName('https://x.test/。')).toBe('x.test-。.png'); // 中文句号非非法字符，保留
  });
});

describe('链接二维码：缓存键约定', () => {
  it('qrThumbCache 为模块级 Map（键 = 链接原文），未填充时为空', () => {
    expect(qrThumbCache).toBeInstanceOf(Map);
    expect(qrThumbCache.size).toBe(0); // node 环境无 DOM，qrThumb 从未被调用
  });
});
