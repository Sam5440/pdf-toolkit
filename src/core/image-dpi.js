function insertBytes(source, offset, extra) {
  const result = new Uint8Array(source.length + extra.length);
  result.set(source.subarray(0, offset));
  result.set(extra, offset);
  result.set(source.subarray(offset), offset + extra.length);
  return result;
}

function pngResolution(bytes, view, dpi) {
  const chunk = new Uint8Array(21);
  const fields = new DataView(chunk.buffer);
  fields.setUint32(0, 9);
  chunk.set([112, 72, 89, 115], 4);
  const pixelsPerMeter = Math.round(dpi / 0.0254);
  fields.setUint32(8, pixelsPerMeter);
  fields.setUint32(12, pixelsPerMeter);
  chunk[16] = 1;
  let checksum = 0xffffffff;
  for (const value of chunk.subarray(4, 17)) {
    checksum ^= value;
    for (let bit = 0; bit < 8; bit++) {
      checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0);
    }
  }
  fields.setUint32(17, checksum ^ 0xffffffff);
  let offset = 33;
  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset);
    const tag = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (tag === 'IDAT') return insertBytes(bytes, offset, chunk);
    if (offset + size + 12 > bytes.length) break;
    if (tag === 'pHYs' && size === 9) {
      bytes.set(chunk, offset);
      return bytes;
    }
    offset += size + 12;
  }
  return bytes;
}

export function withImageDpi(bytes, dpi) {
  if (!Number.isFinite(dpi) || dpi <= 0 || dpi > 65535 || bytes.length < 4) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) === 0x89504e47) return pngResolution(bytes, view, dpi);
  if (view.getUint16(0) !== 0xffd8) return bytes;
  const hasJfif = bytes.length >= 20 && view.getUint16(2) === 0xffe0 && view.getUint32(6) === 0x4a464946;
  const output = hasJfif ? bytes : insertBytes(bytes, 2, [255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  const fields = new DataView(output.buffer, output.byteOffset, output.byteLength);
  output[13] = 1;
  fields.setUint16(14, Math.max(1, Math.round(dpi)));
  fields.setUint16(16, Math.max(1, Math.round(dpi)));
  return output;
}
