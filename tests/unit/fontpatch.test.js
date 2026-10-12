// fontpatch 单测：sfnt 手术（fsType→0 / name 改名 / 校验和）+ GBK zip 文件名修复。
// 参考实现对拍（fontTools 逐记录一致）在 pytest verify 与手动验收完成；这里锁结构与字节契约。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  sniffFont, patchFont, calcChecksum, extractZipFonts, readZipEntries, splitStem,
  DEFAULT_RENAME,
} from '../../src/core/fontpatch.js';

// ---------------------------------------------------------------------------
// 合成最小 sfnt：仅 head / OS/2 / name 三表（patcher 不校验字形表，足够锁行为）
// ---------------------------------------------------------------------------

const zhName = '演示字体';
const enName = 'DemoFont';

function buildNameTable() {
  // 记录：en/zh 家族、完整名、唯一 ID、PS 名 + 一条不受改名影响的「版权」记录（id 9）
  const recs = [
    { p: 1, e: 0, lang: 0, id: 1, text: enName },
    { p: 1, e: 0, lang: 0, id: 3, text: 'Demo:DemoFont Regular' },
    { p: 1, e: 0, lang: 0, id: 4, text: enName },
    { p: 1, e: 0, lang: 0, id: 6, text: 'DemoFont-Regular' },
    { p: 3, e: 1, lang: 0x409, id: 1, text: enName },
    { p: 3, e: 1, lang: 0x409, id: 3, text: 'Demo:DemoFont Regular' },
    { p: 3, e: 1, lang: 0x409, id: 4, text: enName },
    { p: 3, e: 1, lang: 0x409, id: 6, text: 'DemoFont-Regular' },
    { p: 3, e: 1, lang: 0x804, id: 1, text: zhName },
    { p: 3, e: 1, lang: 0x804, id: 3, text: `Demo:${zhName} Regular` },
    { p: 3, e: 1, lang: 0x804, id: 4, text: zhName },
    { p: 3, e: 1, lang: 0x804, id: 6, text: 'DemoFont-Regular' },
    { p: 3, e: 1, lang: 0x409, id: 9, text: 'Copyright Demo' },
  ];
  const enc = (text, p) => {
    if (p === 1) return new TextEncoder().encode(text);
    const b = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) { b[i * 2] = text.charCodeAt(i) >> 8; b[i * 2 + 1] = text.charCodeAt(i) & 0xff; }
    return b;
  };
  const strings = recs.map((r) => enc(r.text, r.p));
  const headerLen = 6;
  const dirLen = headerLen + recs.length * 12;
  let soff = 0;
  const offs = strings.map((b) => { const o = soff; soff += b.length; return o; });
  const out = new Uint8Array(dirLen + soff);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0); // format 0
  dv.setUint16(2, recs.length);
  dv.setUint16(4, dirLen);
  recs.forEach((r, i) => {
    const o = headerLen + i * 12;
    dv.setUint16(o, r.p); dv.setUint16(o + 2, r.e); dv.setUint16(o + 4, r.lang);
    dv.setUint16(o + 6, r.id); dv.setUint16(o + 8, strings[i].length); dv.setUint16(o + 10, offs[i]);
    out.set(strings[i], dirLen + offs[i]);
  });
  return out;
}

function buildFontBytes({ magic = 0x00010000, withOs2 = true } = {}) {
  const name = buildNameTable();
  const os2 = new Uint8Array(96);
  new DataView(os2.buffer).setUint16(8, 2); // fsType = 2（受限嵌入）
  const head = new Uint8Array(54);
  new DataView(head.buffer).setUint32(8, 0xdeadbeef); // 旧 checkSumAdjustment（应被重写）
  const tables = withOs2
    ? new Map([['name', name], ['OS/2', os2], ['head', head]])
    : new Map([['name', name], ['head', head]]);
  return packSfnt(tables, magic);
}

