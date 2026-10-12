// 字体嵌入限制解除（sfnt 字节手术）：OS/2.fsType → 0 + name 表可选改名，
// 与 问题文件/remove_font_embed_restrict.py（fontTools 参考实现）同构。
// 纯字节逻辑、无 DOM：vitest node 可直接单测；字节量级 MB、O(n) 手术，主线程调用即可。
// zip 支持 Windows GBK 文件名修复（zip 规范默认 cp437，中文 Windows 实际写 GBK 字节）。
import { inflateSync, unzlibSync, zlibSync } from 'fflate';

// 改名版后缀默认值（与 Python 脚本 SUFFIX_ZH / SUFFIX_EN 一致，UI 可自定义）
export const DEFAULT_RENAME = { zhSuffix: '无嵌入限制版本', enSuffix: 'FreeEmbed' };
// 输出文件名后缀默认值（Python 输出 <原名>_无嵌入限制 / <原名>_无嵌入限制_改名版）
export const DEFAULT_FILE_SUFFIX = { plain: '_无嵌入限制', renamed: '_无嵌入限制_改名版' };

const SIG_SFNT = [0x00010000, 0x74727565, 0x4f54544f]; // TTF / true / OTTO
const SIG_TTC = 0x74746366;
const SIG_WOFF = 0x774f4646;
const SIG_WOFF2 = 0x774f4632;

/** 探测字体容器类型：'ttf' | 'otf' | 'woff' | 'woff2' | 'ttc' | 'unknown' */
export function sniffFont(u8) {
  if (!u8 || u8.length < 4) return 'unknown';
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const sig = dv.getUint32(0);
  if (sig === SIG_TTC) return 'ttc';
  if (sig === SIG_WOFF) return 'woff';
  if (sig === SIG_WOFF2) return 'woff2';
  if (sig === 0x4f54544f) return 'otf';
  if (SIG_SFNT.includes(sig)) return 'ttf';
  return 'unknown';
}

/** sniffer 探出的类型 → 扩展名（输出沿用输入扩展，未知类型用 ttf 兜底） */
export function fontExt(kind) {
  return kind === 'otf' ? '.otf' : kind === 'woff' ? '.woff' : '.ttf';
}

// ---------------------------------------------------------------------------
// sfnt / WOFF 解析：统一为 Map<tag, Uint8Array>
// ---------------------------------------------------------------------------

function beTag(u8, off) {
  return String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
}

function parseSfnt(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const flavor = dv.getUint32(0);
  const numTables = dv.getUint16(4);
  const tables = new Map();
  for (let i = 0; i < numTables; i++) {
    const o = 12 + i * 16;
    if (o + 16 > u8.length) throw new Error('字体表目录损坏（sfnt 表目录越界）');
    const tag = beTag(u8, o);
    const offset = dv.getUint32(o + 8);
    const length = dv.getUint32(o + 12);
    if (offset + length > u8.length) throw new Error(`字体表 ${tag} 越界，文件可能损坏`);
    tables.set(tag, u8.slice(offset, offset + length));
  }
  return { flavor, tables };
}

function parseWoff(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const flavor = dv.getUint32(4);
  const numTables = dv.getUint16(12);
  const tables = new Map();
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    const tag = beTag(u8, o);
    const offset = dv.getUint32(o + 4);
    const compLength = dv.getUint32(o + 8);
    const origLength = dv.getUint32(o + 12);
    if (offset + compLength > u8.length) throw new Error(`字体表 ${tag} 越界，WOFF 文件可能损坏`);
    const raw = u8.subarray(offset, offset + compLength);
    tables.set(tag, compLength === origLength ? raw.slice() : unzlibSync(raw));
  }
  return { flavor, tables };
}

function readTables(u8) {
  const kind = sniffFont(u8);
  if (kind === 'ttc') throw new Error('暂不支持 TrueType Collection（.ttc），请先拆分为单个字体文件');
  if (kind === 'woff2') throw new Error('暂不支持 WOFF2，请先转换为 TTF/OTF/WOFF');
  if (kind === 'unknown') throw new Error('无法识别的字体文件（支持 TTF / OTF / WOFF）');
  return kind === 'woff' ? parseWoff(u8) : parseSfnt(u8);
}

// ---------------------------------------------------------------------------
// name 表解析 / 改名 / 重建
// ---------------------------------------------------------------------------

function decodeUtf16be(b) {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  return s;
}

function encodeUtf16be(s) {
  const b = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    b[i * 2] = c >> 8;
    b[i * 2 + 1] = c & 0xff;
  }
  return b;
}

