// 识别二维码（更多 · 与「生成二维码」配对）：jsQR 纯本地解码，全程无网络。
// 两种模式：图片识别（选图/拖入即时解码，保留手动按钮）/ 摄像头识别（getUserMedia 取流逐帧解码，
// 同内容去重；离开工具页自动释放所有 track，防止摄像头泄漏）。
import { registerTool } from '../core.js';
import jsQR from 'jsqr';
import { inputPanel } from '../../components/input.js';
import { button, toast, select, field } from '../../components/ui.js';
import { paramsCard } from './common.js';
import { recordTaskOrButton, recordNote, capturePageForm } from '../../core/tasklog.js';

const MAX_SIDE = 1600; // 图片解码前等比缩放的最大边长，防超大图卡顿
const CAM_MAX_SIDE = 640; // 摄像头逐帧解码的最大边长（性能）

async function decodeQrFromDoc(doc) {
  let bmp;
  try {
    bmp = await createImageBitmap(doc.file);
  } catch {
    throw new Error('浏览器无法解码该图片');
  }
  let canvas;
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  } finally {
    bmp.close();
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  if (!code) throw new Error('未在图片中找到二维码');
  return code.data || '';
}

registerTool({
  id: 'qrcode-scan',
  name: '识别二维码',
  group: 'm-util',
  desc: '从图片或摄像头实时识别二维码内容，纯本地解码，支持批量',
  accepts: 'pdf',
  multiple: false,
  defaultFav: true,
  render(container) {
    const state = {
      docs: [],
      mode: 'image',
      stream: null, // MediaStream（摄像头模式）
      raf: 0,
      running: false, // 摄像头解码循环开关
      seen: new Set(), // 摄像头模式同内容去重
    };

    const note = document.createElement('div');
    note.className = 'note';
    note.style.marginBottom = '12px';
    note.textContent = '图片选入即自动识别；也可切换摄像头模式实时扫码。全部解码在本机浏览器完成，不联网。';

    const { card, body } = paramsCard();

    // ---- 模式切换 ----
    const modeSel = select([
      { value: 'image', label: '图片识别（选图即时解码）' },
      { value: 'camera', label: '摄像头识别（实时取景扫码）' },
    ], 'image');
    modeSel.setAttribute('data-qr-scan-mode', '');
    body.appendChild(field('识别方式', modeSel));

    // ---- 图片识别区（现状能力 + 实时化）----
    const imgSec = document.createElement('div');
    const panel = inputPanel({
      multiple: true,
      accept: 'image/png,image/jpeg,image/webp,image/bmp,image/gif,.png,.jpg,.jpeg,.webp,.bmp,.gif',
      acceptTest: /\.(png|jpe?g|webp|bmp|gif)$/i,
      acceptHint: '可多选含二维码的图片，全部在本地解码，不联网',
      onAdd() {
        state.docs = panel.docs();
        goBtn.disabled = !state.docs.length;
        if (state.mode === 'image' && state.docs.length) exec().catch(() => { /* 单图失败已在结果区展示 */ });
      },
      onRemove() { state.docs = panel.docs(); goBtn.disabled = !state.docs.length; },
    });
    imgSec.appendChild(panel.el);

    const goBtn = button('开始识别', 'btn-primary', () => exec());
    goBtn.style.cssText = 'width:100%;margin-top:14px';
    goBtn.disabled = true;
    imgSec.appendChild(goBtn);
    body.appendChild(imgSec);

    // ---- 摄像头识别区 ----
    const camSec = document.createElement('div');
    camSec.style.display = 'none';
    const video = document.createElement('video');
    video.setAttribute('data-qr-scan-video', '');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.style.cssText = 'width:100%;max-width:480px;aspect-ratio:4/3;object-fit:contain;background:#111;border-radius:8px;display:block';
    camSec.appendChild(video);

    const camOps = document.createElement('div');
    camOps.style.cssText = 'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap';
    const openBtn = button('打开摄像头', 'btn-primary', () => startCamera());
    const stopBtn = button('关闭摄像头', 'btn-outline', () => stopCamera());
    stopBtn.disabled = true;
    camOps.append(openBtn, stopBtn);
    camSec.appendChild(camOps);

    const camHint = document.createElement('div');
    camHint.className = 'hint';
    camHint.style.marginTop = '8px';
    camHint.textContent = '识别到的内容会实时加入下方结果列表，同一内容只记录一次；离开本页会自动关闭摄像头。';
    camSec.appendChild(camHint);

    const camAlert = document.createElement('div');
    camAlert.setAttribute('data-qr-scan-error', '');
    camAlert.className = 'alert alert-error';
    camAlert.style.cssText = 'margin-top:8px;display:none';
    camSec.appendChild(camAlert);
    body.appendChild(camSec);

    // ---- 结果区 ----
    const resultBox = document.createElement('div');
    container.append(note, card, resultBox);

    function showCamError(msg) {
      camAlert.textContent = msg;
      camAlert.style.display = 'block';
      toast(msg, 'error', 5000);
    }

    function setMode(m) {
      state.mode = m;
      imgSec.style.display = m === 'image' ? '' : 'none';
      camSec.style.display = m === 'camera' ? '' : 'none';
      if (m !== 'camera') stopCamera(); // 切走即释放摄像头
      camAlert.style.display = 'none';
    }
    modeSel.addEventListener('change', () => setMode(modeSel.value));

    function resultRow(text) {
      const line = document.createElement('div');
      line.className = 'result-artifact';
      const info = document.createElement('div');
      info.className = 'ra-info';
      const nm = document.createElement('div');
      nm.className = 'ra-name';
      nm.style.wordBreak = 'break-all';
      nm.textContent = text;
      info.appendChild(nm);
      line.appendChild(info);
      const right = document.createElement('div');
      right.style.cssText = 'display:flex;gap:6px;flex-shrink:0';
      right.appendChild(button('复制', 'btn-outline btn-sm', async () => {
        try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); }
        catch { toast('复制失败，请手动选择文本复制', 'error'); }
      }));
      if (/^https?:\/\//i.test(text)) {
        right.appendChild(button('打开链接', 'btn-outline btn-sm', () => {
          window.open(text, '_blank', 'noopener');
        }));
      }
      line.appendChild(right);
      return line;
    }

    // ---- 摄像头 ----
    const camCanvas = document.createElement('canvas');
    const camCtx = camCanvas.getContext('2d', { willReadFrequently: true });

    let camList = null; // 摄像头结果列表（懒建，跨帧持续追加）
    function camResultsList() {
      if (camList) return camList;
      const head = document.createElement('div');
      head.className = 'hint';
      head.textContent = '摄像头识别结果（实时追加）';
      resultBox.replaceChildren(head);
      camList = document.createElement('div');
      camList.style.marginTop = '4px';
      resultBox.appendChild(camList);
      return camList;
    }

    async function startCamera() {
      camAlert.style.display = 'none';
      if (!window.isSecureContext) {
        showCamError('摄像头功能需要安全上下文（HTTPS 或 localhost），当前页面环境不可用');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        showCamError('当前浏览器不支持摄像头访问（需 HTTPS 或 localhost）');
        return;
      }
      try {
        state.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (e) {
        if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
          showCamError('摄像头权限被拒绝：请在浏览器地址栏的权限设置中允许访问摄像头，然后重试');
        } else if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' || e?.name === 'DevicesNotFoundError') {
          showCamError('未找到可用的摄像头设备');
        } else {
          showCamError(`无法打开摄像头：${e?.name || ''} ${e?.message || ''}`.trim());
        }
        return;
      }
      video.srcObject = state.stream;
      try { await video.play(); } catch { /* 自动播放失败时用户可点击画面 */ }
      state.seen.clear();
      state.running = true;
      openBtn.disabled = true;
      stopBtn.disabled = false;
      state.raf = requestAnimationFrame(tick);
    }

    function tick() {
      if (!state.running) return;
      state.raf = requestAnimationFrame(tick);
      if (!video.videoWidth || !video.videoHeight) return;
      const k = Math.min(1, CAM_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.max(1, Math.round(video.videoWidth * k));
      const h = Math.max(1, Math.round(video.videoHeight * k));
      if (camCanvas.width !== w || camCanvas.height !== h) {
        camCanvas.width = w;
        camCanvas.height = h;
      }
      camCtx.drawImage(video, 0, 0, w, h);
      const img = camCtx.getImageData(0, 0, w, h);
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
      if (code?.data && !state.seen.has(code.data)) {
        state.seen.add(code.data);
        const row = resultRow(code.data);
        row.setAttribute('data-qr-scan-result', '');
        camResultsList().appendChild(row);
        toast('识别到新内容，已加入结果列表');
      }
    }

    function stopCamera() {
      state.running = false;
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = 0;
      state.stream?.getTracks().forEach((t) => t.stop());
      state.stream = null;
      video.srcObject = null;
      openBtn.disabled = false;
      stopBtn.disabled = true;
    }

    // 离开工具页（renderApp 重建 #app）→ 释放摄像头，防泄漏
    const mo = new MutationObserver(() => {
      if (!container.isConnected) {
        stopCamera();
        mo.disconnect();
      }
    });
    const appEl = document.getElementById('app');
    if (appEl) mo.observe(appEl, { childList: true });
    window.addEventListener('pagehide', stopCamera, { once: true });

    // ---- 图片批量识别 ----
    let runSeq = 0; // 串行化：新一次识别开始后，在途旧任务直接作废（防自动+手动并发交错）
    async function exec() {
      const my = ++runSeq;
      const docs = [...state.docs];
      resultBox.replaceChildren();
      camList = null;
      if (!docs.length) { toast('请先选择图片', 'error'); return; }
      const cardOut = document.createElement('div');
      cardOut.className = 'card';
      const bodyOut = document.createElement('div');
      bodyOut.className = 'card-body';
      const list = document.createElement('div');
      list.style.marginTop = '4px';
      const texts = [];
      const fails = [];
      for (let i = 0; i < docs.length; i++) {
        const doc = docs[i];
        const head = document.createElement('div');
        head.className = 'hint';
        head.style.marginTop = i ? '10px' : '2px';
        head.textContent = `${doc.name}`;
        list.appendChild(head);
        try {
          const text = await decodeQrFromDoc(doc);
          if (my !== runSeq) return; // 已有更新的识别任务接手
          texts.push(text);
          list.appendChild(resultRow(text));
        } catch (e) {
          if (my !== runSeq) return;
          fails.push(`${doc.name}：${e.message}`);
          const err = document.createElement('div');
          err.className = 'alert alert-error';
          err.style.marginTop = '4px';
          err.textContent = e.message;
          list.appendChild(err);
        }
      }
      if (my !== runSeq) return;
      bodyOut.appendChild(list);
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;gap:8px;margin-top:12px;flex-wrap:wrap';
      if (texts.length && fails.length) {
        const noteEl = document.createElement('div');
        noteEl.className = 'note';
        noteEl.style.cssText = 'margin-top:8px;width:100%';
        noteEl.textContent = `其余 ${fails.length} 张图片未能识别`;
        bodyOut.appendChild(noteEl);
      }
      recordTaskOrButton({
        tool: 'qrcode-scan', toolName: '识别二维码',
        docNames: docs.map((d) => d.name),
        options: { 识别: texts.length, 失败: fails.length },
        docs,
        outputs: [],
        form: capturePageForm(),
      }).then((btn) => {
        if (btn) actions.appendChild(btn);
        else bodyOut.appendChild(recordNote());
      }).catch(() => { /* 记录失败不阻塞结果展示 */ });
      bodyOut.appendChild(actions);
      cardOut.appendChild(bodyOut);
      resultBox.appendChild(cardOut);
      if (!texts.length) toast('所有图片均未识别到二维码', 'error');
    }
  },
});
