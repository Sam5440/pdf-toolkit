// 格式转换（更多 · 实用工具 · 默认收藏）：把原 20 个「xx 转 xx」扩展工具合并为一个万能转换器。
// 左侧源格式由上传文件自动识别（可手动更改），右侧目标列表随源动态联动，参数区按「源>目标」组合切换。
// 能力面与旧工具一一对应（矩阵见 convert-core.js）；核心 office / images2pdf / pdf2images 保持独立。
import { registerTool } from '../core.js';
import { run, ensureDoc } from '../../core/engine.js';
import { inputPanel } from '../../components/input.js';
import {
  toast, field, select, numberInput, textInput, checkbox, row, button,
} from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { detectSourceType, targetsFor, sourceLabel, sourceIsMulti, SOURCES, TARGET_LABELS } from './convert-core.js';
import { parseToBlocks } from '../../core/importers.js';
import { parsePageRange } from '../../core/pagerange.js';
import { decodeTiff } from '../../core/tiff.js';
import { extOfName, mimeForExt } from './imgedit-core.js';
import { outputCanvas, encodeCanvas } from './image-canvas.js';
import { buildOffice, buildPptxImages, extractOfficePages } from '../../core/officewriters.js';
import { PDFJS_ASSET_OPTS } from '../../core/pdfjs-assets.js';
import { setEngineStatus } from '../../core/wasm-registry.js';
import { log } from '../../core/logs.js';
import { addResultArtifacts } from '../../core/tray.js';
import { buildOutputName, paramsToken } from '../../core/naming.js';
import { officeToPdfPages } from '../office.js';

const TOOL_NAME = '格式转换';
const NOTE = '文本级转换：保留文字与段落结构，不还原排版';
const SCAN_NOTE = '未检测到文本层（可能是扫描件或图片型 PDF），已自动转为图片型演示文稿（文字不可编辑）。如需可编辑文字，请先使用「OCR 识别」工具。';
const SCAN_WARN_OTHERS = '未检测到文本层，无法导出可编辑文字。请先用「OCR 文字识别」生成可搜索 PDF，再进行转换。';
const HEIC_HINT = '当前浏览器不支持 HEIC 解码，请用 Safari 或先转换格式';
const OFFICE_PDF_NOTE = '浏览器端近似转换：复杂排版保真度有限，产物为页面图像、文字不可选中。';
const SVG_PDF_NOTE = 'SVG 以 2x 分辨率光栅化后嵌入（保证清晰度）；文字不作为矢量保留。';
const SVG_SVG_NOTE = '位图封装 SVG，非矢量追踪';

// ---- 主线程 pdfjs 兜底管线（自 pdf2word.js 迁入）----

let pdfjsPromise = null;
function getPdfjsMain() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pjs = await import('pdfjs-dist');
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pjs.GlobalWorkerOptions.workerSrc = workerUrl;
      setEngineStatus('pdfjs', 'ready', `v${pjs.version || '?'} · 主线程转换`);
      return pjs;
    })();
  }
  return pdfjsPromise;
}

async function withLocalPdf(file, read) {
  const pjs = await getPdfjsMain();
  const task = pjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, ...PDFJS_ASSET_OPTS });
  try {
    return await read(await task.promise);
  } finally {
    await task.destroy();
  }
}

/** 主线程逐页渲染 JPEG（扫描件兜底的最后一道：引擎也不可用时仍能出图片型 PPTX） */
async function renderPagesJpegLocal(doc, pageIdxs, dpi, onProgress) {
  const scale = dpi / 72;
  const arts = [];
  for (let i = 0; i < pageIdxs.length; i++) {
    const page = await doc.getPage(pageIdxs[i] + 1);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('页面编码失败'))), 'image/jpeg', 0.92));
    arts.push({
      name: `p${String(i + 1).padStart(3, '0')}.jpg`,
      mime: 'image/jpeg',
      bytes: new Uint8Array(await blob.arrayBuffer()),
      w: vp.width / scale,
      h: vp.height / scale,
    });
    onProgress?.(i + 1, pageIdxs.length);
  }
  return arts;
}

// ---- 各转换管线（返回 { arts, summary, warnings?, extraNote? }）----

const PAPER_OPTS = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'a5', label: 'A5' },
  { value: 'a3', label: 'A3' },
  { value: 'legal', label: 'Legal' },
];

