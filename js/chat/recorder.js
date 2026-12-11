// v1.12 Messages: voice messages and the in-app camera (like WhatsApp).
// The camera opens full screen inside B-LED, never the phone's camera app, so the browser is not closed and nobody is signed out.
import { h, icon, toast } from '../ui.js';
import { openLayer } from './layers.js';
import { fmtSeconds, cleanMime, PHOTO_MAX_PX } from './media.js';

const VIDEO_MAX_S = 60;
const VOICE_MAX_S = 15 * 60;

function pickType(list) { if (!window.MediaRecorder) return ''; return list.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || ''; }
function extFor(mime) { const m = cleanMime(mime); return m.includes('mp4') ? (m.startsWith('audio') ? 'm4a' : 'mp4') : m.includes('ogg') ? 'ogg' : m.includes('quicktime') ? 'mov' : 'webm'; }
function stamp() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
function micError(e) {
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'B-LED may not use the microphone. Allow it in the browser settings, then try again.';
  if (e && e.name === 'NotFoundError') return 'No microphone was found on this device.';
  return 'The microphone could not be started.';
}

/* ------------------------------------------------------------------ voice messages */
/**
 * Starts recording at once. ui: { onTick(seconds, level), onStop() }.
 * Returns { stop() → Promise<{ blob, name, duration, peaks }>, cancel() }.
 */
export async function startVoice(ui) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) throw new Error('Voice messages are not supported in this browser.');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { throw new Error(micError(e)); }
  const type = pickType(['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']);
  const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  const chunks = [], levels = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  let ctx = null, analyser = null, buf = null;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = ctx.createAnalyser(); analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    buf = new Uint8Array(analyser.fftSize);
  } catch { /* the wave line is optional */ }
  const started = performance.now();
  let stopped = false;
  const tick = setInterval(() => {
    let level = 0;
    if (analyser) { analyser.getByteTimeDomainData(buf); let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128)); level = Math.min(1, peak / 64); }
    levels.push(level);
    const s = (performance.now() - started) / 1000;
    ui.onTick && ui.onTick(s, level);
    if (s >= VOICE_MAX_S) ui.onStop && ui.onStop();
  }, 100);
  rec.start(250);
  const end = () => { clearInterval(tick); stream.getTracks().forEach(t => t.stop()); if (ctx) ctx.close().catch(() => {}); };
  return {
    stop: () => new Promise((resolve) => {
      if (stopped) return;
      stopped = true;
      const duration = (performance.now() - started) / 1000;
      rec.onstop = () => {
        end();
        const mime = cleanMime(rec.mimeType || type || 'audio/webm');
        const blob = new Blob(chunks, { type: mime });
        // 48 wave bars saved with the message so everyone sees the same line.
        const n = 48, peaks = [];
        for (let i = 0; i < n; i++) {
          const a = Math.floor(i * levels.length / n), b = Math.max(a + 1, Math.floor((i + 1) * levels.length / n));
          const seg = levels.slice(a, b); peaks.push(Math.round(15 + 85 * (seg.length ? Math.max(...seg) : 0)));
        }
        resolve({ blob, name: `Voice message ${stamp()}.${extFor(mime)}`, duration, peaks });
      };
      rec.stop();
    }),
    cancel: () => { if (stopped) return; stopped = true; rec.onstop = end; try { rec.stop(); } catch { end(); } }
  };
}

/* ------------------------------------------------------------------ in-app camera */
/**
 * openCamera({ onSend({ blob, name, kind, caption, width, height, duration }), onGallery() })
 * Tap the round button for a photo; hold it for a video (at most 1 minute).
 */
