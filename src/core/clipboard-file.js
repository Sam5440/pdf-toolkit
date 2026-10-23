// 产物一键复制到系统剪贴板 + Web Share API 系统分享面板分享。
// 浏览器能力差异（2026-10 Chromium 实测）：ClipboardItem 原生只接受 image/png（其余
// image/* 与 application/pdf 等一律 "not supported on write"，Safari 对 pdf 较宽松），
// 因此策略：image/png 原生直写；其他 image/* 先原生尝试、失败转 PNG 重试；
// 非图片类型仅原生尝试，被拒时抛出面向用户的错误（调用方 toast 引导改用下载；
// 原生应用可粘贴的 PDF 剪贴板写入在所有浏览器均不可行，属平台白名单限制）。
// 原生应用方向的「把文件交给别的应用」走 Web Share API Level 2（canShare({files}) 探测，
// 不支持时分享按钮整体隐藏）；分享相关函数 navigator 均可注入（vitest node 可测）。
// planClipboardWrites 为纯函数（vitest node 可测）；toPngBlob 在函数体内才触碰 DOM。
import { toast } from '../components/ui.js';
import { iconNode } from '../components/icons.js';

/** 依据 MIME 计算写入尝试序列：'native' = 真实类型直写，'png' = 转 PNG 重试（纯函数） */
export function planClipboardWrites(mime) {
  const m = String(mime || '').toLowerCase();
  if (!m || m === 'application/octet-stream') return ['native'];
  if (m === 'image/png') return ['native'];
  if (m.startsWith('image/')) return ['native', 'png'];
  return ['native'];
}

/** 位图 blob → PNG blob（解码失败抛错） */
async function toPngBlob(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth);
    canvas.height = Math.max(1, img.naturalHeight);
    canvas.getContext('2d').drawImage(img, 0, 0);
    return await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('canvas.toBlob 失败'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 把产物字节写入系统剪贴板，返回实际写入的 MIME。
 * @param {{name?:string, mime?:string, bytes?:Uint8Array|Blob, blob?:Blob}} art 产物
 * @throws {Error} 浏览器不支持或该类型被剪贴板拒绝（message 已面向用户）
 */
export async function copyArtifactToClipboard(art) {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持剪贴板写入，请使用下载');
  }
  const mime = String(art.mime || (art.bytes instanceof Blob ? art.bytes.type : '') || 'application/octet-stream');
  const makeBlob = () => {
    if (art.blob instanceof Blob) return art.blob;
    if (art.bytes instanceof Blob) return art.bytes;
    return new Blob([art.bytes], { type: mime });
  };
  let lastErr = null;
  for (const step of planClipboardWrites(mime)) {
    try {
      const blob = step === 'png' ? await toPngBlob(makeBlob()) : makeBlob();
      const type = step === 'png' ? 'image/png' : (blob.type || mime);
      await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
      return type;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`「${mime}」类型暂不支持复制到剪贴板，请使用下载按钮`);
}

/** 产物 blob 统一取法（blob > bytes 里的 Blob > 裸 bytes 包装） */
function artifactBlob(art, mime) {
  if (art.blob instanceof Blob) return art.blob;
  if (art.bytes instanceof Blob) return art.bytes;
  return new Blob([art.bytes], { type: mime });
}

/** 产物 → File（Web Share API 只接受 File 数组；与复制同源的 mime 取法） */
export function artifactToShareFile(art) {
  const mime = String(art.mime || (art.bytes instanceof Blob ? art.bytes.type : '') || 'application/octet-stream');
  return new File([artifactBlob(art, mime)], art.name || 'file', { type: mime });
}

/** 当前环境能否走系统分享面板分享该产物（canShare({files}) 探测；异常一律视为不支持） */
export function canShareArtifact(art, nav = (typeof navigator !== 'undefined' ? navigator : undefined)) {
  try {
    return !!nav?.canShare && !!nav.canShare({ files: [artifactToShareFile(art)] });
  } catch {
    return false;
  }
}

/**
 * 系统分享面板分享产物（macOS 可 AirDrop/邮件/微信、Windows/Android 各自的分享目标）。
 * @returns {'shared'|'cancelled'} 用户取消分享面板（AbortError/NotAllowedError）不算失败
 * @throws {Error} 环境不支持（message 已面向用户）或分享面板本身出错
 */
export async function shareArtifact(art, nav = (typeof navigator !== 'undefined' ? navigator : undefined)) {
  if (!canShareArtifact(art, nav)) throw new Error('当前浏览器不支持文件分享，请使用下载按钮');
  try {
    await nav.share({ files: [artifactToShareFile(art)], title: art.name || undefined });
    return 'shared';
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return 'cancelled';
    throw e;
  }
}

/**
 * 「分享」按钮（放在「复制」左侧）：环境不支持时整体隐藏（可访问名同步消失），
 * 支持时点击拉起系统分享面板；用户取消静默，不弹错误。
 * @param {object} [opts] cls 按钮类名 / label 文字（icon 与 label 二选一，icon 用于窄幅动作条）
 */
export function shareArtifactButton(art, { cls = 'btn-outline btn-sm', label = '分享', icon = '' } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`;
  if (icon) b.appendChild(iconNode(icon));
  else b.textContent = label;
  b.setAttribute('aria-label', label);
  b.title = '通过系统分享面板发送文件（AirDrop / 邮件 / 微信等）';
  if (!canShareArtifact(art)) {
    b.hidden = true;
    return b;
  }
  b.onclick = async () => {
    b.disabled = true;
    try {
      if ((await shareArtifact(art)) === 'shared') toast('已通过系统分享面板发送');
    } catch (e) {
      toast(e?.message || '分享失败', 'error');
    } finally {
      b.disabled = false;
    }
  };
  return b;
}

/**
 * 「复制」按钮（与「下载」并排的一键复制产物入口）：成功 toast 实际写入类型，
 * 失败 toast 引导改用下载。不需要网络，纯本地剪贴板 API。
 * @param {object} [opts] cls 按钮类名 / label 文字（icon 与 label 二选一，icon 用于窄幅动作条）
 */
export function copyArtifactButton(art, { cls = 'btn-outline btn-sm', label = '复制', icon = '' } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`;
  if (icon) b.appendChild(iconNode(icon));
  else b.textContent = label;
  b.setAttribute('aria-label', label);
  b.title = '复制文件到剪贴板（图片可直接粘贴，其他类型受浏览器限制）';
  b.onclick = async () => {
    b.disabled = true;
    try {
      const type = await copyArtifactToClipboard(art);
      toast(type === 'image/png' && !(String(art.mime || '').toLowerCase() === 'image/png')
        ? '已复制到剪贴板（已转为 PNG 图像）'
        : '已复制到剪贴板');
    } catch (e) {
      toast(e?.message || '复制失败', 'error');
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