/** 文本族（text/rtf/epub/odf/excel）→ PDF：parseToBlocks → 引擎 text.toPdf */
async function textFamilyToPdf(doc, o, setP) {
  setP(15, '解析文本…');
  const bytes = new Uint8Array(await doc.file.arrayBuffer());
  const { blocks, title } = parseToBlocks(doc.name, bytes);
  if (!blocks.length) throw new Error('文件中没有可排版的内容');
  const bookTitle = title || doc.name.replace(/\.[^.]+$/, '') || '文档';
  const isExcel = o.sourceId === 'excel';
  const res = await run('text.toPdf', {
    name: bookTitle,
    blocks,
    paper: o.paper,
    margin: isExcel ? 36 : 48,
    fontSize: Number(o.size) || (isExcel ? 10 : 11),
    title: bookTitle,
  }, {
    tray: false,
    onProgress: (p) => setP(p.total ? 20 + (p.done / p.total) * 80 : 50, p.stage),
  }, new Map());
  const name = `${buildOutputName({ name: doc.name, op: TOOL_NAME, params: paramsToken({ to: 'pdf' }) })}.pdf`;
  return {
    arts: res.artifacts.map((artifact) => ({ ...artifact, name })),
    summary: { 页数: res.summary.pages },
    extraNote: isExcel
      ? '仅支持 .xlsx（第一张工作表）；旧版 .xls 请先在 Excel/WPS 中另存为 .xlsx。表格超宽时按比例压缩列宽。'
      : undefined,
  };
}

/** 单图 → PNG bytes（bmp/gif/webp/heic 走 createImageBitmap；pdf-lib 不能直接嵌入这些格式） */
async function bitmapToPng(doc, sourceId) {
  let bmp;
  try {
    const input = sourceId === 'heic'
      ? new Blob([new Uint8Array(await doc.file.arrayBuffer())], { type: 'image/heic' })
      : doc.file;
    bmp = await createImageBitmap(input);
  } catch {
    throw new Error(sourceId === 'heic' ? `${HEIC_HINT}（文件：${doc.name}）` : `浏览器无法解码该文件：${doc.name}`);
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', name: doc.name };
  } finally {
    bmp.close();
  }
}

