import { run } from './engine.js';

export async function rasterizeWatermark(bytes, onProgress) {
  const result = await run('wm.raster', { bytes }, { onProgress, tray: false, transfer: [bytes.buffer] });
  return result.bytes;
}
