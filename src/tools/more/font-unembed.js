// 移除字体嵌入限制（更多）：TTF/OTF/WOFF 的 OS/2.fsType → 0，可选输出「改名版」与原字体并存。
// 字节手术在主线程完成（core/fontpatch.js，MB 级 O(n)，与 hash-calc/convert 同类）；
// zip 内 GBK 文件名自动修复；默认文件名/后缀格式与 问题文件/remove_font_embed_restrict.py 一致，UI 可自定义。
import { registerTool } from '../core.js';
import { inputPanel } from '../../components/input.js';
import { field, checkbox, textInput, button } from '../../components/ui.js';
import { paramsCard, resultCard, runWithProgress } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import {
  patchFont, sniffFont, extractZipFonts, splitStem,
  DEFAULT_RENAME, DEFAULT_FILE_SUFFIX,
} from '../../core/fontpatch.js';

const MIME = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff' };

registerTool({
  id: 'font-unembed',
  name: '移除字体嵌入限制',
  group: 'm-util',
  desc: '解除 TTF/OTF/WOFF 字体的嵌入限制（fsType→0），可选输出改名版与原字体并存',
  accepts: 'font',
  multiple: false,
  defaultFav: true,
  render(container) {
    const state = { docs: [] };

    const panel = inputPanel({
      multiple: true,
      accept: '.ttf,.otf,.woff,.zip',
      acceptTest: /\.(ttf|otf|woff|zip)$/i,
      acceptHint: '可多选 .ttf / .otf / .woff 字体或 .zip 压缩包（zip 内字体自动解出，GBK 文件名自动修复）',
      onAdd() {
        state.docs = panel.docs();
        goBtn.disabled = !state.docs.length;
      },
      onRemove() {
        state.docs = panel.docs();
        goBtn.disabled = !state.docs.length;
      },
    });

    const { card, body } = paramsCard();

    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = '把字体 OS/2 表的 fsType 嵌入许可位置 0（如「受限嵌入」→「可安装嵌入」），解除后字体可正常嵌入 PDF/Office 文档。默认输出两个版本：仅解锁版保持原字体名；改名版给字体名加后缀，可与原字体安装并存。全部处理在本地浏览器完成。';
    body.appendChild(note);

    const outBox = document.createElement('div');
    outBox.className = 'field';
    const outLabel = document.createElement('label');
    outLabel.textContent = '输出版本';
    outBox.appendChild(outLabel);
    const ckPlain = checkbox('无嵌入限制版（仅解锁，不改名）', true);
    ckPlain._input.setAttribute('data-fu-plain', '');
    const ckRenamed = checkbox('改名版（解锁 + 字体名加后缀，可与原字体并存）', true);
    ckRenamed._input.setAttribute('data-fu-renamed', '');
    outBox.append(ckPlain, ckRenamed);
    body.appendChild(outBox);

    const sfxPlain = textInput(DEFAULT_FILE_SUFFIX.plain);
    sfxPlain.setAttribute('data-fu-sfx-plain', '');
    body.appendChild(field('文件名后缀 · 无嵌入限制版', sfxPlain, '输出文件名 = 原名 + 后缀 + 原扩展名'));

    const sfxRenamed = textInput(DEFAULT_FILE_SUFFIX.renamed);
    sfxRenamed.setAttribute('data-fu-sfx-renamed', '');
    body.appendChild(field('文件名后缀 · 改名版', sfxRenamed));

    const sfxZh = textInput(DEFAULT_RENAME.zhSuffix);
    sfxZh.setAttribute('data-fu-sfx-zh', '');
    body.appendChild(field('字体名后缀 · 中文记录', sfxZh, '写入 name 表中文（zh-CN）家族名，如「方正小标宋简体-无嵌入限制版本」'));

    const sfxEn = textInput(DEFAULT_RENAME.enSuffix);
    sfxEn.setAttribute('data-fu-sfx-en', '');
    body.appendChild(field('字体名后缀 · 英文记录', sfxEn, '同时生成 PostScript 名（空格替换为连字符）'));

    const goBtn = button('开始解锁', 'btn-primary', () => exec());
    goBtn.style.cssText = 'width:100%;margin-top:14px';
    goBtn.disabled = true;

    const resultBox = document.createElement('div');
    container.append(panel.el, card, goBtn, resultBox);

    const exec = runWithProgress(resultBox, async (setP) => {
      const docs = [...state.docs];
      if (!docs.length) throw new Error('请先选择字体文件或压缩包');
      const wantPlain = ckPlain._input.checked;
      const wantRenamed = ckRenamed._input.checked;
      if (!wantPlain && !wantRenamed) throw new Error('请至少选择一种输出版本');

      const fileSfxPlain = sfxPlain.value;
      const fileSfxRenamed = sfxRenamed.value;
      const rename = {
        zhSuffix: sfxZh.value.trim(),
        enSuffix: sfxEn.value.trim(),
      };

      // 展开 zip / 收集字体条目
      const warnings = [];
      const entries = [];
      for (const doc of docs) {
        const buf = new Uint8Array(await doc.file.arrayBuffer());
        if (/\.zip$/i.test(doc.name)) {
          let fonts;
          try {
            fonts = extractZipFonts(buf);
          } catch (e) {
            warnings.push(`${doc.name}：${e.message}`);
            continue;
          }
          if (!fonts.length) { warnings.push(`${doc.name}：压缩包内没有 TTF/OTF/WOFF 字体文件`); continue; }
          entries.push(...fonts);
        } else {
          const { stem, ext } = splitStem(doc.name);
          entries.push({ name: doc.name, stem, ext, data: buf });
        }
      }
      if (!entries.length) throw new Error(warnings.join('；') || '没有可处理的字体文件');

      const arts = [];
      let fsTypes = new Set();
      for (let i = 0; i < entries.length; i++) {
        const ent = entries[i];
        setP((i / entries.length) * 95, `处理 ${ent.name}（${i + 1}/${entries.length}）`);
        const kind = sniffFont(ent.data);
        if (kind === 'ttc' || kind === 'woff2' || kind === 'unknown') {
          warnings.push(`${ent.name}：暂不支持该格式（需要 TTF/OTF/WOFF）`);
          continue;
        }
        try {
          if (wantPlain) {
            const plain = patchFont(ent.data, { rename: null });
            fsTypes.add(plain.info.oldFsType);
            arts.push({ name: `${ent.stem}${fileSfxPlain}${ent.ext}`, mime: MIME[ent.ext] || 'font/ttf', bytes: plain.bytes });
          }
          if (wantRenamed) {
            const ren = patchFont(ent.data, { rename });
            fsTypes.add(ren.info.oldFsType);
            arts.push({ name: `${ent.stem}${fileSfxRenamed}${ent.ext}`, mime: MIME[ent.ext] || 'font/ttf', bytes: ren.bytes });
          }
        } catch (e) {
          warnings.push(`${ent.name}：${e.message}`);
        }
      }
      if (!arts.length) throw new Error(warnings.join('；') || '处理失败：没有生成任何产物');

      const folderStem = entries.length > 1 ? `${entries.length} 个字体` : entries[0].stem;
      addResultArtifacts(arts, { folder: `字体嵌入解锁 · ${folderStem}` });
      resultBox.appendChild(resultCard({
        arts,
        summary: { 字体: entries.length, 解锁: arts.length, fsType: `${[...fsTypes].join('/')} → 0` },
        toolId: 'font-unembed', toolName: '移除字体嵌入限制',
        docNames: docs.map((d) => d.name),
        options: {
          plain: wantPlain, renamed: wantRenamed,
          fileSuffixPlain: fileSfxPlain, fileSuffixRenamed: fileSfxRenamed,
          zhSuffix: rename.zhSuffix, enSuffix: rename.enSuffix,
        },
        inputs: docs, // 完整 doc 对象（resolveInputs 按 id 去重并采集字节）
        warnings,
        extraNote: '改名版已同步修改 family / full / uniqueID / PostScript 等名称记录，可与原字体安装并存、互不覆盖。',
      }));
      return { artifacts: arts };
    });
  },
});
