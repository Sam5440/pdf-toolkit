// PWA 静态资产结构锁：manifest 合法、图标文件真实存在、SW 模板关键策略在位、
// 入口挂载点齐备。防止手滑改坏离线能力（运行时行为由 e2e pwa/pwa-offline 覆盖）。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const pub = (...p) => path.join(ROOT, 'public', ...p);

describe('PWA 静态资产', () => {
  const manifest = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf-8'));

  it('manifest 必填字段齐备且为独立安装', () => {
    expect(manifest.name).toBe('PDF 万能工具箱');
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('manifest 引用的图标文件真实存在且为 PNG（magic number）', () => {
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    expect(manifest.icons.map((i) => i.purpose).join(',')).toContain('maskable');
    for (const icon of manifest.icons) {
      const file = readFileSync(pub(icon.src));
      expect([file[0], file[1], file[2], file[3]]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(icon.sizes).toMatch(/^\d+x\d+$/);
    }
  });

  it('favicon 与图标生成脚本在位', () => {
    expect(existsSync(pub('favicon.svg'))).toBe(true);
    expect(existsSync(path.join(ROOT, 'scripts/gen-pwa-icons.mjs'))).toBe(true);
  });

  it('sw.js 模板关键策略在位（BUILD_ID 占位、导航兜底、engines 直通）', () => {
    const sw = readFileSync(path.join(ROOT, 'src/sw.js'), 'utf-8');
    expect(sw).toContain('__BUILD_ID__');
    expect(sw).toContain("addEventListener('install'");
    expect(sw).toContain("addEventListener('activate'");
    expect(sw).toContain("addEventListener('fetch'");
    expect(sw).toContain("req.mode === 'navigate'");
    expect(sw).toContain("p.startsWith('/engines/')"); // 直通，asset-cache.js 负责
    expect(sw).toContain("p.startsWith('/tessdata/')");
    expect(sw).toContain("p.startsWith('/pdfjs/')");
    expect(sw).toContain("p.startsWith('/assets/')");
  });

  it('index.html 挂载 manifest / 主题色 / apple-touch-icon / favicon', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf-8');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('manifest.webmanifest');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain('apple-touch-icon');
    expect(html).toContain('favicon.svg');
  });

  it('main.js 仅生产环境注册 Service Worker', () => {
    const main = readFileSync(path.join(ROOT, 'src/main.js'), 'utf-8');
    expect(main).toContain("serviceWorker.register('./sw.js')");
    expect(main).toContain('import.meta.env.PROD');
  });

  it('vite 构建链包含 pwaPlugin（预缓存清单 + BUILD_ID 注入）', () => {
    const cfg = readFileSync(path.join(ROOT, 'vite.config.js'), 'utf-8');
    expect(cfg).toContain('function pwaPlugin');
    expect(cfg).toContain('sw-precache.json');
    expect(cfg).toContain('__BUILD_ID__');
    expect(cfg).toContain('plugins: [changelogPlugin(), pwaPlugin()]');
  });
});