/** 按记录的平台/编码把字符串编码回去；Mac Latin-1 装不下时退 UTF-8（渲染端可读，绝不抛错） */
function encodeNameString(s, platformID, encodingID) {
  if (platformID === 3 && encodingID === 10) {
    const b = new Uint8Array(s.length * 4);
    for (let i = 0; i < s.length; i++) {
      const c = s.codePointAt(i);
      b[i * 4] = c >>> 24; b[i * 4 + 1] = (c >> 16) & 0xff; b[i * 4 + 2] = (c >> 8) & 0xff; b[i * 4 + 3] = c & 0xff;
      if (c > 0xffff) i++;
    }
    return b;
  }
  if (platformID === 1) {
    let latin1 = true;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) { latin1 = false; break; }
    if (latin1) {
      const b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      return b;
    }
    return new TextEncoder().encode(s);
  }
  return encodeUtf16be(s); // p0 全系与 p3（除 UCS-4）均为 UTF-16BE
}

function decodeNameString(bytes, platformID) {
  if (platformID === 1) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
  return decodeUtf16be(bytes);
}

function parseNameTable(data) {
  if (data.length < 6) throw new Error('name 表损坏（长度不足）');
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const format = dv.getUint16(0);
  const count = dv.getUint16(2);
  const stringOffset = dv.getUint16(4);
  let headerLen = 6;
  let langTagBlock = null;
  if (format === 1) {
    const langTagCount = dv.getUint16(6);
    headerLen = 8 + langTagCount * 12;
    langTagBlock = data.slice(6, headerLen);
  }
  const recs = [];
  for (let i = 0; i < count; i++) {
    const o = headerLen + i * 12;
    if (o + 12 > data.length) break;
    recs.push({
      p: dv.getUint16(o),
      e: dv.getUint16(o + 2),
      lang: dv.getUint16(o + 4),
      id: dv.getUint16(o + 6),
      len: dv.getUint16(o + 8),
      off: dv.getUint16(o + 10),
    });
  }
  for (const r of recs) {
    const so = stringOffset + r.off;
    r.bytes = data.slice(so, Math.min(data.length, so + r.len));
    delete r.len; delete r.off;
  }
  return { format, langTagBlock, recs };
}

function buildNameTable({ format, langTagBlock, recs }) {
  const headerLen = format === 1 ? 6 + langTagBlock.length : 6;
  const dirLen = headerLen + recs.length * 12;
  const strings = [];
  let soff = 0;
  for (const r of recs) {
    strings.push(r.bytes);
    r.strOff = soff;
    soff += r.bytes.length;
  }
  const out = new Uint8Array(dirLen + soff);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, format);
  dv.setUint16(2, recs.length);
  dv.setUint16(4, dirLen);
  if (format === 1) out.set(langTagBlock, 6);
  recs.forEach((r, i) => {
    const o = headerLen + i * 12;
    dv.setUint16(o, r.p);
    dv.setUint16(o + 2, r.e);
    dv.setUint16(o + 4, r.lang);
    dv.setUint16(o + 6, r.id);
    dv.setUint16(o + 8, r.bytes.length);
    dv.setUint16(o + 10, r.strOff);
    out.set(r.bytes, dirLen + r.strOff);
    delete r.strOff;
  });
  return out;
}

/**
 * name 表改名：家族/完整/首选家族（1/4/16）按记录语言加后缀，唯一 ID（3）原文本内替换，
 * PostScript 名（6）取英文新名去空格。其余记录（版权、商标等）保持原字节。
 * 与 Python rename_records 行为一致。
 */
function renameNameTable(data, { zhSuffix, enSuffix }) {
  const nt = parseNameTable(data);
  const dec = (r) => decodeNameString(r.bytes, r.p);
  const zhFam = (() => {
    for (const r of nt.recs) if (r.id === 1 && r.p === 3 && r.lang === 0x804) return dec(r) || null;
    return null;
  })();
  const findFam = (pred) => {
    for (const r of nt.recs) if (r.id === 1 && pred(r)) { const s = dec(r).trim(); if (s) return s; }
    return null;
  };
  const enFam = findFam((r) => r.p === 3 && r.lang === 0x409)
    || findFam((r) => r.p === 3 && r.lang !== 0x804)
    || findFam((r) => r.p !== 3)
    || findFam(() => true)
    || 'Font';

  const zhDash = zhSuffix ? `-${zhSuffix}` : '';
  const enDash = enSuffix ? `-${enSuffix}` : '';
  const zhNew = `${zhFam || enFam}${zhDash}`;
  const enNew = `${enFam}${enDash}`;
  const psNew = enNew.replace(/ /g, '-'); // PostScript 名不能含空格

  for (const r of nt.recs) {
    const isZh = r.p === 3 && r.lang === 0x804;
    if (r.id === 1 || r.id === 4 || r.id === 16) {
      r.bytes = encodeNameString(isZh ? zhNew : enNew, r.p, r.e);
    } else if (r.id === 3) {
      let text = dec(r);
      let next = text;
      if (zhFam) next = next.split(zhFam).join(zhNew);
      next = next.split(enFam).join(enNew);
      if (next === text) next = text + enDash; // 替换不到就在尾部补后缀
      r.bytes = encodeNameString(next, r.p, r.e);
    } else if (r.id === 6) {
      r.bytes = encodeNameString(psNew, r.p, r.e);
    }
  }
  const table = buildNameTable(nt);
  return { table, zhFam, enFam, psNew };
}