/** SVG → PNG bytes（2x 光栅化；上限 4096px 防超大画布） */
async function svgToPng(doc) {
  const url = URL.createObjectURL(doc.file);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error(`无法解析 SVG：${doc.name}（文件可能损坏或不是有效 SVG）`);
    }
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error(`SVG ${doc.name} 缺少 width/height 或 viewBox，无法确定尺寸`);
    const k = Math.min(2, 4096 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error(`SVG ${doc.name} 光栅化失败`);
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', name: doc.name };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 图像族（image/webp/heic/svg/tiff）→ PDF：解码为 PNG/JPEG → 引擎 images.toPdf */
async function imageFamilyToPdf(docs, sourceId, o, setP) {
  const images = [];
  const warnings = [];
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    setP((i / docs.length) * 65, `解码 ${doc.name}（${i + 1}/${docs.length}）`);
    try {
      if (sourceId === 'tiff') {
        const bytes = new Uint8Array(await doc.file.arrayBuffer());
        let pages;
        try {
          pages = await decodeTiff(bytes);
        } catch (e) {
          throw new Error(`TIFF 解码失败：${e.message}（支持的压缩：无压缩/LZW/PackBits/Deflate）`);
        }
        for (let f = 0; f < pages.length; f++) {
          const pg = pages[f];
          const canvas = document.createElement('canvas');
          canvas.width = pg.w;
          canvas.height = pg.h;
          canvas.getContext('2d').putImageData(new ImageData(pg.data, pg.w, pg.h), 0, 0);
          const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
          images.push({ bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', name: doc.name });
        }
      } else if (sourceId === 'svg') {
        images.push(await svgToPng(doc));
      } else {
        const ext = extOfName(doc.name);
        if (sourceId === 'image' && ['png', 'jpg', 'jpeg'].includes(ext)) {
          // png/jpg 可被 pdf-lib 直接嵌入：保留原始字节免重编码
          images.push({ bytes: new Uint8Array(await doc.file.arrayBuffer()), mime: mimeForExt(ext), name: doc.name });
        } else {
          images.push(await bitmapToPng(doc, sourceId));
        }
      }
    } catch (e) {
      if (/不支持 HEIC/.test(e.message)) throw e; // 浏览器能力问题直接终止
      warnings.push(`${doc.name}：${e.message}`);
    }
  }
  if (!images.length) throw new Error(`没有可用的图片：${warnings.join('；') || '未知原因'}`);
  const res = await run('images.toPdf', {
    images,
    paper: o.paper,
    orientation: 'auto',
    margin: sourceId === 'svg' ? 24 : 0,
    fit: o.fit || 'contain',
  }, {
    tray: false,
    onProgress: (p) => setP(p.total ? 65 + (p.done / p.total) * 35 : 80, p.stage),
  }, new Map());
  const artName = docs.length > 1 ? `${sourceLabel(sourceId)}合并.pdf` : `${buildOutputName({ name: docs[0].name, op: '格式转换', params: paramsToken({ to: 'pdf' }) })}.pdf`;
  res.artifacts = res.artifacts.map((a) => ({ ...a, name: artName }));
  return {
    arts: res.artifacts,
    summary: { 页数: res.summary.pages, 图: images.length },
    warnings,
    extraNote: sourceId === 'svg' ? SVG_PDF_NOTE : undefined,
  };
}

/** Word/PPT → PDF：office.js 渲染管线（近似转换）→ images.toPdf */
async function officeToPdf(doc, setP) {
  const warnings = [];
  const pages = await officeToPdfPages(doc.file, (i, n) => setP((i / n) * 80, `转换第 ${i}/${n} 页`), warnings);
  setP(85, '合成 PDF…');
  const res = await run('images.toPdf', {
    images: pages.map((p) => ({ name: p.name, bytes: p.bytes, mime: p.mime })),
    paper: 'auto', orientation: 'auto', margin: 0, fit: 'contain',
  }, {
    tray: false,
    onProgress: (p) => setP(p.total ? 85 + (p.done / p.total) * 15 : 90, p.stage),
  }, new Map());
  const name = `${buildOutputName({ name: doc.name, op: TOOL_NAME, params: paramsToken({ to: 'pdf' }) })}.pdf`;
  return {
    arts: res.artifacts.map((artifact) => ({ ...artifact, name })),
    summary: { 页数: pages.length },
    warnings,
    extraNote: OFFICE_PDF_NOTE,
  };
}

/** PDF → Office 族（docx/pptx/xlsx/html/md/rtf/epub/odt/ods/odp）：引擎优先，本地兜底，扫描件降级（自 pdf2word.js 迁入） */
async function pdfToOfficeArts(doc, format, setP) {
  try {
    const res = await run('pdf.exportOffice', {
      docId: doc.id,
      pages: 'all',
      format,
    }, {
      tray: false,
      onProgress: (pr) => setP(pr.total ? (pr.done / pr.total) * 70 : 60, pr.stage),
    }, new Map([[doc.id, doc]]));
    if (res.summary.lines > 0) return { arts: res.artifacts, summary: res.summary };
  } catch (err) {
    if (err.code === 'ERR_CANCELLED') throw err;
    // 引擎路径失败不再静默：原因进运行日志，再走本地兜底管线
    log('office', `convert 引擎导出 ${format} 失败，已走本地兜底管线`, { level: 'warn', detail: `${err.code || ''} ${err.message}`.trim() });
    const info = await ensureDoc(doc);
    const indexes = info.pages.map((_, index) => index);
    const pages = await withLocalPdf(doc.file, (pdf) => extractOfficePages(pdf, indexes, {
      onProgress: (done, total) => setP((done / total) * 70, `解析第 ${done} 页`),
    }));
    if (pages.some((page) => page.lines.length)) {
      setP(85, '生成文档…');
      const built = buildOffice(format, pages, { title: doc.name.replace(/\.pdf$/i, '') });
      const name = `${buildOutputName({ name: doc.name, op: '格式转换', params: paramsToken({ to: format }) })}.${built.ext}`;
      return { arts: [{ name, mime: built.mime, bytes: built.bytes }], summary: { format, pages: pages.length } };
    }
  }
  if (format !== 'pptx') throw new Error(SCAN_WARN_OTHERS);
  setP(70, '未检测到文本层，转图片型 PPTX…');
  const info = await ensureDoc(doc);
  let images;
  try {
    const rendered = await run('pdf.toImages', {
      docId: doc.id, pages: 'all', dpi: 150, format: 'jpeg', quality: 0.92, bg: '#ffffff',
    }, {
      tray: false,
      onProgress: (progress) => setP(progress.total ? 70 + (progress.done / progress.total) * 20 : 80, progress.stage),
    }, new Map([[doc.id, doc]]));
    images = rendered.artifacts.map((art, index) => ({
      bytes: art.bytes, mime: art.mime, w: info.pages[index].visualW, h: info.pages[index].visualH,
    }));
  } catch (error) {
    if (error.code === 'ERR_CANCELLED') throw error;
    log('office', 'convert 引擎渲染不可用，转主线程渲染', { level: 'warn', detail: error.message });
    const indexes = info.pages.map((_, index) => index);
    images = await withLocalPdf(doc.file, (pdf) => renderPagesJpegLocal(pdf, indexes, 150, (done, total) => {
      setP(70 + (done / total) * 20, `渲染第 ${done} 页`);
    }));
  }
  setP(95, '生成 PPTX…');
  const art = {
    name: `${buildOutputName({ name: doc.name, op: '格式转换', params: paramsToken({ to: 'pptximg' }) })}.pptx`,
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    bytes: buildPptxImages(images, { fit: 'contain' }),
  };
  return { arts: [art], summary: { format, pages: images.length }, warnings: [SCAN_NOTE] };
}

const SLIDE_RATIOS = {
  '16:9': { wPt: 960, hPt: 540, label: '16:9 宽屏' },
  '4:3': { wPt: 720, hPt: 540, label: '4:3 标准' },
};

/** PDF → 图片型 PPT：引擎逐页渲染 → buildPptxImages（自 pdf2pptimg.js 迁入） */
async function pdfToPptxImg(doc, o, setP) {
  const info = await ensureDoc(doc);
  const range = parsePageRange(o.pages || 'all', info.pageCount);
  if (!range.ok) throw new Error(range.error);
  const res = await run('pdf.toImages', {
    docId: doc.id, pages: o.pages || 'all', dpi: o.dpi, format: o.fmt, quality: o.q, bg: '#ffffff',
  }, {
    tray: false,
    onProgress: (pr) => setP(pr.total ? (pr.done / pr.total) * 85 : 40, pr.stage || '渲染中…'),
  }, new Map([[doc.id, doc]]));
  setP(90, '生成 PPTX…');
  const ratio = SLIDE_RATIOS[o.slide];
  const built = buildPptxImages(
    res.artifacts.map((a, i) => {
      const pm = info.pages[range.pages[i]] || {};
      return { bytes: a.bytes, mime: a.mime, w: pm.visualW, h: pm.visualH };
    }),
    ratio ? { slideWPt: ratio.wPt, slideHPt: ratio.hPt, fit: o.fit } : { fit: o.fit },
  );
  const art = {
    name: `${buildOutputName({ name: doc.name, op: '格式转换', params: paramsToken({ to: 'pptximg', dpi: o.dpi }) })}.pptx`,
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    bytes: built,
  };
  return {
    arts: [art],
    summary: {
      幻灯片: `${res.artifacts.length} 页`,
      比例: ratio ? ratio.label : '跟随 PDF 首页',
      格式: o.fmt.toUpperCase(),
      DPI: o.dpi,
    },
    extraNote: '图片型：每页整幅渲染为图片并铺满幻灯片，观感 1:1 还原，但文字不可编辑/选中',
  };
}

/** 图像族 → JPG/PNG：逐文件画布重编码（自 webpconvert.js 迁入） */
async function imagesToJpgPng(docs, sourceId, fmt, quality, setP) {
  const artifacts = [];
  const warnings = [];
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    setP((i / docs.length) * 95, `转换 ${doc.name}（${i + 1}/${docs.length}）`);
    let bmp;
    try {
      const input = sourceId === 'heic'
        ? new Blob([new Uint8Array(await doc.file.arrayBuffer())], { type: 'image/heic' })
        : doc.file;
      bmp = await createImageBitmap(input);
    } catch (e) {
      // HEIC 解码属浏览器能力问题（该环境一个都解不了）→ 直接终止并给明确指引
      if (sourceId === 'heic') throw new Error(`${HEIC_HINT}（文件：${doc.name}）`);
      warnings.push(`${doc.name}：${e?.message || '浏览器无法解码该文件'}，已跳过`);
      continue;
    }
    try {
      const { canvas, context } = outputCanvas(bmp.width, bmp.height, fmt);
      context.drawImage(bmp, 0, 0);
      artifacts.push({
        name: `${buildOutputName({ name: doc.name, op: '格式转换', params: paramsToken({ fmt, quality }) })}.${fmt}`,
        ...await encodeCanvas(canvas, fmt, quality),
      });
    } finally {
      bmp.close();
    }
  }
  if (!artifacts.length) throw new Error(`没有可转换的文件：${warnings.join('；') || '未知原因'}`);
  return {
    arts: artifacts,
    summary: { 转换: artifacts.length, 格式: fmt.toUpperCase() },
    warnings,
  };
}

// ---- 工具注册 ----

registerTool({
  id: 'convert',
  name: TOOL_NAME,
  group: 'm-util',
  defaultFav: true, // 实用工具组整组默认收藏
  desc: '万能格式转换：PDF/Office/文本/EPUB/ODF/图片互转，上传自动识别源格式',
  accepts: 'pdf',
  multiple: false,
  render(container) {
    const state = { docs: [] };

    const panel = inputPanel({
      multiple: true,
      accept: '.pdf,.docx,.pptx,.doc,.ppt,.xlsx,.txt,.log,.csv,.rtf,.epub,.odt,.ods,.odp,.odg,.svg,.tif,.tiff,.heic,.heif,.webp,.png,.jpg,.jpeg,.bmp,.gif',
      acceptTest: /\.(pdf|docx|pptx|doc|ppt|xlsx|txt|log|csv|rtf|epub|odt|ods|odp|odg|svg|tiff?|heic|heif|webp|png|jpe?g|bmp|gif)$/i,
      acceptHint: '上传后自动识别源格式；图片类（SVG/HEIC/WebP/图片）可多选，PDF 与文档类一次一个',
      onAdd(added) {
        const docs = panel.docs();
        const sourceId = detectSourceType(state.docs[0]?.name) || detectSourceType(added[0]?.name);
        const keepIds = new Set();
        for (const doc of docs) {
          if (detectSourceType(doc.name) !== sourceId || (!sourceIsMulti(sourceId) && keepIds.size)) continue;
          keepIds.add(doc.id);
        }
        const skipped = docs.filter(doc => !keepIds.has(doc.id));
        for (const doc of skipped) {
          const remove = [...panel.el.querySelectorAll('.t-x')]
            .find(element => element.getAttribute('aria-label') === `移除 ${doc.name}`);
          remove?.click();
        }
        state.docs = panel.docs();
        clearPreviousResults();
        const detectedSource = detectSourceType(state.docs[0]?.name);
        if (detectedSource && detectedSource !== sourceSel.value) {
          sourceSel.value = detectedSource;
          syncTargets(detectedSource, true);
        }
        if (skipped.length) toast('每次仅支持一种格式；当前格式仅支持单个文件，已跳过其余文件', 'error');
        goBtn.disabled = !state.docs.length;
      },
      onRemove() {
        state.docs = panel.docs();
        const detectedSource = detectSourceType(state.docs[0]?.name);
        if (state.docs.length && detectedSource && detectedSource !== sourceSel.value) {
          sourceSel.value = detectedSource;
          syncTargets(detectedSource, true);
        }
        clearPreviousResults();
        goBtn.disabled = !state.docs.length;
      },
    });

    const { card, body } = paramsCard();
    const sourceSel = select(SOURCES.map((s) => ({ value: s.id, label: s.label })), 'pdf');
    body.appendChild(field('源格式', sourceSel, '上传后自动识别，可手动更改'));
    const targetSel = select([{ value: 'pdf', label: 'PDF 文档' }], 'pdf');
    body.appendChild(field('目标格式', targetSel, '目标列表随源格式联动'));
    const optsBox = document.createElement('div');
    body.appendChild(optsBox);

    /** 目标列表随源联动；resetTarget=true 时选第一个可用目标 */
    function syncTargets(sourceId, resetTarget) {
      const list = targetsFor(sourceId);
      targetSel.replaceChildren();
      for (const t of list) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = t.label;
        targetSel.appendChild(opt);
      }
      if (resetTarget || !list.some((t) => t.id === targetSel.value)) targetSel.value = list[0].id;
      renderOpts();
    }

    let o = {}; // 当前参数控件（renderOpts 重建）

    /** 控件值快照（进历史记录 options）：select/input 取 value，checkbox 取 checked */
    function readOpts() {
      const v = {};
      for (const [k, c] of Object.entries(o)) {
        if (c && typeof c === 'object' && '_input' in c) v[k] = c._input.checked;
        else if (c && typeof c === 'object' && 'value' in c) v[k] = c.value;
      }
      return v;
    }
    function renderOpts() {
      const sourceId = sourceSel.value;
      const targetId = targetSel.value;
      optsBox.replaceChildren();
      o = {};
      const add = (label, ctrl, hint) => optsBox.appendChild(field(label, ctrl, hint));
      const note = (text) => {
        const s = document.createElement('div');
        s.className = 'hint';
        s.style.marginTop = '8px';
        s.textContent = text;
        optsBox.appendChild(s);
      };
      const addPages = () => {
        o.pages = textInput('', '如 1-3,5（留空=全部页）');
        add('页范围', o.pages, '留空 = 全部页；支持 1-3,5、odd、even');
      };
      const addFmtDpi = (dpiMax) => {
        o.fmt = select([
          { value: 'png', label: 'PNG（无损，文字锐利）' },
          { value: 'jpeg', label: 'JPEG（体积小）' },
        ], 'png');
        add('图片格式', o.fmt);
        o.dpi = numberInput(150, { min: 72, max: dpiMax, step: 1 });
        add(`DPI（72-${dpiMax}）`, o.dpi);
        o.q = numberInput(0.92, { min: 0.05, max: 1, step: 0.05 });
        o.qualityField = field('JPEG 质量（0.05-1）', o.q, '仅 JPEG 生效');
        o.qualityField.hidden = true;
        o.fmt.addEventListener('change', () => { o.qualityField.hidden = o.fmt.value !== 'jpeg'; });
        optsBox.appendChild(o.qualityField);
      };

      if (sourceId === 'pdf') {
        if (targetId === 'images') {
          addPages();
          addFmtDpi(600);
        } else if (targetId === 'pptximg') {
          addPages();
          o.slide = select([
            { value: 'auto', label: '跟随 PDF 首页（整页铺满，推荐）' },
            { value: '16:9', label: '16:9 宽屏' },
            { value: '4:3', label: '4:3 标准' },
          ], 'auto');
          o.fit = select([
            { value: 'contain', label: '等比适应（留白居中，不变形）' },
            { value: 'cover', label: '铺满裁切（超出部分裁掉）' },
            { value: 'stretch', label: '拉伸填满（可能变形）' },
          ], 'contain');
          add('幻灯片比例', o.slide);
          add('填充方式（比例不一致时生效）', o.fit);
          addFmtDpi(300);
        } else if (targetId === 'tiff') {
          o.dpi = select([
            { value: '110', label: '110 DPI（文件小）' },
            { value: '150', label: '150 DPI（推荐）' },
            { value: '200', label: '200 DPI（较清晰）' },
            { value: '300', label: '300 DPI（打印）' },
          ], '150');
          add('DPI', o.dpi);
          o.gray = checkbox('转为灰度（可显著减小体积）', false);
          add('选项', o.gray);
        } else if (targetId === 'svg') {
          o.dpi = select([
            { value: '96', label: '96 DPI（屏幕）' },
            { value: '150', label: '150 DPI（推荐）' },
            { value: '200', label: '200 DPI（较清晰）' },
            { value: '300', label: '300 DPI（打印）' },
          ], '150');
          add('DPI', o.dpi);
          note(SVG_SVG_NOTE);
        } else if (targetId === 'odf') {
          o.odfFmt = select([
            { value: 'odt', label: 'ODT（文字文档）' },
            { value: 'ods', label: 'ODS（表格）' },
            { value: 'odp', label: 'ODP（演示文稿）' },
          ], 'odt');
          add('ODF 类型', o.odfFmt);
          note(NOTE);
        } else if (targetId === 'docx' || targetId === 'pptx' || targetId === 'xlsx' || targetId === 'html' || targetId === 'md' || targetId === 'rtf' || targetId === 'epub') {
          note(NOTE);
        }
        // pdf > images/pptx/tiff/svg 之外的说明已覆盖；无参数组合（无）不占位
      } else if (targetId === 'pdf') {
        if (sourceId === 'office') {
          note(OFFICE_PDF_NOTE);
        } else if (sourceId === 'excel' || sourceId === 'text' || sourceId === 'rtf' || sourceId === 'epub' || sourceId === 'odf') {
          const isExcel = sourceId === 'excel';
          o.paper = select(PAPER_OPTS, sourceId === 'epub' ? 'a5' : 'a4');
          add('纸张', o.paper);
          o.size = select(isExcel
            ? [
              { value: '8', label: '8pt（宽表格）' },
              { value: '9', label: '9pt（紧凑）' },
              { value: '10', label: '10pt（标准）' },
              { value: '12', label: '12pt（大）' },
            ]
            : [
              { value: '10', label: '10pt（紧凑）' },
              { value: '11', label: '11pt（标准）' },
              { value: '12', label: '12pt（大）' },
              { value: '14', label: '14pt（更大）' },
            ], isExcel ? '10' : '11');
          add(isExcel ? '表格字号' : '正文字号', o.size, sourceId === 'text' ? 'csv 文件将自动识别为表格排版' : undefined);
          if (sourceId === 'excel') note('仅支持 .xlsx（第一张工作表）；旧版 .xls 请先另存为 .xlsx。');
          if (sourceId === 'epub') note('EPUB 仅提取文字内容重新排版（图片与原排版样式不保留）。');
          if (sourceId === 'odf') note('ODF 仅提取文字与表格内容重新排版（嵌入图片与原样式不保留）。');
        } else {
          // image / heic / webp / svg / tiff → pdf
          o.paper = select([
            { value: 'auto', label: '随图片尺寸（推荐）' },
            { value: 'a4', label: 'A4' },
            { value: 'letter', label: 'Letter' },
            { value: 'a3', label: 'A3' },
            { value: 'a5', label: 'A5' },
          ], 'auto');
          add('纸张', o.paper);
          o.fit = select([
            { value: 'contain', label: '完整放入页面（留白）' },
            { value: 'cover', label: '填充页面（裁切超界）' },
          ], 'contain');
          add('适应方式', o.fit);
          if (sourceId === 'svg') note(SVG_PDF_NOTE);
        }
      } else if (targetId === 'jpg') {
        o.quality = numberInput(90, { min: 1, max: 100, step: 1 });
        add('JPG 质量（%）', o.quality, '透明区域将填充为白色。如需保留透明度，请选择 PNG。');
      }
    }

    sourceSel.addEventListener('change', () => {
      syncTargets(sourceSel.value, true);
      clearPreviousResults();
    });
    targetSel.addEventListener('change', () => {
      renderOpts();
      clearPreviousResults();
    });
    syncTargets('pdf', true);

    let running = false;
    const goBtn = button('开始转换', 'btn-primary', async () => {
      if (running) return;
      running = true;
      goBtn.disabled = true;
      panel.el.inert = true;
      sourceSel.disabled = true;
      targetSel.disabled = true;
      optsBox.inert = true;
      try {
        await exec();
      } finally {
        running = false;
        panel.el.inert = false;
        sourceSel.disabled = false;
        targetSel.disabled = false;
        optsBox.inert = false;
        goBtn.disabled = !state.docs.length;
      }
    });
    goBtn.style.cssText = 'width:100%;margin-top:14px';
    goBtn.disabled = true;

    const resultBox = document.createElement('div');
    container.append(panel.el, card, goBtn, resultBox);

    const exec = runWithProgress(resultBox, async (setP) => {
      const docs = [...state.docs];
      if (!docs.length) throw new Error('请先选择文件');
      const sourceId = sourceSel.value;
      const targetId = targetSel.value;

      // 文件与所选源格式的一致性校验
      const bad = docs
        .filter((d) => detectSourceType(d.name) !== sourceId)
        .map((d) => `${d.name}（识别为 ${sourceLabel(detectSourceType(d.name)) || '未知格式'}）`);
      if (bad.length) {
        throw new Error(`以下文件与所选源格式「${sourceLabel(sourceId)}」不符：${bad.join('、')}。请移除后重试，或更改源格式。`);
      }
      if (!sourceIsMulti(sourceId) && docs.length > 1) {
        throw new Error(`「${sourceLabel(sourceId)}」一次只支持 1 个文件，当前已选 ${docs.length} 个`);
      }
      if (sourceId === 'office' && docs.some((d) => /\.(doc|ppt)$/i.test(d.name))) {
        throw new Error('旧版 .doc/.ppt 浏览器无法解析，请先用 Office/WPS 打开并另存为 .docx / .pptx');
      }
      const doc = docs[0];

      let out;
      if (sourceId === 'pdf') {
        if (targetId === 'images') {
          const pages = (o.pages?.value || '').trim();
          const range = parsePageRange(pages || 'all', (await ensureDoc(doc)).pageCount);
          if (!range.ok) throw new Error(range.error);
          const fmt = o.fmt.value;
          const dpi = readDpi(o.dpi, 600);
          const q = fmt === 'jpeg' ? readQuality(o.q) : undefined;
          const res = await run('pdf.toImages', {
            docId: doc.id, pages: pages || 'all', dpi, format: fmt, quality: q, bg: '#ffffff',
          }, {
            tray: false,
            onProgress: (pr) => setP(pr.total ? (pr.done / pr.total) * 100 : 50, pr.stage || '渲染中…'),
          }, new Map([[doc.id, doc]]));
          out = {
            arts: res.artifacts,
            warnings: res.warnings,
            summary: { 张数: res.artifacts.length, 格式: fmt.toUpperCase(), DPI: dpi },
          };
        } else if (targetId === 'pptximg') {
          const dpi = readDpi(o.dpi, 300);
          out = await pdfToPptxImg(doc, {
            pages: (o.pages?.value || '').trim(),
            slide: o.slide.value,
            fit: o.fit.value,
            fmt: o.fmt.value,
            dpi,
            q: o.fmt.value === 'jpeg' ? readQuality(o.q) : undefined,
          }, setP);
        } else if (targetId === 'tiff') {
          const res = await run('pdf.toTiff', {
            docId: doc.id, pages: 'all', dpi: Number(o.dpi.value) || 150, gray: o.gray._input.checked,
          }, {
            tray: false,
            onProgress: (p) => setP(p.total ? (p.done / p.total) * 100 : 50, p.stage),
          }, new Map([[doc.id, doc]]));
          out = { arts: res.artifacts, summary: { 页数: res.summary.pages, DPI: res.summary.dpi }, warnings: res.warnings };
        } else if (targetId === 'svg') {
          const res = await run('pdf.toSvg', {
            docId: doc.id, pages: 'all', dpi: Number(o.dpi.value) || 150,
          }, {
            tray: false,
            onProgress: (p) => setP(p.total ? (p.done / p.total) * 100 : 50, p.stage),
          }, new Map([[doc.id, doc]]));
          out = { arts: res.artifacts, summary: { 页数: res.summary.pages, DPI: res.summary.dpi }, warnings: res.warnings, extraNote: SVG_SVG_NOTE };
        } else if (targetId === 'odf') {
          const r = await pdfToOfficeArts(doc, o.odfFmt.value, setP);
          out = { ...r, summary: { 格式: r.summary.format.toUpperCase(), 页数: r.summary.pages } };
        } else if (['docx', 'pptx', 'xlsx', 'html', 'md', 'rtf', 'epub'].includes(targetId)) {
          const r = await pdfToOfficeArts(doc, targetId, setP);
          out = { ...r, summary: { 格式: r.summary.format.toUpperCase(), 页数: r.summary.pages } };
        } else {
          throw new Error(`PDF 暂不支持转换为「${TARGET_LABELS[targetId] || targetId}」`);
        }
      } else if (targetId === 'pdf') {
        if (sourceId === 'office') {
          out = await officeToPdf(doc, setP);
        } else if (sourceId === 'text' || sourceId === 'rtf' || sourceId === 'epub' || sourceId === 'odf' || sourceId === 'excel') {
          out = await textFamilyToPdf(doc, {
            sourceId,
            paper: o.paper.value,
            size: o.size.value,
          }, setP);
        } else {
          out = await imageFamilyToPdf(docs, sourceId, {
            paper: o.paper.value,
            fit: o.fit.value,
          }, setP);
        }
      } else if (targetId === 'jpg' || targetId === 'png') {
        const fmt = targetId;
        const quality = o.quality ? readPercentQuality(o.quality) : undefined;
        out = await imagesToJpgPng(docs, sourceId, fmt, quality, setP);
      } else {
        throw new Error(`暂不支持「${sourceLabel(sourceId)} → ${TARGET_LABELS[targetId] || targetId}」组合`);
      }

      const folder = sourceId === 'pdf' && ['images', 'svg'].includes(targetId)
        ? `格式转换 · ${doc.name.replace(/\.pdf$/i, '')}`
        : out.arts.length > 1 ? `格式转换 · ${docs.length > 1 ? `${docs.length} 个文件` : doc.name.replace(/\.[^.]+$/i, '')}` : '';
      addResultArtifacts(out.arts, { folder });
      resultBox.appendChild(resultCard({
        arts: out.arts,
        summary: out.summary,
        toolId: 'convert', toolName: TOOL_NAME,
        docNames: docs.map((d) => d.name),
        options: {
          from: sourceId, to: targetId, ...readOpts(),
          params: Object.fromEntries(Object.entries(o).filter(([, control]) => control?.value != null).map(([key, control]) => [key, control.value])),
        },
        extraNote: out.extraNote,
        warnings: out.warnings,
      }));
      return { artifacts: out.arts };
    });

    function clearPreviousResults() {
      resultBox.replaceChildren();
    }

    function readDpi(control, maximum) {
      const value = Number(control.value);
      if (!Number.isInteger(value) || value < 72 || value > maximum) {
        throw new Error(`DPI 必须是 72-${maximum} 的整数`);
      }
      return value;
    }

    function readQuality(control) {
      const value = Number(control.value);
      if (!Number.isFinite(value) || value < 0.05 || value > 1) {
        throw new Error('JPEG 质量必须在 0.05-1 之间');
      }
      return value;
    }

    function readPercentQuality(control) {
      const value = Number(control.value);
      if (!Number.isFinite(value) || value < 1 || value > 100) {
        throw new Error('JPG 质量必须在 1%-100% 之间');
      }
      return value / 100;
    }
  },
});
