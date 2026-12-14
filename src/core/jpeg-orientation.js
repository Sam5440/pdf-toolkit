const transformations = [
  null,
  [1, 0, 0, 1],
  [-1, 0, 0, 1],
  [-1, 0, 0, -1],
  [1, 0, 0, -1],
  [0, -1, -1, 0],
  [0, -1, 1, 0],
  [0, 1, 1, 0],
  [0, 1, -1, 0],
];

export function jpegTransform(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let position = 2;
  while (position + 4 <= bytes.byteLength && bytes[position] === 0xff) {
    const marker = bytes[position + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = view.getUint16(position + 2);
    const end = position + length + 2;
    if (length < 2 || end > bytes.byteLength) break;
    const header = position + 10;
    if (marker === 0xe1 && header + 8 <= end && view.getUint32(position + 4) === 0x45786966) {
      const littleEndian = view.getUint16(header) === 0x4949;
      if (view.getUint16(header + 2, littleEndian) !== 42) return null;
      const directory = header + view.getUint32(header + 4, littleEndian);
      if (directory + 2 > end) return null;
      const count = view.getUint16(directory, littleEndian);
      for (let index = 0; index < count; index++) {
        const entry = directory + 2 + index * 12;
        if (entry + 12 > end) break;
        if (view.getUint16(entry, littleEndian) !== 274) continue;
        const orientation = view.getUint16(entry + 8, littleEndian);
        if (orientation < 2 || orientation > 8) return null;
        return { matrix: transformations[orientation], swap: orientation >= 5 };
      }
    }
    position = end;
  }
  return null;
}
