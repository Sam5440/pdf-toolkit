// 产物下载与 ZIP 打包
import { zipSync } from 'fflate';
import { sanitizeFilename, uniqueFilename } from './format.js';

const STORE_ONLY_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/tiff', 'image/svg+xml']);

/**
 * 触发浏览器下载（真实产物字节）
 * @param {{name:string, mime:string, bytes:Uint8Array|Blob}} artifact
 */
export function downloadArtifact(artifact) {
  const blob = artifact.bytes instanceof Blob
    ? artifact.bytes
    : new Blob([artifact.bytes], { type: artifact.mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(artifact.name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** 打包下载多个产物为 zip */
export async function downloadZip(artifacts, zipName = '输出文件.zip') {
  const used = new Map();
  const entries = await Promise.all(artifacts.map(async (artifact) => {
    const name = uniqueFilename(artifact.name, used);
    const source = artifact.bytes ?? artifact.blob ?? artifact.file;
    if (source == null) throw new Error(`无法打包「${name}」：缺少文件数据`);
    const data = source instanceof Blob ? await source.arrayBuffer() : source;
    const bytes = data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data;
    if (!(bytes instanceof Uint8Array)) throw new Error(`无法打包「${name}」：缺少文件数据`);
    return [name, bytes, STORE_ONLY_MIME.has(artifact.mime || source.type) ? 0 : 6];
  }));
  const zipped = zipSync(Object.fromEntries(entries.map(([name, bytes, level]) => [name, [bytes, { level }]])), { level: 6 });
  downloadArtifact({ name: zipName, mime: 'application/zip', bytes: zipped });
}
