import { describe, it, expect, beforeEach, vi } from 'vitest';

// lastPath 是模块级去重状态，每例重载模块隔离
async function freshAnalytics() {
  vi.resetModules();
  return await import('../../src/core/analytics.js');
}

describe('core/analytics trackPageview（百度统计路由上报）', () => {
  beforeEach(() => {
    delete globalThis._hmt;
  });

  it('hash 路由转虚拟路径入队（#/tool/x → /tool/x）', async () => {
    const { trackPageview } = await freshAnalytics();
    globalThis._hmt = [];
    trackPageview('#/tool/md2pdf');
    trackPageview('#/more');
    trackPageview('#/history');
    expect(globalThis._hmt).toEqual([
      ['_trackPageview', '/tool/md2pdf'],
      ['_trackPageview', '/more'],
      ['_trackPageview', '/history'],
    ]);
  });

  it('空 hash 记为首页 /，与 #/ 视为同路径只报一次', async () => {
    const { trackPageview } = await freshAnalytics();
    globalThis._hmt = [];
    trackPageview('');
    trackPageview('#/');
    expect(globalThis._hmt).toEqual([['_trackPageview', '/']]);
  });

  it('连续相同路径去重，路由切换后恢复上报', async () => {
    const { trackPageview } = await freshAnalytics();
    globalThis._hmt = [];
    trackPageview('#/tool/md2pdf');
    trackPageview('#/tool/md2pdf'); // 同一路由重复触发 navigate 不重复计
    trackPageview('#/tool/compress');
    expect(globalThis._hmt).toEqual([
      ['_trackPageview', '/tool/md2pdf'],
      ['_trackPageview', '/tool/compress'],
    ]);
  });

  it('无 _hmt 队列（未注入/被拦截）时静默跳过不崩', async () => {
    const { trackPageview } = await freshAnalytics();
    expect(() => trackPageview('#/more')).not.toThrow();
    expect(globalThis._hmt).toBeUndefined();
  });

  it('默认参数读 location.hash（浏览器真实调用形态）', async () => {
    const { trackPageview } = await freshAnalytics();
    globalThis._hmt = [];
    const prev = globalThis.location;
    globalThis.location = { hash: '#/tool/watermark' };
    try {
      trackPageview();
    } finally {
      if (prev === undefined) delete globalThis.location;
      else globalThis.location = prev;
    }
    expect(globalThis._hmt).toEqual([['_trackPageview', '/tool/watermark']]);
  });
});
