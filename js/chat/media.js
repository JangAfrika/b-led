// v1.12 Messages: files in messages. Reading and shrinking files before upload, opening sent files (checked by the
// server), saving them under their own names, voice/audio players and the full-screen picture viewer.
import { h, icon, toast, errorText } from '../ui.js';
import { call } from '../api.js';
import { uuid } from '../utilities.js';
import { openLayer } from './layers.js';

export const MAX_FILES = 5;
export const MAX_BYTES = 10 * 1024 * 1024;
export const PHOTO_MAX_PX = 1600;
const BIG_TIMEOUT = 180000;

export const ACCEPT = {
  media: 'image/*,video/*',
  audio: '.mp3,.m4a,.wav,.ogg,.oga,.opus,.aac,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,audio/ogg,audio/aac',
  file: '.pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

const EXT_KIND = { jpg: 'photo', jpeg: 'photo', png: 'photo', webp: 'photo', gif: 'photo', heic: 'photo', heif: 'photo', mp4: 'video', webm: 'video', mov: 'video', '3gp': 'video',
  mp3: 'audio', m4a: 'audio', aac: 'audio', wav: 'audio', ogg: 'audio', oga: 'audio', opus: 'audio', pdf: 'file', doc: 'file', docx: 'file', xls: 'file', xlsx: 'file', csv: 'file', ppt: 'file', pptx: 'file' };

export function cleanMime(m) { return String(m || '').split(';')[0].trim().toLowerCase(); }
function ext(name) { return (String(name).match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase() || ''; }
/** photo, video, audio or file; '' when B-LED does not take this kind of file. */
export function kindOf(name, mime) {
  const m = cleanMime(mime);
  if (/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(m)) return 'photo';
  if (/^video\//.test(m)) return 'video';
  if (/^audio\//.test(m)) return 'audio';
  return EXT_KIND[ext(name)] || '';
}

export function fileIcon(name, mime) {
  const e = ext(name), m = cleanMime(mime);
  if (e === 'pdf' || m === 'application/pdf') return ['file-earmark-pdf-fill', 'pdf'];
  if (/^docx?$/.test(e)) return ['file-earmark-word-fill', 'word'];
  if (/^(xlsx?|csv)$/.test(e)) return ['file-earmark-excel-fill', 'excel'];
  if (/^pptx?$/.test(e)) return ['file-earmark-ppt-fill', 'ppt'];
  if (/^audio\//.test(m) || EXT_KIND[e] === 'audio') return ['file-earmark-music-fill', 'audio'];
  return ['file-earmark-fill', ''];
}
export function typeLabel(name) {
  const e = ext(name);
  return { pdf: 'PDF', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel', csv: 'CSV', ppt: 'PowerPoint', pptx: 'PowerPoint' }[e] || (e ? e.toUpperCase() : 'File');
}
export function fmtSize(b) {
  b = Number(b) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
  return (b / 1024 / 1024).toFixed(1).replace(/\.0$/, '') + ' MB';
}
export function fmtSeconds(s) { s = Math.max(0, Math.round(Number(s) || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

/* ------------------------------------------------------------------ before upload */
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}
function canvasBlob(canvas, q) { return new Promise(r => canvas.toBlob(r, 'image/jpeg', q)); }

/** Phone photos are made smaller: at most 1600 px on the long side, JPEG. GIFs stay as they are. */
export async function shrinkPhoto(file) {
  const m = cleanMime(file.type);
  if (m === 'image/gif') return { blob: file, name: file.name, width: 0, height: 0 };
  let loaded;
  try { loaded = await loadImage(file); } catch { return { blob: file, name: file.name, width: 0, height: 0 }; } // e.g. HEIC on a computer: send as it is
  const { img, url } = loaded;
  const w = img.naturalWidth, hgt = img.naturalHeight, scale = Math.min(1, PHOTO_MAX_PX / Math.max(w, hgt));
  if (scale === 1 && m === 'image/jpeg' && file.size < 600 * 1024) { URL.revokeObjectURL(url); return { blob: file, name: file.name, width: w, height: hgt }; }
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(hgt * scale);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  const blob = await canvasBlob(c, 0.82);
  if (!blob) return { blob: file, name: file.name, width: w, height: hgt };
  return { blob, name: String(file.name || 'Photo').replace(/\.[^.]+$/, '') + '.jpg', width: c.width, height: c.height };
}

export function mediaDuration(blob, kind) {
  return new Promise(resolve => {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio');
    const url = URL.createObjectURL(blob);
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      if (isFinite(el.duration)) return done({ duration: el.duration, width: el.videoWidth || 0, height: el.videoHeight || 0 });
      el.currentTime = 1e7; el.ontimeupdate = () => { el.ontimeupdate = null; done({ duration: isFinite(el.duration) ? el.duration : 0, width: el.videoWidth || 0, height: el.videoHeight || 0 }); };
    };
    el.onerror = () => done({ duration: 0 });
    setTimeout(() => done({ duration: 0 }), 4000);
    el.src = url;
  });
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Uploads one prepared file. It waits on the server until messages.send links it to a message. */
export async function uploadBlob(blob, name, meta = {}) {
  if (blob.size > MAX_BYTES) throw new Error(`${name} is larger than 10 MB.`);
  const base64 = await toBase64(blob);
  return call('messages.upload', { fileName: name, mimeType: cleanMime(blob.type), base64, meta }, { requestId: uuid(), timeoutMs: BIG_TIMEOUT });
}

/* ------------------------------------------------------------------ opening sent files */
const cache = new Map(); // fileId -> Promise<{ url, blob, name, mime }>
export function openFile(fileId) {
  if (!cache.has(fileId)) {
    const p = call('messages.file', { fileId }, { timeoutMs: BIG_TIMEOUT }).then(r => {
      const bin = atob(r.base64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: r.mime });
      return { url: URL.createObjectURL(blob), blob, name: r.name, mime: r.mime };
    });
    p.catch(() => cache.delete(fileId));
    cache.set(fileId, p);
  }
  return cache.get(fileId);
}
/** A file the person just made (camera, voice) can be shown at once without downloading it again. */
export function rememberFile(fileId, blob, name) {
  cache.set(fileId, Promise.resolve({ url: URL.createObjectURL(blob), blob, name, mime: blob.type }));
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name || 'file', style: 'display:none' });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function saveFile(f) {
  try { const r = await openFile(f.id); saveBlob(r.blob, r.name || f.name); }
  catch (e) { toast(errorText(e), 'danger'); }
}

/** Shows a picture as soon as it scrolls into view. */
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  entries.forEach(en => { if (en.isIntersecting) { io.unobserve(en.target); en.target._load && en.target._load(); } });
}, { rootMargin: '300px' }) : null;
export function lazyImage(holder, fileId, alt) {
  holder._load = async () => {
    const sp = h('span', { class: 'spinner-border spinner-border-sm', role: 'status' });
    holder.appendChild(sp);
    try { const r = await openFile(fileId); holder.prepend(h('img', { src: r.url, alt: alt || 'Picture', draggable: 'false' })); }
    catch { holder.appendChild(h('span', { class: 'msg-thumb-play' }, icon('image'))); }
    finally { sp.remove(); }
  };
  if (io) io.observe(holder); else holder._load();
}

/* ------------------------------------------------------------------ voice messages and audio */
let playing = null;
function defaultPeaks(seed, n = 40) { const o = []; let s = 0; for (const c of String(seed)) s = (s * 31 + c.charCodeAt(0)) % 233280; for (let i = 0; i < n; i++) { s = (s * 9301 + 49297) % 233280; o.push(20 + Math.round(s / 233280 * 70)); } return o; }

/**
 * A player with a play button, a wave line and the length. src: { fileId } for a sent file, or { blob } for a recording.
 */
export function voicePlayer({ fileId, blob, duration = 0, peaks, compact }) {
  const bars = (peaks && peaks.length ? peaks : defaultPeaks(fileId || 'x')).slice(0, 64);
  const wave = h('div', { class: 'voice-wave', role: 'slider', 'aria-label': 'Position', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0, tabindex: '0' },
    bars.map(p => h('i', { style: `height:${Math.max(12, Math.min(100, p))}%` })));
  const time = h('span', { class: 'voice-time' }, fmtSeconds(duration));
  const btn = h('button', { type: 'button', class: 'voice-play', 'aria-label': 'Play' }, icon('play-fill'));
  if (compact) Object.assign(btn.style, { width: '30px', height: '30px', fontSize: '.95rem' });
  const node = h('div', { class: 'voice' }, btn, wave, time);
  let audio = null, url = blob ? URL.createObjectURL(blob) : null, total = duration;
  const paint = () => {
    const p = audio && total ? audio.currentTime / total : 0;
    const on = Math.round(p * bars.length);
    [...wave.children].forEach((b, i) => b.classList.toggle('on', i < on));
    wave.setAttribute('aria-valuenow', Math.round(p * 100));
    time.textContent = fmtSeconds(audio && !audio.paused ? audio.currentTime : (audio && audio.currentTime ? audio.currentTime : total));
  };
  const setIcon = (play) => { btn.replaceChildren(icon(play ? 'play-fill' : 'pause-fill')); btn.setAttribute('aria-label', play ? 'Play' : 'Pause'); };
  async function ensure() {
    if (audio) return audio;
    if (!url) { btn.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm' })); try { url = (await openFile(fileId)).url; } catch (e) { setIcon(true); toast(errorText(e), 'danger'); throw e; } }
    audio = new Audio(url);
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('loadedmetadata', () => { if (isFinite(audio.duration) && audio.duration > 0) total = audio.duration; paint(); });
    audio.addEventListener('ended', () => { setIcon(true); audio.currentTime = 0; paint(); time.textContent = fmtSeconds(total); });
    audio.addEventListener('pause', () => setIcon(true));
    audio.addEventListener('play', () => setIcon(false));
    return audio;
  }
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const a = await ensure().catch(() => null); if (!a) return;
    if (a.paused) { if (playing && playing !== a) playing.pause(); playing = a; a.play().catch(() => setIcon(true)); } else a.pause();
  });
  const seek = async (frac) => { const a = await ensure().catch(() => null); if (!a || !total) return; a.currentTime = Math.max(0, Math.min(total - 0.05, frac * total)); paint(); };
  wave.addEventListener('click', (e) => { e.stopPropagation(); const r = wave.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); });
  wave.addEventListener('keydown', (e) => { if (!audio || !total) return; if (e.key === 'ArrowRight') seek((audio.currentTime + 5) / total); if (e.key === 'ArrowLeft') seek((audio.currentTime - 5) / total); });
  node.stop = () => { if (audio) audio.pause(); };
  node.dispose = () => { if (audio) audio.pause(); if (blob && url) URL.revokeObjectURL(url); };
  return node;
}

/* ------------------------------------------------------------------ full-screen viewer for pictures and videos */
/** items: [{ id, name, kind }], start: index. ‹ › and the arrow keys step through the pictures of the message. */
export function openViewer(items, start = 0) {
  let i = start, vid = null;
  const stage = h('div', { class: 'viewer-stage', style: 'display:contents' });
  const count = h('div', { class: 'viewer-count' });
  const prev = h('button', { class: 'viewer-btn viewer-prev', 'aria-label': 'Previous picture' }, icon('chevron-left'));
  const next = h('button', { class: 'viewer-btn viewer-next', 'aria-label': 'Next picture' }, icon('chevron-right'));
  const save = h('button', { class: 'viewer-btn viewer-save', 'aria-label': 'Save', title: 'Save' }, icon('download'));
  const close = h('button', { class: 'viewer-btn viewer-close', 'aria-label': 'Close', title: 'Close' }, icon('x-lg'));
  const root = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Picture' }, stage, count, prev, next, save, close);
  async function show() {
    const it = items[i];
    if (vid) { vid.pause(); vid = null; }
    stage.replaceChildren(h('div', { class: 'spinner-border text-light', role: 'status' }));
    count.textContent = items.length > 1 ? `${i + 1} of ${items.length}` : '';
    prev.hidden = next.hidden = items.length < 2;
    try {
      const r = await openFile(it.id);
      if (items[i] !== it) return;
      if (it.kind === 'video') { vid = h('video', { src: r.url, controls: true, autoplay: true, playsinline: true }); stage.replaceChildren(vid); }
      else stage.replaceChildren(h('img', { src: r.url, alt: it.name || 'Picture', draggable: 'false' }));
    } catch (e) { stage.replaceChildren(h('div', { class: 'text-white' }, errorText(e))); }
  }
  const step = (d) => { if (items.length < 2) return; i = (i + d + items.length) % items.length; show(); };
  prev.addEventListener('click', (e) => { e.stopPropagation(); step(-1); });
  next.addEventListener('click', (e) => { e.stopPropagation(); step(1); });
  save.addEventListener('click', (e) => { e.stopPropagation(); saveFile(items[i]); });
  root.addEventListener('click', (e) => { if (e.target === root) layer.close(); });
  let sx = null;
  root.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', (e) => { if (sx === null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1); });
  const layer = openLayer({
    el: root,
    onKey: (e) => { if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); },
    onClose: () => { if (vid) vid.pause(); root.remove(); }
  });
  close.addEventListener('click', (e) => { e.stopPropagation(); layer.close(); });
  document.body.appendChild(root);
  close.focus();
  show();
  return layer;
}
