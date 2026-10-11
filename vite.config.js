import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChangelog } from './scripts/gen-changelog.mjs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'));
const BUILD_COMMIT = (() => {
  try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'dev'; }
})();
const BUILD_DATE = new Date().toISOString().slice(0, 10);

/** 构建收尾：把 git log（含提交时间）写入 dist/changelog.json，设置面板「关于」消费 */
function changelogPlugin() {
  return {
    name: 'pdf-toolkit-changelog',
    apply: 'build',
    closeBundle() {
      try {
        const data = buildChangelog({
          version: pkg.version,
          commit: BUILD_COMMIT,
          buildDate: BUILD_DATE,
        });
        const dest = resolve(dirname(fileURLToPath(import.meta.url)), 'dist/changelog.json');
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, JSON.stringify(data));
      } catch { /* 无 git 环境跳过（运行时按缺失降级） */ }
    },
  };
}

/** PWA 构建收尾：生成 SW 预缓存清单 + 注入 sw.js 的 BUILD_ID（public/sw.js 是占位模板）。
 *  预缓存范围 = 壳 + assets 非 wasm 产物 + 根部小文件；engines/fonts/tessdata/pdfjs
 *  等大资产不进预缓存（体积考量），由 SW 运行时缓存或 asset-cache.js 按需持久化。 */
function pwaPlugin() {
  return {
    name: 'pdf-toolkit-pwa',
    apply: 'build',
    closeBundle() {
      try {
        const root = dirname(fileURLToPath(import.meta.url));
        const dist = resolve(root, 'dist');
        const urls = ['/'];
        for (const f of readdirSync(resolve(dist, 'assets'))) {
          const ext = extname(f).toLowerCase();
          if (ext === '.wasm' || ext === '.map') continue; // mupdf 等大 wasm 按需运行时缓存
          urls.push(`assets/${f}`);
        }
        for (const rel of [
          'favicon.svg', 'manifest.webmanifest', 'changelog.json',
          'icons/pwa-192.png', 'icons/pwa-512.png', 'icons/pwa-maskable-512.png', 'icons/pwa-180.png',
        ]) {
          if (existsSync(resolve(dist, rel))) urls.push(rel);
        }
        writeFileSync(resolve(dist, 'sw-precache.json'), JSON.stringify(urls));
        // BUILD_ID（commit-日期）注入：每次部署 sw.js 字节必变 → 浏览器自动更新 SW。
        // 模板放 src/（不放 public/）：public 拷贝发生在 closeBundle 之后，会覆盖注入结果
        const swTemplate = readFileSync(resolve(root, 'src/sw.js'), 'utf-8');
        if (!swTemplate.includes('__BUILD_ID__')) throw new Error('src/sw.js 缺少 __BUILD_ID__ 占位');
        writeFileSync(resolve(dist, 'sw.js'), swTemplate.replaceAll('__BUILD_ID__', `${BUILD_COMMIT}-${BUILD_DATE}`));
      } catch (err) {
        console.warn('[pwa] 预缓存清单/BUILD_ID 注入失败（离线能力降级）:', err.message);
      }
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_COMMIT__: JSON.stringify(BUILD_COMMIT),
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
  },
  plugins: [changelogPlugin(), pwaPlugin()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 8192,
    assetsInlineLimit: 0,
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
});
