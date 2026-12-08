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
 * Start the camera in `video` and call onCode(text) for every barcode or QR code it reads. Resolves to an object
 * { stop, torch, cameras, switchCamera } (torch is a function only when the device has a light the browser can switch;
 * switchCamera only when there is more than one camera). Rejects with the browser's error (NotAllowedError when camera
 * access is refused).
 *
 * v1.10.2 (JOBE: laptop cameras must read codes as well as phones, even a code passed quickly in front of the lens):
 * - asks for the sharpest picture the camera gives (up to Full HD, 30-60 frames a second, continuous focus/exposure);
 * - reads EVERY new frame, in two background workers so the screen never freezes;
 * - each frame is read a different way in turn: whole picture, zoomed-in centre (small or far codes), blur-tolerant,
 *   and light-on-dark codes; contrast is stretched first so dim laptop pictures still read;
 * - where the browser has its own BarcodeDetector (Android, Mac), it reads every frame as well.
 */
const CAMERA_KEY = 'bled.camera';
const MODES = [
  { mode: 'hybrid', crop: 1, max: 1280 },
  { mode: 'hybrid', crop: 0.55, max: 1000 },
  { mode: 'global', crop: 1, max: 960 },
  { mode: 'hybrid', crop: 0.8, max: 1100 },
  { mode: 'invert', crop: 1, max: 960 },
  { mode: 'global', crop: 0.55, max: 900 }
];

async function openStream(deviceId) {
  const video = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60, min: 15 } };
  if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: 'environment' };
  try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); }
  catch (e) {
    if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError') && deviceId) { try { localStorage.removeItem(CAMERA_KEY); } catch { /* */ } return navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
    if (e && e.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    throw e;
  }
}

async function tuneTrack(track) {
  if (!track || !track.getCapabilities) return;
  let caps = {};
  try { caps = track.getCapabilities() || {}; } catch { return; }
  const adv = {};
  if ((caps.focusMode || []).includes('continuous')) adv.focusMode = 'continuous';
  if ((caps.exposureMode || []).includes('continuous')) adv.exposureMode = 'continuous';
  if ((caps.whiteBalanceMode || []).includes('continuous')) adv.whiteBalanceMode = 'continuous';
  if (Object.keys(adv).length) { try { await track.applyConstraints({ advanced: [adv] }); } catch { /* not supported */ } }
}

export async function startCamera(video, onCode) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('No camera API'), { name: 'NoCamera' });
  let saved = null;
  try { saved = localStorage.getItem(CAMERA_KEY); } catch { /* private mode */ }
  let stream = await openStream(saved);
  video.srcObject = stream;
  try { await video.play(); } catch { /* autoplay already started it */ }
  let track = stream.getVideoTracks()[0];
  await tuneTrack(track);

  let on = true;
  const found = (code) => { if (code && on) onCode(code); };

  // Browser's own detector (fast, where it exists).
  let det = null;
  if ('BarcodeDetector' in window) {
    try { const formats = await window.BarcodeDetector.getSupportedFormats(); det = formats && formats.length ? new window.BarcodeDetector({ formats }) : new window.BarcodeDetector(); } catch { det = null; }
  }
  let detBusy = false;
  const runDetector = () => {
    if (!det || detBusy || !on) return;
    detBusy = true;
    det.detect(video).then(r => { if (r && r[0]) found(r[0].rawValue); }).catch(() => {}).finally(() => { detBusy = false; });
  };

  // ZXing in background workers, every frame, rotating the reading modes.
  const workers = [];
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  try {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./scan-worker.js', import.meta.url));
      w.busy = false;
      w.onmessage = (e) => { w.busy = false; found(e.data && e.data.text); };
      w.onerror = () => { w.busy = false; };
      workers.push(w);
    }
  } catch { /* no workers: the detector alone */ }
  if (!workers.length && !det) {
    stream.getTracks().forEach(t => t.stop());
    throw Object.assign(new Error('No scanner'), { name: 'NoCamera' });
  }
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  let modeIx = 0, jobId = 0;
  const feedWorkers = () => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;
    for (const w of workers) {
      if (w.busy) continue;
      const m = MODES[modeIx++ % MODES.length];
      const cw = Math.round(vw * m.crop), ch = Math.round(vh * m.crop);
      const scale = Math.min(m.crop < 1 ? 2 : 1, m.max / cw);
      const tw = Math.max(1, Math.round(cw * scale)), th = Math.max(1, Math.round(ch * scale));
      if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
      g.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, tw, th);
      const img = g.getImageData(0, 0, tw, th);
      w.busy = true;
      w.postMessage({ id: ++jobId, w: tw, h: th, buf: img.data.buffer, mode: m.mode }, [img.data.buffer]);
    }
  };

  let loop = 0;   // a new loop after switching camera; the old one ends by itself
  const onFrame = (id) => {
    if (!on || id !== loop) return;
    try { runDetector(); feedWorkers(); } catch { /* frame not ready */ }
    next(id);
  };
  const next = (id) => {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => onFrame(id));
    else setTimeout(() => onFrame(id), 33);
  };
  const schedule = () => { if (on) next(++loop); };
  schedule();

  const stopFn = () => {
    on = false;
    workers.forEach(w => { try { w.terminate(); } catch { /* */ } });
    stream.getTracks().forEach(t => t.stop());
    video.srcObject = null;
  };

  let torch = null;
  try {
    if (track && track.getCapabilities && track.getCapabilities().torch) {
      let lit = false;
      torch = async () => { lit = !lit; await track.applyConstraints({ advanced: [{ torch: lit }] }); return lit; };
    }
  } catch { /* no light */ }

  // More than one camera (laptop + USB camera, phone front/back): let the person switch; the choice is remembered.
  let cams = [];
  try { cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch { cams = []; }
  const switchCamera = cams.length > 1 ? async () => {
    const current = track && track.getSettings ? track.getSettings().deviceId : '';
    const ix = cams.findIndex(c => c.deviceId === current);
    const next = cams[(ix + 1) % cams.length];
    stream.getTracks().forEach(t => t.stop());
    stream = await openStream(next.deviceId);
    video.srcObject = stream;
    try { await video.play(); } catch { /* */ }
    track = stream.getVideoTracks()[0];
    await tuneTrack(track);
    try { localStorage.setItem(CAMERA_KEY, next.deviceId); } catch { /* */ }
    schedule();
    return next.label || 'Camera ' + ((ix + 1) % cams.length + 1);
  } : null;

  return { stop: stopFn, torch, cameras: cams.length, switchCamera };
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
      if (cam.switchCamera) camBox.appendChild(switchButton(cam, status));
      mount(status, 'Point the camera at a barcode. Each item is counted once; scan the next item to continue.');
    } catch (e) {
      stop();
      mount(status, cameraError(e));
    }
  }
  function stop() {
    if (stopCam) { try { stopCam(); } catch { /* already stopped */ } stopCam = null; }
    camBox.querySelectorAll('.scan-switch').forEach(b => b.remove());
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

/** "Switch camera" button over the picture (laptop with a USB camera, phone front/back). */
export function switchButton(cam, status) {
  const b = h('button', { type: 'button', class: 'btn btn-sm btn-light scan-switch', title: 'Switch camera', 'aria-label': 'Switch camera' }, icon('arrow-repeat', 'me-1'), 'Switch camera');
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { const name = await cam.switchCamera(); if (status) mount(status, 'Using ' + name + '.'); }
    catch { if (status) mount(status, 'That camera could not be started.'); }
    b.disabled = false;
  });
  return b;
}