function packSfnt(tables, magic) {
  const tags = [...tables.keys()].sort();
  const n = tags.length;
  const entrySelector = Math.floor(Math.log2(n));
  const dirSize = 12 + n * 16;
  let off = dirSize;
  const layout = tags.map((tag) => {
    const data = tables.get(tag);
    const e = { tag, off, len: data.length, ck: calcChecksum(data) };
    off += data.length + ((4 - (data.length % 4)) % 4);
    return e;
  });
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, magic);
  dv.setUint16(4, n); dv.setUint16(6, 16 * 2 ** entrySelector); dv.setUint16(8, entrySelector);
  dv.setUint16(10, n * 16 - 16 * 2 ** entrySelector);
  layout.forEach((e, i) => {
    const o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = e.tag.charCodeAt(k);
    dv.setUint32(o + 4, e.ck); dv.setUint32(o + 8, e.off); dv.setUint32(o + 12, e.len);
    out.set(tables.get(e.tag), e.off);
  });
  return out;
}

/** 测试本地 name 表读取器（独立于被测实现解码输出记录） */
function readNameRecords(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const count = dv.getUint16(2);
  const stringOffset = dv.getUint16(4);
  const headerLen = dv.getUint16(0) === 1 ? 8 + dv.getUint16(6) * 12 : 6;
  const recs = [];
  for (let i = 0; i < count; i++) {
    const o = headerLen + i * 12;
    const p = dv.getUint16(o), e = dv.getUint16(o + 2), lang = dv.getUint16(o + 4);
    const id = dv.getUint16(o + 6), len = dv.getUint16(o + 8), off = dv.getUint16(o + 10);
    const b = u8.subarray(stringOffset + off, stringOffset + off + len);
    let text = '';
    if (p === 1) for (let k = 0; k < b.length; k++) text += String.fromCharCode(b[k]);
    else for (let k = 0; k + 1 < b.length; k += 2) text += String.fromCharCode((b[k] << 8) | b[k + 1]);
    recs.push({ p, e, lang, id, text });
  }
  return recs;
}

function readTable(u8, tag) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint16(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    if (String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]) === tag) {
      return u8.slice(dv.getUint32(o + 8), dv.getUint32(o + 8) + dv.getUint32(o + 12));
    }
  }
  return null;
}

function readDir(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint16(4);
  const dir = new Map();
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    dir.set(String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]),
      { ck: dv.getUint32(o + 4), off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) });
  }
  return dir;
}

// ---------------------------------------------------------------------------

describe('sniffFont', () => {
  it('识别 TTF/OTF/WOFF/WOFF2/TTC/未知', () => {
    expect(sniffFont(buildFontBytes())).toBe('ttf');
    expect(sniffFont(buildFontBytes({ magic: 0x4f54544f }))).toBe('otf');
    const w = new Uint8Array(4); new DataView(w.buffer).setUint32(0, 0x774f4646);
    expect(sniffFont(w)).toBe('woff');
    const w2 = new Uint8Array(4); new DataView(w2.buffer).setUint32(0, 0x774f4632);
    expect(sniffFont(w2)).toBe('woff2');
    const tc = new Uint8Array(4); new DataView(tc.buffer).setUint32(0, 0x74746366);
    expect(sniffFont(tc)).toBe('ttc');
    expect(sniffFont(new Uint8Array([1, 2, 3]))).toBe('unknown');
  });
});

describe('patchFont：仅解锁', () => {
  it('fsType 2 → 0，name 表字节不变，整体校验和回到 0xB1B0AFBA', () => {
    const src = buildFontBytes();
    const { bytes, info } = patchFont(src, { rename: null });
    expect(info.oldFsType).toBe(2);
    const os2 = readTable(bytes, 'OS/2');
    expect(new DataView(os2.buffer).getUint16(8)).toBe(0);
    // 除 OS/2（4 字节改写）与 head.checkSumAdjustment 外逐字节不变
    const nameBefore = readTable(src, 'name');
    expect(Buffer.from(readTable(bytes, 'name')).equals(Buffer.from(nameBefore))).toBe(true);
    // 整体校验和自洽（规范值 0xB1B0AFBA）
    expect(calcChecksum(bytes)).toBe(0xb1b0afba);
    // head 表自身校验和按「清零态」存目录，目录各表校验和与数据一致
    const dir = readDir(bytes);
    for (const [tag, e] of dir) {
      if (tag === 'head') continue;
      expect(calcChecksum(bytes.subarray(e.off, e.off + e.len))).toBe(e.ck);
    }
    expect(new DataView(readTable(bytes, 'head').buffer).getUint32(8)).not.toBe(0xdeadbeef);
  });

  it('fsType 已是 0 时幂等通过；自定义 fsType 可写回', () => {
    const { bytes: zeroed } = patchFont(buildFontBytes(), { rename: null });
    const again = patchFont(zeroed, { rename: null });
    expect(again.info.oldFsType).toBe(0);
    const custom = patchFont(buildFontBytes(), { fsType: 4, rename: null });
    expect(new DataView(readTable(custom.bytes, 'OS/2').buffer).getUint16(8)).toBe(4);
  });
});

