// 生成二维码（更多 · 对齐 PDF24 qr-code-generator）：qrMatrix + qrToCanvasStyled
// 预览实时刷新 + PNG 下载；支持点阵/码眼样式、前景色（双色渐变）、背景色、中央 Logo。
import { registerTool } from '../core.js';
import { field, select, numberInput, textInput, checkbox, button, toast } from '../../components/ui.js';
import { paramsCard, resultCard } from './common.js';
import { addResultArtifacts } from '../../core/tray.js';
import { qrMatrix, qrToCanvasStyled } from '../../core/qr.js';

function colorInput(value, dataAttr) {
  const i = document.createElement('input');
  i.type = 'color';
  i.value = value;
  i.setAttribute(dataAttr, '');
  return i;
}

registerTool({
  id: 'qrcode',
  name: '生成二维码',
  group: 'm-util',
  desc: '文本/网址生成二维码 PNG（样式/彩色/Logo 可选，也能嵌入 PDF）',
  accepts: 'pdf',
  multiple: false,
  defaultFav: true,
  render(container) {
    const state = { logo: null }; // logo: ImageBitmap（当前预览用中央图标）

    const { card, body } = paramsCard();

    const txtInp = textInput('', '输入文字、网址或任意内容');
    txtInp.setAttribute('data-qr-text', '');
    body.appendChild(field('内容', txtInp));

    const ecSel = select([
      { value: 'L', label: 'L（容错 7%，容量最大）' },
      { value: 'M', label: 'M（容错 15%，推荐）' },
      { value: 'Q', label: 'Q（容错 25%）' },
      { value: 'H', label: 'H（容错 30%）' },
    ], 'M');
    body.appendChild(field('纠错级别', ecSel, '嵌入中央 Logo 时建议选 H，防止遮盖导致无法识别'));

    const scaleInp = numberInput(8, { min: 4, max: 16, step: 1 });
    body.appendChild(field('缩放（像素/模块）', scaleInp, '越大图片越清晰，4-16'));

    const dotSel = select([
      { value: 'square', label: '方块' },
      { value: 'rounded', label: '圆角' },
      { value: 'dot', label: '圆点' },
    ], 'square');
    dotSel.setAttribute('data-qr-dot', '');
    body.appendChild(field('点阵样式', dotSel));

    const eyeSel = select([
      { value: 'square', label: '方形' },
      { value: 'rounded', label: '圆角' },
      { value: 'circle', label: '圆形' },
    ], 'square');
    eyeSel.setAttribute('data-qr-eye', '');
    body.appendChild(field('码眼样式', eyeSel));

    const fgInp = colorInput('#000000', 'data-qr-fg');
    const fg2Inp = colorInput('#0ca678', 'data-qr-fg2');
    const bgInp = colorInput('#ffffff', 'data-qr-bg');
    const colorRow = document.createElement('div');
    colorRow.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    colorRow.append(field('前景色', fgInp), field('渐变第二色', fg2Inp), field('背景色', bgInp));
    body.appendChild(colorRow);

    const gradChk = checkbox('启用双色渐变（前景色 → 渐变第二色，左上到右下）', false);
    gradChk.querySelector('input').setAttribute('data-qr-gradient', '');
    body.appendChild(gradChk);

    const logoInp = document.createElement('input');
    logoInp.type = 'file';
    logoInp.accept = 'image/*';
    logoInp.setAttribute('data-qr-logo', '');
    const logoClear = button('移除 Logo', 'btn-outline btn-sm', async () => {
      state.logo?.close?.();
      state.logo = null;
      logoInp.value = '';
      logoClear.style.display = 'none';
      renderPreview();
    });
    logoClear.style.display = 'none'; // 无 Logo 时隐藏
    const logoOps = document.createElement('div');
    logoOps.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
    logoOps.append(logoInp, logoClear);
    body.appendChild(field('中央 Logo（可选）', logoOps, 'Logo 居中留白嵌入；建议纠错级别选 H，占比不超过 30%'));

    const logoScaleInp = numberInput(22, { min: 10, max: 30, step: 1 });
    body.appendChild(field('Logo 占比（%）', logoScaleInp));

    const genBtn = button('生成二维码', 'btn-primary', () => generate());
    genBtn.style.cssText = 'width:100%;margin-top:14px';
    genBtn.disabled = true;
    txtInp.addEventListener('input', () => { genBtn.disabled = !txtInp.value.trim(); });

    const preview = document.createElement('div');
    preview.setAttribute('data-qr-preview', '');
    preview.style.cssText = 'display:flex;justify-content:center;padding:12px;margin-top:14px';
    const resultBox = document.createElement('div');

    container.append(card, genBtn, preview, resultBox);

    function styleOptions() {
      return {
        moduleStyle: dotSel.value,
        eyeStyle: eyeSel.value,
        dark: fgInp.value,
        dark2: gradChk.querySelector('input').checked ? fg2Inp.value : '',
        light: bgInp.value,
        logo: state.logo,
        logoScale: Math.min(30, Math.max(10, Number(logoScaleInp.value) || 22)) / 100,
      };
    }

    /** 实时预览：任意参数变化即重画（只更新预览区，产物仍由「生成二维码」按钮入库） */
    function renderPreview() {
      const text = txtInp.value.trim();
      if (!text) { preview.replaceChildren(); return; }
      try {
        const matrix = qrMatrix(text, ecSel.value);
        const canvas = qrToCanvasStyled(matrix, { scale: Math.min(16, Math.max(4, Math.round(Number(scaleInp.value) || 8))), ...styleOptions() });
        canvas.style.cssText = 'max-width:260px;max-height:260px;width:auto;height:auto;border:1px solid var(--border);border-radius:8px';
        preview.replaceChildren(canvas);
      } catch (e) {
        const hint = document.createElement('div');
        hint.className = 'hint';
        hint.textContent = e.message || '生成失败';
        preview.replaceChildren(hint);
      }
    }

    // 参数联动（内容/样式/颜色/Logo 任意变化 → 预览实时更新）
    for (const el of [txtInp, ecSel, dotSel, eyeSel, scaleInp, fgInp, fg2Inp, bgInp, logoScaleInp]) {
      el.addEventListener('input', renderPreview);
      el.addEventListener('change', renderPreview);
    }
    gradChk.querySelector('input').addEventListener('change', renderPreview);
    logoInp.addEventListener('change', async () => {
      const f = logoInp.files?.[0];
      state.logo?.close?.();
      state.logo = null;
      if (f) {
        try {
          state.logo = await createImageBitmap(f);
        } catch {
          toast('无法读取该图片，请换一张（PNG/JPG/WebP）', 'error');
          logoInp.value = '';
        }
      }
      logoClear.style.display = state.logo ? '' : 'none';
      renderPreview();
    });

    async function generate() {
      const text = txtInp.value.trim();
      if (!text) { toast('请输入内容', 'error'); return; }
      const scale = Math.min(16, Math.max(4, Math.round(Number(scaleInp.value) || 8)));
      try {
        const matrix = qrMatrix(text, ecSel.value);
        const canvas = qrToCanvasStyled(matrix, { scale, ...styleOptions() });
        canvas.style.cssText = 'max-width:260px;max-height:260px;width:auto;height:auto;border:1px solid var(--border);border-radius:8px';
        preview.replaceChildren(canvas);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        const art = {
          name: '二维码.png',
          mime: 'image/png',
          bytes: new Uint8Array(await blob.arrayBuffer()),
        };
        addResultArtifacts([art]); // 本地构建的图片产物入暂存区
        const st = styleOptions();
        resultBox.replaceChildren(resultCard({
          arts: [art],
          summary: { 版本: matrix.version, 纠错: ecSel.value },
          toolId: 'qrcode', toolName: '生成二维码',
          docNames: [],
          options: {
            ecLevel: ecSel.value, scale,
            moduleStyle: st.moduleStyle, eyeStyle: st.eyeStyle,
            foreground: st.dark, foreground2: st.dark2 || null,
            background: st.light,
            gradient: Boolean(st.dark2), logo: state.logo ? Math.round(st.logoScale * 100) : 0,
          },
        }));
      } catch (e) {
        preview.replaceChildren();
        resultBox.replaceChildren();
        toast(e.message || '生成失败', 'error', 5000);
      }
    }
  },
});
