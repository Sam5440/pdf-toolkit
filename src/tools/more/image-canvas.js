import { mimeForExt } from './imgedit-core.js';

export function outputCanvas(width, height, format, background) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('图片太大，请尝试降低输出尺寸');
  if (background || format === 'jpg') {
    context.fillStyle = background || '#ffffff';
    context.fillRect(0, 0, width, height);
  }
  return { canvas, context };
}

export async function encodeCanvas(canvas, format, quality) {
  const mime = mimeForExt(format);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
  if (!blob) throw new Error('图片编码失败，请尝试降低输出尺寸');
  if (blob.type !== mime) throw new Error(`当前浏览器不支持导出 ${format.toUpperCase()}`);
  return { mime, bytes: new Uint8Array(await blob.arrayBuffer()) };
}