// ---------------------------------------------------------------------------
// 校验和与重打包
// ---------------------------------------------------------------------------

/** sfnt 表校验和：按大端 uint32 累加（尾部不足 4 字节补 0），模 2^32 */
export function calcChecksum(u8) {
  let sum = 0;
  const n = u8.length;
  for (let i = 0; i < n; i += 4) {
    const v = ((u8[i] << 24) | (u8[i + 1] << 16) | (u8[i + 2] << 8) | (u8[i + 3] ?? 0)) >>> 0;
    sum = (sum + v) % 0x100000000;
  }
  return sum;
}

function writeTagBytes(out, off, tag) {
  for (let i = 0; i < 4; i++) out[off + i] = tag.charCodeAt(i);
}

/** 重打包 sfnt：表按标签排序、4 字节对齐，重算各表校验和与 head.checkSumAdjustment */
function buildSfnt(flavor, tables) {
  const tags = [...tables.keys()].sort();
  const n = tags.length;
  const head = tables.get('head');
  if (head && head.length >= 12) { head[8] = 0; head[9] = 0; head[10] = 0; head[11] = 0; }
  const entrySelector = Math.floor(Math.log2(n));
  const searchRange = 16 * 2 ** entrySelector;
  const rangeShift = n * 16 - searchRange;

  const dirSize = 12 + n * 16;
  const offsets = new Map();
  const checksums = new Map();
  let off = dirSize;
  for (const tag of tags) {
    const data = tables.get(tag);
    offsets.set(tag, off);
    checksums.set(tag, calcChecksum(data));
    off += data.length + ((4 - (data.length % 4)) % 4);
  }
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, flavor);
  dv.setUint16(4, n);
  dv.setUint16(6, searchRange);
  dv.setUint16(8, entrySelector);
  dv.setUint16(10, rangeShift);
  tags.forEach((tag, i) => {
    const o = 12 + i * 16;
    writeTagBytes(out, o, tag);
    dv.setUint32(o + 4, checksums.get(tag));
    dv.setUint32(o + 8, offsets.get(tag));
    dv.setUint32(o + 12, tables.get(tag).length);
    out.set(tables.get(tag), offsets.get(tag));
  });
  if (head && head.length >= 12) {
    // checkSumAdjustment = 0xB1B0AFBA - 整体校验和（约定：head 表自身校验和在清零态下计算）
    const adj = ((0xb1b0afba - calcChecksum(out)) % 0x100000000 + 0x100000000) % 0x100000000;
    dv.setUint32(offsets.get('head') + 8, adj >>> 0);
  }
  return { out, checksums };
}

/** 重打包 WOFF：逐表 zlib 重压缩（更大则回退存储），保留 flavor 与版本号 */
function buildWoff(flavor, tables, checksums) {
  const tags = [...tables.keys()].sort();
  const n = tags.length;
  const entries = [];
  let sfntSize = 12 + n * 16;
  for (const tag of tags) {
    const data = tables.get(tag);
    let comp = zlibSync(data, { level: 6 });
    if (comp.length >= data.length) comp = data; // 压不动就明文存储（compLength === origLength 合法）
    entries.push({ tag, comp });
    sfntSize += data.length + ((4 - (data.length % 4)) % 4);
  }
  const dirSize = 44 + n * 20;
  let off = dirSize;
  for (const en of entries) {
    en.offset = off;
    off += en.comp.length + ((4 - (en.comp.length % 4)) % 4);
  }
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, SIG_WOFF);
  dv.setUint32(4, flavor);
  dv.setUint32(8, off);
  dv.setUint16(12, n);
  dv.setUint16(14, 0);
  dv.setUint32(16, sfntSize);
  dv.setUint16(20, 1); // majorVersion
  dv.setUint16(22, 0); // minorVersion
  // metaOffset/metaLength/metaOrigLength/privOffset/privLength 保持 0
  entries.forEach((en, i) => {
    const o = dirSize + i * 20;
    writeTagBytes(out, o, en.tag);
    dv.setUint32(o + 4, en.offset);
    dv.setUint32(o + 8, en.comp.length);
    dv.setUint32(o + 12, tables.get(en.tag).length);
    dv.setUint32(o + 16, checksums.get(en.tag));
    out.set(en.comp, en.offset);
  });
  return out;
}

