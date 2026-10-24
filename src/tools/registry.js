// 工具注册中心：引入全部工具模块触发自注册（唯一需要集中维护的清单文件）
import { TOOLS, GROUPS, getTool } from './core.js';
import './merge.js';
import './split.js';
import './organize.js';
import './edit.js';
import './watermark.js';
import './overlay.js';
import './compress.js';
import './security.js';
import './office.js';
import './ocr.js';
import './text.js';
import './images2pdf.js';
import './pdf2images.js';
import './extractimages.js';
import './compare.js';
// 「更多」分组（对齐 PDF24，默认不在主页显示）
import './more/rotate.js';
import './more/removepages.js';
import './more/extractpages.js';
import './more/nup.js';
import './more/halve.js';
import './more/crop.js';
import './more/resize.js';
import './more/bookmarks.js';
import './more/docinfo.js';
import './more/metaclean.js';
import './more/viewerpref.js';
import './more/createpdf.js';
import './more/txtpdf.js';
import './more/md2pdf.js';
import './more/webpage.js';
import './more/scan.js';
import './more/qrcode.js';
import './more/qrcode-scan.js';
import './more/hash-calc.js';
import './more/crypt.js';
import './more/imgocr.js';
import './more/filebed.js';
import './more/image-bed.js';
import './more/textbed.js';
import './more/clipboard-files.js';
import './more/passgen.js';
import './more/font-unembed.js';
import './more/invoice.js';
import './more/codeshot.js';
// 万能格式转换：吸收原 20 个「xx 转 xx」扩展工具（rtf/epub/odf/excel/svg/tiff/heic→pdf、
// pdf→word/ppt/ppt图/excel/html/md/rtf/epub/odf/tiff/svg、webp/heic→jpg/png）
import './more/convert.js';
import './more/sign.js';
import './more/redact.js';
import './more/formfill.js';
import './more/formcreate.js';
import './more/pagenumbers.js';
import './more/flatten.js';
import './more/rasterize.js';
import './more/repair.js';
import './more/viewer.js';
import './more/search.js';
// 图片编辑簇：拼接 / 裁剪 / 调整 / 加文字 / 叠加合并（纯本地 canvas）
import './more/img-stitch.js';
import './more/img-crop.js';
import './more/img-edit.js';
import './more/img-text.js';
import './more/img-merge.js';

export { TOOLS, GROUPS, getTool };
