import { iconNode } from '../components/icons.js';
import { inputPanel } from '../components/input.js';
import { applyWatermarkMain, createWatermarkEditor, readWatermarkPageCount } from '../components/watermark-editor.js';
import { progressCard, toast, button, checkbox, field, textInput, numberInput, select } from '../components/ui.js';
import { fmtBytes, fmtTime2, sanitizeFilename } from '../core/format.js';
import { recordTaskOrButton, recordNote, captureFormSnapshot } from '../core/tasklog.js';
import { getHistory } from '../core/history.js';
import { downloadArtifact, downloadZip } from '../core/download.js';
import { copyArtifactButton, shareArtifactButton } from '../core/clipboard-file.js';
import { addResultArtifacts, getTrayItem, renameTrayItem } from '../core/tray.js';
import { getSettings } from '../core/settings.js';
import { rasterizeWatermark } from '../core/watermark-raster.js';
import { registerTool } from './core.js';
import '../styles/watermark.css';

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function card(...children) {
  const box = element('div', 'card');
  const body = element('div', 'card-body');
  body.append(...children);
  box.append(body);
  return box;
}

function fullscreenOptions() {
  const text = textInput('禁止外传', '可使用 {页码}、{文件名} 等变量');
  const density = numberInput(4, { min: 1, max: 16, step: 1 });
  const size = numberInput(24, { min: 6, max: 200, step: 1 });
  const angle = numberInput(45, { min: -180, max: 180, step: 1 });
  const opacity = numberInput(0.15, { min: 0.01, max: 1, step: 0.01 });
  const color = document.createElement('input');
  color.type = 'color';
  color.value = '#c8c832';
  const side = select([
    { value: 'over', label: '前景（内容上方）' }, { value: 'under', label: '背景（内容下方）' },
  ], 'over');
  const grid = element('div', 'wm-quick-grid');
  grid.append(
    field('水印文字', text), field('密度（横向列数）', density), field('字号（pt）', size),
    field('角度（°）', angle), field('透明度', opacity), field('颜色', color), field('层级', side),
  );
  function getSpec() {
    if (!text.value.trim()) throw new Error('文字水印内容不能为空');
    for (const input of [density, size, angle, opacity]) {
      if (!input.value || !input.validity.valid) {
        throw new Error(`${input.labels[0].textContent} 请输入 ${input.min} 至 ${input.max} 之间的数值，步长 ${input.step}`);
      }
    }
    return { layers: [{
      type: 'text', text: text.value.trim(), placement: 'fullscreen', stagger: true, pages: 'all',
      fontSize: Number(size.value), density: Number(density.value), rotation: Number(angle.value),
      opacity: Number(opacity.value), color: color.value, layerSide: side.value,
    }] };
  }
  return { grid, getSpec };
}

async function downloadBatch(artifacts, mode) {
  try {
    if (mode === 'zip') {
      await downloadZip(artifacts, `批量水印_${artifacts.length}份.zip`);
    } else {
      for (const artifact of artifacts) downloadArtifact(artifact);
    }
  } catch (error) {
    toast(`下载失败，文件仍保留在结果区。${error.message}`, 'error');
  }
}

