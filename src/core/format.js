// 展示格式化与安全渲染工具

export function fmtBytes(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(2)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function fmtMB(n) {
  return `${(n / 1024 ** 2).toFixed(2)} MB`;
}

export function fmtTime(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, '0')}s`;
}

/** HTML 转义 — 所有用户内容（文件名/水印文字/错误信息）注入 DOM 前必须经过 */
export function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function fitFilename(stem, suffix) {
  if (stem.length + suffix.length <= 80) return stem + suffix;
  let remaining = 240 - new TextEncoder().encode(suffix).length;
  let length = 0;
  for (const char of stem) {
    const code = char.codePointAt(0);
    remaining -= code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (remaining < 0 || length + char.length + suffix.length > 120) break;
    length += char.length;
  }
  return stem.slice(0, length) + suffix;
}

/** 下载文件名安全化：去控制字符/路径分隔/首尾点空格，限长 */
export function sanitizeFilename(name, fallback = '未命名') {
  const safe = [];
  for (const char of String(name ?? '')) {
    const code = char.codePointAt(0);
    safe.push(code >= 0xd800 && code <= 0xdfff ? '�' : char);
  }
  const clean = safe.join('').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
    .replace(/^\./, '_').replace(/[. ]+$/, '');
  if (!clean) return fallback;
  const extension = clean.match(/\.[a-z0-9]{1,12}$/i)?.[0] || '';
  const base = clean.slice(0, clean.length - extension.length);
  return fitFilename(base, extension);
}

export function uniqueFilename(name, used, discriminator = '') {
  const clean = sanitizeFilename(name);
  const extension = clean.match(/\.[a-z0-9]{1,12}$/i)?.[0] || '';
  const stem = clean.slice(0, clean.length - extension.length);
  let label = String(discriminator ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  label = label.replace(/^\.+|[. ]+$/g, '');
  let suffix = '';
  for (const char of label) {
    if (suffix.length + char.length > 40) break;
    suffix += char;
  }
  if (suffix.endsWith('-') || suffix.endsWith('_')) suffix = suffix.slice(0, -1);
  if (suffix) suffix = `-${suffix}`;
  const first = fitFilename(stem, suffix + extension);
  let candidate = first;
  const numberedStem = stem.match(/^(.*)\((\d+)\)$/);
  const collisionStem = numberedStem ? numberedStem[1] : stem;
  let number = 1;
  if (numberedStem) number = Number(numberedStem[2]);
  while (used.has(candidate.normalize().toLowerCase())) {
    number++;
    candidate = fitFilename(collisionStem, `${suffix}(${number})${extension}`);
  }
  used.set(candidate.normalize().toLowerCase(), true);
  return candidate;
}

export function baseName(name) {
  const s = sanitizeFilename(name);
  return s.replace(/\.[^.]+$/, '');
}

export function extOf(name) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(String(name ?? ''));
  return m ? m[1].toLowerCase() : '';
}

export function fmtTime2(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

export function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function nowTimeStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 暂存区加入时间小字：当年 MM-DD HH:mm，跨年只显 YYYY-MM-DD；无效时间返回空串 */
export function fmtTrayTime(ts) {
  const dt = new Date(ts);
  if (!ts || Number.isNaN(dt.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  if (dt.getFullYear() === new Date().getFullYear()) {
    return `${p(dt.getMonth() + 1)}-${p(dt.getDate())} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
  }
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}
