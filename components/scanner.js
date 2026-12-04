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
 * Start the back camera in `video` and call onCode(text) for every barcode or QR code it reads. Resolves to an object
 * { stop, torch } (torch is a function only when the phone has a light the browser can switch). Rejects with the
 * browser's error (NotAllowedError when camera access is refused).
 * Phones: asks for the back camera at HD size with continuous focus, so small barcodes on boxes read from 10-20 cm.
 */
export async function startCamera(video, onCode) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('No camera API'), { name: 'NoCamera' });
  const constraints = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  video.srcObject = stream;
  try { await video.play(); } catch { /* autoplay already started it */ }
  const track = stream.getVideoTracks()[0];
  let read;   // one frame -> code text or ''
  if ('BarcodeDetector' in window) {
    let formats;
    try { formats = await window.BarcodeDetector.getSupportedFormats(); } catch { formats = undefined; }
    const det = formats && formats.length ? new window.BarcodeDetector({ formats }) : new window.BarcodeDetector();
    read = async () => { const found = await det.detect(video); return found[0] ? found[0].rawValue : ''; };
  } else {
    // ZXing on a canvas copy of the frame (iPhone, desktop). The middle of the picture is read, scaled to at most
    // 800 pixels wide, which keeps each attempt fast on a phone.
    let ZXing;
    try { ZXing = await loadZxing(); } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }
    const hints = new Map(); hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    const reader = new ZXing.MultiFormatReader(); reader.setHints(hints);
    const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
    read = async () => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return '';
      const cw = Math.round(vw * 0.9), ch = Math.round(vh * 0.8), scale = Math.min(1, 800 / cw);
      canvas.width = Math.round(cw * scale); canvas.height = Math.round(ch * scale);
      g.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
      try {
        return reader.decodeWithState(new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(canvas)))).getText();
      } catch { return ''; }   // nothing readable in this frame
    };
  }
  let on = true;
  const tick = async () => {
    if (!on) return;
    try { const code = await read(); if (code && on) onCode(code); } catch { /* frame not ready */ }
    setTimeout(tick, 120);
  };
  tick();
  const stopFn = () => { on = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  // Continuous focus where the phone allows it (Android Chrome); iPhone focuses by itself.
  try { if (track && track.getCapabilities && (track.getCapabilities().focusMode || []).includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* not supported */ }
  let torch = null;
  try {
    if (track && track.getCapabilities && track.getCapabilities().torch) {
      let lit = false;
      torch = async () => { lit = !lit; await track.applyConstraints({ advanced: [{ torch: lit }] }); return lit; };
    }
  } catch { /* no light */ }
  return { stop: stopFn, torch };
}

/** Message for a camera that would not start. */
export function cameraError(e) {
  if (e && e.name === 'NoCamera') return 'This browser cannot use the camera here. Use a handheld scanner or type the code.';
  if (e && e.name === 'NotAllowedError') return 'Camera access was refused. Allow the camera for this site in the phone or browser settings, then try again.';
  if (e && e.name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.';
  return 'The camera could not be started. Use a handheld scanner or type the code.';
}

/**
 * Ignores the same code read again within `ms` while it stays in view, so one item held in front of the camera
 * counts once. Move it away (or show the next item) to count again.
 */
export function repeatGuard(ms = 1500) {
  let last = { code: '', at: 0 };
  return (code) => {
    const now = Date.now();
    if (code === last.code && now - last.at < ms) { last.at = now; return false; }
    last = { code, at: now };
    return true;
  };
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
  let stopCam = null;
  const fresh = repeatGuard();

  const emit = (raw, fromCamera) => {
    const code = String(raw || '').trim();
    if (!code) return;
    if (fromCamera && !fresh(code)) return;
    onCode(code);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); emit(input.value, false); input.value = ''; } });

  async function startCam() {
    camBox.hidden = false; camBtn.replaceChildren(icon('x-lg', 'me-1'), 'Stop camera'); mount(status, 'Starting the camera…');
    try {
      const cam = await startCamera(video, (c) => emit(c, true));
      stopCam = cam.stop;
      mount(status, 'Point the camera at a barcode. Each item is counted once; scan the next item to continue.');
    } catch (e) {
      stop();
      mount(status, cameraError(e));
    }
  }
  function stop() {
    if (stopCam) { try { stopCam(); } catch { /* already stopped */ } stopCam = null; }
    camBox.hidden = true; camBtn.replaceChildren(icon('camera', 'me-1'), 'Camera');
  }
  camBtn.addEventListener('click', () => (stopCam || !camBox.hidden ? (stop(), mount(status, null)) : startCam()));

  const node = h('div', { class: 'scan-panel' },
    h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, icon('upc-scan')), input, camBtn), status, camBox);
  // Turn the camera off when the panel leaves the page (dialog closed, screen changed).
  let seen = false;
  const watch = setInterval(() => { if (node.isConnected) seen = true; else if (seen) { stop(); clearInterval(watch); } }, 1000);
  node.focusInput = () => input.focus();
  node.stop = stop;
  return node;
}