function showResults(artifacts, imageOnly, fullscreen, errors) {
  const title = fullscreen ? '全屏水印完成' : '水印应用完成';
  const header = element('div', 'wm-actions');
  const summary = element('strong', 'wm-summary', `${title} · ${artifacts.length} 份${imageOnly ? '图片型 ' : ' '}PDF${errors.length ? ` · ${errors.length} 份失败` : ''}`);
  header.append(iconNode('success'), summary);
  if (artifacts.length > 1) {
    header.append(
      button('打包下载 ZIP', 'btn-primary', () => downloadBatch(artifacts, 'zip')),
      button('分别下载全部', 'btn-outline', () => downloadBatch(artifacts, 'files')),
    );
  }
  const list = element('div', 'wm-results');
  for (const artifact of artifacts) {
    const row = element('div', 'result-artifact');
    const info = element('div', 'ra-info');
    info.append(element('div', 'wm-name', artifact.name), element('div', 'ra-meta', fmtBytes(artifact.bytes.byteLength)));
    const save = button('下载水印 PDF', 'btn-outline btn-sm', () => downloadArtifact(artifact));
    if (artifacts.length > 1) save.setAttribute('aria-label', `下载水印 PDF ${artifact.name}`);
    row.append(info, shareArtifactButton(artifact), copyArtifactButton(artifact), save);
    list.append(row);
  }
  const result = card(header, list);
  if (errors.length) result.firstChild.append(element('div', 'alert alert-error wm-errors', errors.join('\n')));
  return result;
}