describe('patchFont：改名版', () => {
  const RENAME = { zhSuffix: DEFAULT_RENAME.zhSuffix, enSuffix: DEFAULT_RENAME.enSuffix };

  it('中英记录分别加默认后缀；唯一 ID 替换；PS 名同步；无关记录不动', () => {
    const { bytes, info } = patchFont(buildFontBytes(), { rename: RENAME });
    expect(info).toMatchObject({ oldFsType: 2, zhFam: zhName, enFam: enName, psName: 'DemoFont-FreeEmbed' });
    const recs = readNameRecords(readTable(bytes, 'name'));
    const get = (p, lang, id) => recs.find((r) => r.p === p && r.lang === lang && r.id === id);
    expect(get(3, 0x804, 1).text).toBe(`${zhName}-${DEFAULT_RENAME.zhSuffix}`);
    expect(get(3, 0x409, 1).text).toBe(`${enName}-${DEFAULT_RENAME.enSuffix}`);
    expect(get(1, 0, 1).text).toBe(`${enName}-${DEFAULT_RENAME.enSuffix}`); // Mac 记录用英文名
    expect(get(3, 0x804, 4).text).toBe(`${zhName}-${DEFAULT_RENAME.zhSuffix}`);
    expect(get(3, 0x804, 3).text).toBe(`Demo:${zhName}-${DEFAULT_RENAME.zhSuffix} Regular`);
    expect(get(3, 0x409, 3).text).toBe(`Demo:${enName}-${DEFAULT_RENAME.enSuffix} Regular`);
    expect(get(3, 0x804, 6).text).toBe('DemoFont-FreeEmbed'); // PS 名全记录统一
    expect(get(3, 0x409, 9).text).toBe('Copyright Demo'); // 版权记录不动
    expect(calcChecksum(bytes)).toBe(0xb1b0afba);
  });

  it('无中文记录时英文名兜底；唯一 ID 替换不到时尾部补后缀', () => {
    // Noto 真实字体：fsType 0、仅英文记录
    const realPath = path.join(import.meta.dirname, '../../public/fonts/text/NotoSansSC-Regular-Text.ttf');
    if (!fs.existsSync(realPath)) return; // 字体缺失时跳过（不阻塞 CI）
    const src = new Uint8Array(fs.readFileSync(realPath));
    const { bytes, info } = patchFont(src, { rename: RENAME });
    expect(info.zhFam).toBe(null);
    const recs = readNameRecords(readTable(bytes, 'name'));
    const fam = recs.find((r) => r.id === 1 && r.p === 3);
    expect(fam.text.endsWith(`-${DEFAULT_RENAME.enSuffix}`)).toBe(true);
    expect(calcChecksum(bytes)).toBe(0xb1b0afba);
  });
});

describe('错误链路', () => {
  it('缺 OS/2 表 / TTC / WOFF2 / 未知格式给出明确错误', () => {
    const noOs2 = buildFontBytes({ withOs2: false });
    expect(() => patchFont(noOs2, { rename: null })).toThrow(/OS\/2/);
    const ttc = new Uint8Array(12); new DataView(ttc.buffer).setUint32(0, 0x74746366);
    expect(() => patchFont(ttc, {})).toThrow(/ttc|Collection/i);
    const w2 = new Uint8Array(12); new DataView(w2.buffer).setUint32(0, 0x774f4632);
    expect(() => patchFont(w2, {})).toThrow(/WOFF2/);
    expect(() => patchFont(new Uint8Array([1, 2, 3, 4, 5]), {})).toThrow(/无法识别/);
    expect(() => patchFont(new Uint8Array(0), {})).toThrow(/无法识别/);
  });
});

