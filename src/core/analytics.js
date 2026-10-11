// 百度统计路由上报。hm.js 脚本由 index.html 内联注入（仅线上域名 pdftools.isam.top，
// 本地/e2e 不加载、零外发）；本应用是 hash 路由 SPA，真实 URL 恒为 /，index.html 已
// push _setAutoPageview(false) 关闭自动 PV，由 navigate() 在每次路由切换时调用
// trackPageview 上报虚拟路径（#/x → /x），各工具页浏览量才能分开统计。

/** 上一条已上报路径（模块级；连续相同路径去重，SPA 内重复触发 navigate 不重复计数） */
let lastPath = null;

/** #/tool/x → /tool/x；空/未匹配 → /；不带 # 前缀的也归一化为以 / 开头 */
function normalizePath(hash) {
  let p = String(hash ?? '');
  if (p.startsWith('#')) p = p.slice(1);
  if (!p) return '/';
  return p.startsWith('/') ? p : `/${p}`;
}

/**
 * 上报一次虚拟页面浏览（push 进 _hmt 命令队列，hm.js 异步消费）。
 * _hmt 队列不存在（未注入 / 被广告拦截器清掉）时静默跳过，绝不抛错影响主流程。
 */
export function trackPageview(hash = globalThis.location?.hash || '') {
  const q = globalThis._hmt;
  if (!Array.isArray(q)) return;
  const path = normalizePath(hash);
  if (path === lastPath) return;
  lastPath = path;
  q.push(['_trackPageview', path]);
}
