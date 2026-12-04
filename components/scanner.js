// Barcode scanning: a handheld USB/Bluetooth scanner (it types the code and presses Enter) or the device camera.
// The camera uses the browser's own BarcodeDetector where it exists (Chrome on Android) and the bundled ZXing reader
// elsewhere (iPhone, desktop). The camera needs the site to be served over HTTPS, as GitHub Pages is.
import { h, icon, mount } from '../js/ui.js';

let zxingLoading;
function loadZxing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  zxingLoading = zxingLoading || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/zxing.min.js', import.meta.url).href;
    s.onload = () => res(window.ZXing); s.onerror = () => { zxingLoading = null; rej(new Error('The scanner could not be loaded.')); };
    document.head.appendChild(s);
  });
  return zxingLoading;
}

let audio;
/** Short beep: high for a good scan, low for a problem. */
export function beep(ok = true) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = ok ? 1200 : 300; g.gain.value = 0.08;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + (ok ? 0.08 : 0.25));
  } catch { /* no sound available */ }
  if (navigator.vibrate) navigator.vibrate(ok ? 40 : [80, 60, 80]);
}

/**
 * Scan box. onCode(code) is called once per scan. The camera ignores the same code for 1.5 seconds so one item held in
 * front of it is counted once; move it away and back (or scan the next one) to count again.
 */
export function scanPanel({ onCode, placeholder = 'Scan or type a barcode / item code, then Enter' }) {
  const input = h('input', { class: 'form-control', type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder, 'aria-label': 'Barcode or item code' });
  const camBtn = h('button', { type: 'button', class: 'btn btn-outline-primary' }, icon('camera', 'me-1'), 'Camera');
  const camBox = h('div', { class: 'scan-camera', hidden: true });
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const status = h('div', { class: 'small text-muted mt-1' });
  camBox.append(video, h('div', { class: 'scan-frame', 'aria-hidden': 'true' }));
  let stopCam = null, last = { code: '', at: 0 };

  const emit = (raw, fromCamera) => {
    const code = String(raw || '').trim();
    if (!code) return;
    const now = Date.now();
    if (fromCamera && code === last.code && now - last.at < 1500) { last.at = now; return; }
    last = { code, at: now };
    onCode(code);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); emit(input.value, false); input.value = ''; } });

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { mount(status, 'This browser cannot use the camera here. Use a handheld scanner or type the code.'); return; }
    camBox.hidden = false; camBtn.replaceChildren(icon('x-lg', 'me-1'), 'Stop camera'); mount(status, 'Starting the camera…');
    try {
      if ('BarcodeDetector' in window) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = stream; await video.play();
        const det = new window.BarcodeDetector();
        let on = true;
        const tick = async () => {
          if (!on) return;
          try { const found = await det.detect(video); if (found[0]) emit(found[0].rawValue, true); } catch { /* frame not ready */ }
          setTimeout(tick, 150);
        };
        tick();
        stopCam = () => { on = false; stream.getTracks().forEach(t => t.stop()); };
      } else {
        const ZXing = await loadZxing();
        const reader = new ZXing.BrowserMultiFormatReader();
        await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (result) => { if (result) emit(result.getText(), true); });
        stopCam = () => reader.reset();
      }
      mount(status, 'Point the camera at a barcode. Each item is counted once; scan the next item to continue.');
    } catch (e) {
      stop();
      mount(status, e && e.name === 'NotAllowedError' ? 'Camera access was refused. Allow the camera for this site in the browser settings.' : 'The camera could not be started. Use a handheld scanner or type the code.');
    }
  }
  function stop() {
    if (stopCam) { try { stopCam(); } catch { /* already stopped */ } stopCam = null; }
    camBox.hidden = true; camBtn.replaceChildren(icon('camera', 'me-1'), 'Camera');
  }
  camBtn.addEventListener('click', () => (stopCam || !camBox.hidden ? (stop(), mount(status, null)) : startCamera()));

  const node = h('div', { class: 'scan-panel' },
    h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, icon('upc-scan')), input, camBtn), status, camBox);
  // Turn the camera off when the panel leaves the page (dialog closed, screen changed).
  let seen = false;
  const watch = setInterval(() => { if (node.isConnected) seen = true; else if (seen) { stop(); clearInterval(watch); } }, 1000);
  node.focusInput = () => input.focus();
  node.stop = stop;
  return node;
}