/**
 * 字体手术：OS/2.fsType → 0（默认），rename 传入 {zhSuffix, enSuffix} 时同步改 name 表。
 * @returns {{bytes: Uint8Array, info: {oldFsType: number, zhFam: ?string, enFam: string, psName: ?string}}}
 */
export function patchFont(u8, { fsType = 0, rename = null } = {}) {
  const { flavor, tables } = readTables(u8);

  const os2 = tables.get('OS/2');
  if (!os2 || os2.length < 10) throw new Error('该字体没有 OS/2 表，无法修改嵌入权限');
  const dvOs2 = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
  const oldFsType = dvOs2.getUint16(8);
  dvOs2.setUint16(8, fsType);

  let info = { oldFsType, zhFam: null, enFam: null, psName: null };
  if (rename) {
    const nameTable = tables.get('name');
    if (!nameTable) throw new Error('该字体没有 name 表，无法改名');
    const r = renameNameTable(nameTable, rename);
    tables.set('name', r.table);
    info = { oldFsType, zhFam: r.zhFam, enFam: r.enFam, psName: r.psNew };
  }

  const { out, checksums } = buildSfnt(flavor, tables);
  const bytes = sniffFont(u8) === 'woff' ? buildWoff(flavor, tables, checksums) : out;
  return { bytes, info };
}

// ---------------------------------------------------------------------------
// ZIP 读取（自实现中央目录解析）：文件名按规范解码 —— EFS 位置 1 用 UTF-8，
// 否则按中文 Windows 实际写法的 GBK 解（解出 U+FFFD 再退 Latin-1），数据用 fflate 解压。
// ---------------------------------------------------------------------------

function u16(u8, o) { return u8[o] | (u8[o + 1] << 8); }
function u32(u8, o) { return (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0; }

function decodeZipName(bytes, flags) {
  if (flags & 0x800) return new TextDecoder('utf-8').decode(bytes);
  const gbk = new TextDecoder('gbk').decode(bytes);
  if (!gbk.includes('\uFFFD')) return gbk;
  return new TextDecoder('latin1').decode(bytes); // 不是 GBK（如西文单字节名）按 Latin-1 还原
}

/** 解出 zip 内全部条目 [{name, data}]（ method 0/8；zip64 不支持会显式报错） */
export function readZipEntries(u8) {
  let eocd = -1;
  const lo = Math.max(0, u8.length - 22 - 65535);
  for (let i = u8.length - 22; i >= lo; i--) {
    if (u32(u8, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 ZIP 文件');
  const count = u16(u8, eocd + 10);
  if (count === 0xffff) throw new Error('ZIP 条目数超出支持范围（zip64）');
  let off = u32(u8, eocd + 16);
  if (!off || off >= u8.length) throw new Error('ZIP 中央目录损坏');
  const out = [];
  for (let i = 0; i < count; i++) {
    if (off + 46 > u8.length || u32(u8, off) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const flags = u16(u8, off + 8);
    const method = u16(u8, off + 10);
    const compSize = u32(u8, off + 20);
    const nameLen = u16(u8, off + 28);
    const extraLen = u16(u8, off + 30);
    const commentLen = u16(u8, off + 32);
    const localOff = u32(u8, off + 42);
    const name = decodeZipName(u8.slice(off + 46, off + 46 + nameLen), flags);
    off += 46 + nameLen + extraLen + commentLen;
    if (localOff + 30 > u8.length || u32(u8, localOff) !== 0x04034b50) throw new Error(`ZIP 条目 ${name} 局部头损坏`);
    const lnLen = u16(u8, localOff + 26);
    const leLen = u16(u8, localOff + 28);
    const dataStart = localOff + 30 + lnLen + leLen;
    if (dataStart + compSize > u8.length) throw new Error(`ZIP 条目 ${name} 数据越界`);
    const raw = u8.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = inflateSync(raw);
    else { out.push({ name, data: null, unsupported: true }); continue; }
    out.push({ name, data });
  }
  return out;
}

/** 取 zip 内的字体条目（.ttf/.otf/.woff，含 GBK 名修复），返回 [{name, stem, ext, data}] */
export function extractZipFonts(u8) {
  const fonts = [];
  for (const ent of readZipEntries(u8)) {
    const m = ent.name.match(/^(.*)(\.(ttf|otf|woff))$/i);
    if (!m) continue;
    fonts.push({
      name: ent.name,
      stem: m[1],
      ext: m[2].toLowerCase(),
      data: ent.data,
    });
  }
  return fonts;
}

/** 文件名拆 {stem, ext}（无扩展名时 ext 为空串），与 Python Path.stem/suffix 对齐 */
export function splitStem(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: '' };
}