registerTool({
  id: 'watermark',
  name: '添加水印',
  group: 'content',
  desc: '批量添加文字或图片水印，可导出图片型 PDF',
  accepts: 'pdf',
  multiple: true,
  restoreInputs: record => record.inputs?.slice(0, record.options?.pdfCount),
  render(container) {
    let active = null;
    let editor = null;
    let busy = false;
    let pageQueue = Promise.resolve();
    const counts = new WeakMap();
    const panel = inputPanel({
      multiple: true,
      acceptHint: '可添加多份 PDF，全部在本地浏览器处理',
      renderList: renderDocuments,
      onAdd: syncDocuments,
      onRemove: syncDocuments,
    });
    const files = panel.el.querySelector('.file-list');
    files.classList.add('wm-files');
    const editorHost = element('div', 'wm-editor-host');
    const imageOnly = checkbox('导出为图片型 PDF');
    const mode = select([
      { value: 'zip', label: '打包下载 ZIP' },
      { value: 'files', label: '分别下载全部 PDF' },
      { value: 'manual', label: '仅生成，稍后下载' },
    ], getSettings().autoDownload === false ? 'manual' : 'zip');
    const batchMode = field('批量生成后', mode, '分别下载时，浏览器可能需要允许下载多个文件。');
    const action = button('应用水印', 'btn-primary', () => apply(false));
    const imageOption = element('div', 'wm-image-option');
    imageOption.append(imageOnly, element('div', 'hint', '勾选后将每页和水印合成一张图片，文字不再可选或搜索。两种水印模式均适用。'));
    const options = element('div', 'wm-options');
    options.append(imageOption, batchMode);
    const quick = fullscreenOptions();
    const fullscreen = button('一键全屏水印', 'btn-outline', () => apply(true));
    const resultBox = element('div', 'wm-output');
    resultBox.setAttribute('aria-live', 'polite');
    const workspace = element('div', 'wm-workspace');
    workspace.append(panel.el, editorHost, card(options, action), card(
      element('strong', '', '全屏水印（独立快速模式）'),
      element('div', 'hint', '仅使用下方文字和样式，斜向铺满所有文件的每一页。上方图层不会一起导出。'),
      quick.grid, fullscreen,
    ));
    container.append(workspace, resultBox);
    syncDocuments();

    container.restoreToolState = async (settings, { record, recordId }) => {
      if (!editor) return;
      if (Array.isArray(settings?.layers)) {
        const layers = settings.layers.map(layer => ({ ...layer }));
        if (layers.some(layer => layer.type === 'image')) {
          const saved = record || (recordId && await getHistory(recordId));
          for (const layer of layers) {
            if (layer.type !== 'image') continue;
            const blob = saved?.inputs?.[layer.imageInput]?.blob;
            if (blob) layer.imageBytes = new Uint8Array(await blob.arrayBuffer());
            else if (!record) throw new Error('缺少图片水印，请重新选择图片并保存任务');
          }
        }
        editor.restore(settings.fullscreen ? [] : layers, panel.docs(), record && settings.variables);
      }
      if (!settings?.fullscreen && action.disabled && !record) throw new Error('历史任务没有可用的水印图层，请重新保存任务');
      return settings?.fullscreen ? fullscreen : action;
    };

    function updateActions() {
      const count = panel.docs().length;
      const suffix = count > 1 ? `（${count} 份）` : '';
      action.disabled = busy || !editor?.getSpec().layers.length;
      action.textContent = `应用水印${suffix}`;
      fullscreen.disabled = busy || !count;
      fullscreen.textContent = `一键全屏水印${suffix}`;
      batchMode.hidden = count < 2;
    }

    function selectDocument(doc) {
      if (active !== doc) {
        active = doc;
        if (editor) editor.setDocument(doc);
        else {
          editor = createWatermarkEditor({ doc, onChange: updateActions });
          editorHost.replaceChildren(editor.el);
        }
      }
      for (const preview of files.querySelectorAll('.wm-preview')) {
        const selected = doc.id === preview.closest('[data-wm-doc]').dataset.wmDoc;
        preview.setAttribute('aria-pressed', String(selected));
        preview.textContent = selected ? '预览中' : '预览';
      }
    }

    function syncDocuments() {
      const docs = panel.docs();
      if (!docs.length) {
        active = editor = null;
        editorHost.replaceChildren(card(element('div', 'hint', '添加 PDF 后可预览每份文档，所有文件共用水印图层。')));
      } else {
        selectDocument(docs.includes(active) ? active : docs[0]);
      }
      if (!busy) resultBox.replaceChildren();
      updateActions();
    }

    function renderDocuments(list, docs, remove) {
      const header = element('div', 'wm-file-header');
      header.append(element('strong', '', `已添加 ${docs.length} 份 PDF`), element('span', 'hint', '切换预览会保留图层。重命名会同步到暂存区和后续导出的文件。'));
      list.append(header);
      for (const doc of docs) {
        const row = element('div', 'wm-file-row');
        row.dataset.wmDoc = doc.id;
        const name = element('div', 'wm-name', doc.name);
        const pages = element('span', 'wm-pages', '读取中…');
        const modified = doc.file.lastModified ?? doc.addedAt;
        const time = element('time', '', fmtTime2(modified));
        time.dateTime = new Date(modified).toISOString();
        time.title = `导入时间 ${fmtTime2(doc.addedAt)}`;
        const timestamp = element('span', '', '修改于 ');
        timestamp.append(time);
        const meta = element('div', 'wm-meta');
        meta.append(pages, element('span', '', fmtBytes(doc.size)), timestamp);
        const preview = button('预览', 'btn-outline btn-sm wm-preview', () => selectDocument(doc));
        const rename = button('重命名', 'btn-ghost btn-sm', () => startRename(doc, name, actions));
        const discard = button('移除', 'btn-ghost btn-sm', () => remove(doc));
        discard.setAttribute('aria-label', `移除 ${doc.name}`);
        const actions = element('div', 'wm-actions');
        actions.append(preview, rename, discard);
        row.append(name, meta, actions);
        list.append(row);
        if (!counts.has(doc)) {
          const pending = pageQueue.then(async () => {
            if (!panel.docs().includes(doc)) return;
            return readWatermarkPageCount(doc);
          });
          counts.set(doc, pending);
          pageQueue = pending.catch(() => {});
        }
        counts.get(doc).then(count => { pages.textContent = `${count} 页`; }, error => {
          pages.textContent = '无法读取';
          pages.title = error.message;
          pages.classList.add('wm-failed');
        });
      }
    }

    function startRename(doc, name, actions) {
      const input = textInput(doc.name);
      input.setAttribute('aria-label', `重命名 ${doc.name}`);
      input.dataset.noSnapshot = '';
      const cancel = () => {
        name.textContent = doc.name;
        actions.replaceChildren(...original);
        selectDocument(active);
      };
      const save = () => {
        const stem = input.value.trim().replace(/\.pdf$/i, '').trim();
        if (!stem || /^[. ]+$/.test(stem)) {
          toast('文件名不能为空', 'error');
          input.focus();
          return;
        }
        const next = sanitizeFilename(`${stem}.pdf`);
        if (next !== doc.name) {
          const item = getTrayItem(doc.file.__trayId);
          if (item) renameTrayItem(item.id, next);
          const file = item?.file ?? new File([doc.file], next, { type: doc.type, lastModified: doc.file.lastModified });
          for (const target of panel.docs()) {
            if (target !== doc && (!item || target.file.__trayId !== item.id)) continue;
            target.file = file;
            target.name = next;
            editor.renameDocument(target);
          }
          resultBox.replaceChildren();
        }
        panel.refreshList();
        selectDocument(active);
      };
      const original = [...actions.children];
      actions.replaceChildren(button('保存名称', 'btn-outline btn-sm', save), button('取消', 'btn-ghost btn-sm', cancel));
      name.replaceChildren(input);
      input.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Enter') save();
        if (event.key === 'Escape') cancel();
      };
      input.focus();
      input.setSelectionRange(0, doc.name.replace(/\.pdf$/i, '').length);
    }

    async function apply(isQuick) {
      if (busy || !editor) return;
      const progress = progressCard();
      resultBox.replaceChildren(progress.el);
      busy = true;
      workspace.inert = true;
      updateActions();
      const docs = panel.docs();
      const raster = imageOnly._input.checked;
      const artifacts = [];
      const errors = [];
      const used = new Set();
      try {
        const spec = isQuick ? quick.getSpec() : editor.getSpec();
        const form = [...captureFormSnapshot(options), ...captureFormSnapshot(quick.grid)];
        const variables = docs.map(doc => editor.getVars(doc));
        for (const [index, doc] of docs.entries()) {
          const stage = `${index + 1}/${docs.length} · ${doc.name}`;
          progress.set(index / docs.length * 100, `正在添加水印 · ${stage}`);
          try {
            const artifact = await applyWatermarkMain({ doc, spec, vars: variables[index], used });
            if (raster) {
              artifact.bytes = await rasterizeWatermark(artifact.bytes, ({ done, total, stage: message }) => {
                progress.set((index + done / total) / docs.length * 100, `${message} · ${stage}`);
              });
            }
            artifacts.push(artifact);
          } catch (error) {
            errors.push(`${doc.name} · ${error.message}`);
          }
        }
        if (!artifacts.length) throw new Error(errors.join('\n'));
        const batch = docs.length > 1;
        addResultArtifacts(artifacts, { autoDownload: !batch });
        const result = showResults(artifacts, raster, isQuick, errors);
        resultBox.replaceChildren(result);
        if (batch && mode.value !== 'manual') await downloadBatch(artifacts, mode.value);
        const inputs = [...docs];
        const layers = spec.layers.map(({ imageBytes, ...layer }) => {
          if (imageBytes) {
            layer.imageInput = inputs.length;
            const file = new File([imageBytes], layer.imageName, { type: layer.imageMime });
            inputs.push({ id: `image-${inputs.length}`, name: file.name, type: file.type, size: file.size, file });
          }
          return layer;
        });
        const record = await recordTaskOrButton({
          tool: 'watermark', toolName: '添加水印', docs: inputs, docNames: docs.map(doc => doc.name),
          options: { fullscreen: isQuick, imageOnly: raster, layers, variables, pdfCount: docs.length },
          arts: artifacts, form, warnings: errors,
        });
        result.firstChild.append(record || recordNote());
      } catch (error) {
        progress.set(0, '未生成文件');
        progress.error(error.message);
      } finally {
        busy = false;
        workspace.inert = false;
        updateActions();
        resultBox.scrollIntoView({ block: 'nearest' });
      }
    }
  },
});