describe('zip 读取（GBK 文件名修复）', () => {
  /** 手工打包 stored zip：entries [{nameBytes, flags, data}] */
  function buildZip(entries) {
    const locals = [];
    let cdSize = 0;
    const parts = [];
    const central = [];
    for (const en of entries) {
      const localOff = parts.reduce((s, p) => s + p.length, 0);
      const lh = new Uint8Array(30 + en.nameBytes.length);
      const ldv = new DataView(lh.buffer);
      // zip 字段一律小端（与真实 zip 一致，Python 可直接读）
      ldv.setUint32(0, 0x04034b50, true); ldv.setUint16(4, 20, true); ldv.setUint16(6, en.flags || 0, true);
      ldv.setUint16(8, 0, true); ldv.setUint32(14, 0, true);
      ldv.setUint32(18, en.data.length, true); ldv.setUint32(22, en.data.length, true);
      ldv.setUint16(26, en.nameBytes.length, true); ldv.setUint16(28, 0, true);
      lh.set(en.nameBytes, 30);
      parts.push(lh, en.data);
      const cd = new Uint8Array(46 + en.nameBytes.length);
      const cdv = new DataView(cd.buffer);
      cdv.setUint32(0, 0x02014b50, true); cdv.setUint16(4, 20, true); cdv.setUint16(6, 20, true);
      cdv.setUint16(8, en.flags || 0, true); cdv.setUint16(10, 0, true); // method 0 = stored
      cdv.setUint32(20, en.data.length, true); cdv.setUint32(24, en.data.length, true);
      cdv.setUint16(28, en.nameBytes.length, true); cdv.setUint32(42, localOff, true);
      cd.set(en.nameBytes, 46);
      central.push(cd);
      cdSize += cd.length;
    }
    const before = parts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true); edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true); edv.setUint32(12, cdSize, true); edv.setUint32(16, before, true);
    const total = before + cdSize + 22;
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of [...parts, ...central, eocd]) { out.set(p, o); o += p.length; }
    void locals;
    return out;
  }

  const gbkName = '方正小标宋简体.ttf';
  const gbkBytes = new Uint8Array([0xb7, 0xbd, 0xd5, 0xfd, 0xd0, 0xa1, 0xb1, 0xea, 0xcb, 0xce, 0xbc, 0xf2, 0xcc, 0xe5, 0x2e, 0x74, 0x74, 0x66]); // 「方正小标宋简体.ttf」GBK 编码
  const fontData = buildFontBytes();

  it('GBK 名修复 + 非字体条目过滤 + 数据完整', () => {
    const readme = new TextEncoder().encode('hello');
    const zip = buildZip([
      { nameBytes: gbkBytes, data: fontData },
      { nameBytes: new TextEncoder().encode('readme.txt'), data: readme },
    ]);
    const ents = readZipEntries(zip);
    expect(ents).toHaveLength(2);
    expect(ents[0].name).toBe(gbkName);
    expect(Buffer.from(ents[0].data).equals(Buffer.from(fontData))).toBe(true);
    const fonts = extractZipFonts(zip);
    expect(fonts).toHaveLength(1);
    expect(fonts[0]).toMatchObject({ name: gbkName, stem: '方正小标宋简体', ext: '.ttf' });
    // 解出的字体可直接手术
    const { info } = patchFont(fonts[0].data, { rename: { zhSuffix: '无嵌入限制版本', enSuffix: 'FreeEmbed' } });
    expect(info.oldFsType).toBe(2);
  });

  it('UTF-8（EFS 旗标）名按 UTF-8 解码；splitStem 与 Python Path 一致', () => {
    const nameU8 = new TextEncoder().encode('演示字体-Demo.ttf');
    const zip = buildZip([{ nameBytes: nameU8, flags: 0x800, data: fontData }]);
    expect(extractZipFonts(zip)[0].name).toBe('演示字体-Demo.ttf');
    expect(splitStem('a.b.ttf')).toEqual({ stem: 'a.b', ext: '.ttf' });
    expect(splitStem('noext')).toEqual({ stem: 'noext', ext: '' });
  });
});