export function openCamera({ onSend, onGallery }) {
  let facing = 'environment', stream = null, track = null, torch = false, rec = null, recStart = 0, recTimer = null, holdTimer = null, shot = null, closed = false;
  const live = h('video', { class: 'cam-live', autoplay: true, playsinline: true, muted: true });
  live.muted = true;
  const reviewHolder = h('div', { style: 'display:contents' });
  const closeBtn = h('button', { class: 'cam-btn', 'aria-label': 'Close camera', title: 'Close' }, icon('x-lg'));
  const flashBtn = h('button', { class: 'cam-btn', 'aria-label': 'Flash', title: 'Flash', disabled: true }, icon('lightning-charge-fill'));
  const recBadge = h('span', { class: 'cam-rec', hidden: true }, h('span', { class: 'rec-dot' }), h('span', null, '0:00'));
  const top = h('div', { class: 'cam-top' }, closeBtn, recBadge, flashBtn);
  const ring = svgRing();
  const shutter = h('button', { class: 'cam-shutter', 'aria-label': 'Take a photo. Hold to record a video.' }, ring);
  const galleryBtn = h('button', { class: 'cam-btn', 'aria-label': 'Choose from gallery', title: 'Gallery' }, icon('images'));
  const switchBtn = h('button', { class: 'cam-btn', 'aria-label': 'Switch camera', title: 'Switch camera' }, icon('arrow-repeat'));
  const hint = h('div', { class: 'cam-hint' }, 'Tap for a photo, hold for a video');
  const controls = h('div', { class: 'cam-controls' }, galleryBtn, shutter, switchBtn);
  const bottom = h('div', { class: 'cam-bottom' }, hint, controls);
  const errorBox = h('div', { class: 'cam-error', hidden: true });
  const root = h('div', { class: 'cam', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Camera' }, live, reviewHolder, errorBox, top, bottom);
  document.body.appendChild(root);
  const layer = openLayer({ el: root, onClose: () => { closed = true; stopRecording(true); stopStream(); root.remove(); if (shot && shot.url) URL.revokeObjectURL(shot.url); } });
  closeBtn.addEventListener('click', () => layer.close());

  function stopStream() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; track = null; }
  async function start() {
    stopStream();
    errorBox.hidden = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return showError('The camera is not supported in this browser.');
    const video = { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } };
    try { stream = await navigator.mediaDevices.getUserMedia({ video, audio: true }); }
    catch (e) {
      try { stream = await navigator.mediaDevices.getUserMedia({ video }); }
      catch (e2) { return showError(e2 && e2.name === 'NotAllowedError' ? 'B-LED may not use the camera. Allow it in the browser settings, then try again.' : e2 && e2.name === 'NotFoundError' ? 'No camera was found on this device.' : 'The camera could not be started.'); }
    }
    if (closed) return stopStream();
    live.srcObject = stream;
    track = stream.getVideoTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    live.classList.toggle('mirror', (settings.facingMode || facing) === 'user');
    let caps = {};
    try { caps = track.getCapabilities ? track.getCapabilities() : {}; } catch { /* old browsers */ }
    flashBtn.disabled = !caps.torch;
    flashBtn.title = caps.torch ? 'Flash' : 'This camera has no flash';
    torch = false; flashBtn.classList.remove('on');
  }
  function showError(msg) {
    errorBox.replaceChildren(icon('camera-video-off', 'fs-1'), h('div', null, msg),
      h('div', { class: 'd-flex gap-2' }, h('button', { class: 'btn btn-light', onclick: start }, 'Try again'), h('button', { class: 'btn btn-outline-light', onclick: () => { layer.close(); onGallery && onGallery(); } }, 'Choose from gallery')));
    errorBox.hidden = false;
  }
  flashBtn.addEventListener('click', async () => {
    if (!track) return;
    try { torch = !torch; await track.applyConstraints({ advanced: [{ torch }] }); flashBtn.classList.toggle('on', torch); }
    catch { torch = false; flashBtn.classList.remove('on'); toast('The flash could not be turned on.', 'warning'); }
  });
  switchBtn.addEventListener('click', () => { facing = facing === 'environment' ? 'user' : 'environment'; start(); });
  galleryBtn.addEventListener('click', () => { layer.close(); onGallery && onGallery(); });

  // Tap = photo; hold = video.
  let pressed = false;
  shutter.addEventListener('pointerdown', (e) => {
    if (!stream || shot) return;
    e.preventDefault();
    pressed = true;
    try { shutter.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    holdTimer = setTimeout(() => { holdTimer = null; startRecording(); }, 350);
  });
  const release = () => {
    if (!pressed) return;
    pressed = false;
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; takePhoto(); }
    else if (rec) stopRecording();
  };
  shutter.addEventListener('pointerup', release);
  shutter.addEventListener('pointercancel', release);
  shutter.addEventListener('contextmenu', (e) => e.preventDefault());
  shutter.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); takePhoto(); } });

  async function takePhoto() {
    if (!stream || !live.videoWidth) return;
    const w = live.videoWidth, hgt = live.videoHeight, scale = Math.min(1, PHOTO_MAX_PX / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(hgt * scale);
    const g = c.getContext('2d');
    if (live.classList.contains('mirror')) { g.translate(c.width, 0); g.scale(-1, 1); }
    g.drawImage(live, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) return;
    review({ blob, kind: 'photo', name: `Photo ${stamp()}.jpg`, width: c.width, height: c.height });
  }

  function startRecording() {
    if (!window.MediaRecorder) { toast('Video recording is not supported in this browser. Tap for a photo.', 'warning'); return; }
    const type = pickType(['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm']);
    const chunks = [];
    try { rec = new MediaRecorder(stream, Object.assign({ videoBitsPerSecond: 1000000, audioBitsPerSecond: 64000 }, type ? { mimeType: type } : {})); }
    catch { toast('Video recording could not start.', 'warning'); rec = null; return; }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const r = rec; rec = null;
      if (r._discard || closed) return;
      const mime = cleanMime(r.mimeType || type || 'video/webm');
      const blob = new Blob(chunks, { type: mime });
      review({ blob, kind: 'video', name: `Video ${stamp()}.${extFor(mime)}`, duration: (performance.now() - recStart) / 1000, width: live.videoWidth, height: live.videoHeight });
    };
    rec.start(500);
    recStart = performance.now();
    shutter.classList.add('recording');
    recBadge.hidden = false; flashBtn.hidden = true;
    hint.textContent = 'Release to stop (1 minute at most)';
    const circle = ring.querySelector('circle'), len = 2 * Math.PI * 42;
    circle.style.strokeDasharray = len;
    recTimer = setInterval(() => {
      const s = (performance.now() - recStart) / 1000;
      recBadge.lastChild.textContent = fmtSeconds(s);
      circle.style.strokeDashoffset = len * (1 - Math.min(1, s / VIDEO_MAX_S));
      if (s >= VIDEO_MAX_S) stopRecording();
    }, 100);
  }
  function stopRecording(discard) {
    clearInterval(recTimer); recTimer = null;
    shutter.classList.remove('recording');
    recBadge.hidden = true; flashBtn.hidden = false;
    hint.textContent = 'Tap for a photo, hold for a video';
    const circle = ring.querySelector('circle'); circle.style.strokeDashoffset = 2 * Math.PI * 42;
    if (rec && rec.state !== 'inactive') { rec._discard = !!discard; rec.stop(); }
  }

  const caption = h('textarea', { class: 'cam-caption', rows: 1, maxlength: 2000, placeholder: 'Add a caption…', 'aria-label': 'Caption' });
  caption.addEventListener('input', () => { caption.style.height = 'auto'; caption.style.height = Math.min(caption.scrollHeight, 120) + 'px'; });
  const sendBtn = h('button', { class: 'cam-send', 'aria-label': 'Send', title: 'Send' }, icon('send-fill'));
  const retakeBtn = h('button', { class: 'btn btn-outline-light btn-sm rounded-pill px-3' }, icon('arrow-counterclockwise', 'me-1'), 'Retake');
  const reviewBar = h('div', { class: 'cam-review' }, caption, sendBtn);

  function review(s) {
    shot = s;
    shot.url = URL.createObjectURL(s.blob);
    live.pause();
    reviewHolder.replaceChildren(s.kind === 'video'
      ? h('video', { class: 'cam-shot', src: shot.url, controls: true, autoplay: true, loop: true, playsinline: true })
      : h('img', { class: 'cam-shot', src: shot.url, alt: 'Your photo' }));
    top.replaceChildren(closeBtn, retakeBtn);
    hint.hidden = true;
    controls.replaceWith(reviewBar);
    setTimeout(() => caption.focus({ preventScroll: true }), 50);
  }
  function retake() {
    if (shot && shot.url) URL.revokeObjectURL(shot.url);
    shot = null;
    reviewHolder.replaceChildren();
    top.replaceChildren(closeBtn, recBadge, flashBtn);
    hint.hidden = false;
    reviewBar.replaceWith(controls);
    caption.value = '';
    live.play().catch(() => {});
  }
  retakeBtn.addEventListener('click', retake);
  const send = () => {
    if (!shot) return;
    const s = shot;
    shot = null; // keep the blob; the URL is revoked when the layer closes
    onSend({ blob: s.blob, name: s.name, kind: s.kind, caption: caption.value.trim(), width: s.width, height: s.height, duration: s.duration });
    URL.revokeObjectURL(s.url);
    layer.close();
  };
  sendBtn.addEventListener('click', send);
  caption.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); send(); } });

  start();
  return layer;
}

function svgRing() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'cam-ring'); svg.setAttribute('viewBox', '0 0 94 94'); svg.setAttribute('aria-hidden', 'true');
  svg.style.width = 'calc(100% + 18px)'; svg.style.height = 'calc(100% + 18px)';
  const c = document.createElementNS(ns, 'circle');
  c.setAttribute('cx', '47'); c.setAttribute('cy', '47'); c.setAttribute('r', '42');
  const len = 2 * Math.PI * 42;
  c.style.strokeDasharray = len; c.style.strokeDashoffset = len;
  svg.appendChild(c);
  return svg;
}
