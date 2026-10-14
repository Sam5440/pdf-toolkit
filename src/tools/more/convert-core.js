// 格式转换核心（纯逻辑，node 可单测）：源格式识别 + 源→目标转换矩阵。
// 合并原 20 个「xx 转 xx」扩展工具的能力面（矩阵项与旧工具一一对应）；
// 核心工具 Word/PPT 转 PDF(office)、图片合成 PDF(images2pdf)、PDF 转图片(pdf2images) 保持独立不入矩阵。

/** 支持的源格式：multi=true 的源支持多文件（合并/批量） */
export const SOURCES = [
  { id: 'pdf', label: 'PDF 文档', exts: ['pdf'], multi: false },
  { id: 'office', label: 'Word / PPT', exts: ['docx', 'pptx', 'doc', 'ppt'], multi: false },
  { id: 'excel', label: 'Excel 表格', exts: ['xlsx'], multi: false },
  { id: 'text', label: '文本（txt/csv）', exts: ['txt', 'log', 'csv'], multi: false },
  { id: 'rtf', label: 'RTF 文档', exts: ['rtf'], multi: false },
  { id: 'epub', label: 'EPUB 电子书', exts: ['epub'], multi: false },
  { id: 'odf', label: 'ODF 文档', exts: ['odt', 'ods', 'odp', 'odg'], multi: false },
  { id: 'svg', label: 'SVG 矢量图', exts: ['svg'], multi: true },
  { id: 'tiff', label: 'TIFF 图像', exts: ['tif', 'tiff'], multi: false },
  { id: 'heic', label: 'HEIC 照片', exts: ['heic', 'heif'], multi: true },
  { id: 'webp', label: 'WebP 图像', exts: ['webp'], multi: true },
  { id: 'image', label: '图片（PNG/JPG…）', exts: ['png', 'jpg', 'jpeg', 'bmp', 'gif'], multi: true },
];

const EXT_MAP = new Map();
for (const s of SOURCES) for (const e of s.exts) EXT_MAP.set(e, s.id);

/** 源→可用目标（与旧工具能力一一对应） */
export const CONVERT_PAIRS = {
  pdf: ['images', 'docx', 'pptx', 'pptximg', 'xlsx', 'html', 'md', 'rtf', 'epub', 'odf', 'tiff', 'svg'],
  office: ['pdf'],
  excel: ['pdf'],
  text: ['pdf'],
  rtf: ['pdf'],
  epub: ['pdf'],
  odf: ['pdf'],
  svg: ['pdf'],
  tiff: ['pdf'],
  heic: ['jpg', 'png', 'pdf'],
  webp: ['jpg', 'png', 'pdf'],
  image: ['jpg', 'png', 'pdf'],
};

export const TARGET_LABELS = {
  pdf: 'PDF 文档',
  images: '图片（PNG/JPEG）',
  docx: 'Word（DOCX）',
  pptx: 'PPT（PPTX）',
  pptximg: '图片型 PPT',
  xlsx: 'Excel（XLSX）',
  html: 'HTML 网页',
  md: 'Markdown',
  rtf: 'RTF 富文本',
  epub: 'EPUB 电子书',
  odf: 'ODF（ODT/ODS/ODP）',
  tiff: 'TIFF 图像',
  svg: 'SVG 矢量图',
  jpg: 'JPG 图片',
  png: 'PNG 图片',
};

/** 按文件名后缀识别源格式；无法识别返回 null */
export function detectSourceType(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || '').trim());
  return m ? EXT_MAP.get(m[1].toLowerCase()) || null : null;
}

/** 某源格式的可用目标列表 [{id,label}] */
export function targetsFor(sourceId) {
  return (CONVERT_PAIRS[sourceId] || []).map((id) => ({ id, label: TARGET_LABELS[id] }));
}

/** 源格式标签 */
export function sourceLabel(sourceId) {
  return SOURCES.find((s) => s.id === sourceId)?.label || sourceId;
}

/** 该源是否支持多文件 */
export function sourceIsMulti(sourceId) {
  return SOURCES.find((s) => s.id === sourceId)?.multi || false;
}
