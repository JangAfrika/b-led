// Background refresh. While the page is on screen, ask the server every LIVE_INTERVAL_MS whether
// anything changed (a tiny request). Lists and dashboards reload only when it did. Checks do not count
// as activity, so the idle sign-out still works.
// v1.9: the same check also tells the live monitor which page this person is on, which buttons and links
// they clicked (only the button text, never anything typed) and where they are (location is required, v1.9.1).
// A hidden tab checks every 30 seconds so the person still shows as online (in the background).
import { call } from './api.js';

export const LIVE_INTERVAL_MS = 2000;
const HIDDEN_INTERVAL_MS = 30000;
const GEO_EVERY_MS = 5 * 60000;
const listeners = new Set();
const msgListeners = new Set();
const onlineListeners = new Set();
let lastMsgRev = null;
let lastRev = null, timer = null, busy = false, started = false, lastHiddenPing = 0;
let page = '', title = '', clicks = [], geo = null, geoSent = true, geoStatus = '', lastGeoAt = 0, deviceSent = false;

/** Run fn whenever data changed on the server. Returns an unsubscribe function. */
export function onDataChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** v1.7: run fn whenever a message was sent, edited or deleted anywhere (chat screens and the unread badge). */
export function onMessageChange(fn) { msgListeners.add(fn); return () => msgListeners.delete(fn); }
export function notifyMessageChange() { msgListeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

/** v1.9 (administrator only): fn(list) with the people online now, after every check. */
export function onOnlineChange(fn) { onlineListeners.add(fn); return () => onlineListeners.delete(fn); }

/** Tell listeners now (for example right after this user saved something). */
export function notifyDataChange() { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

/** v1.9: the screen this person is on, for the live monitor. */
export function setLivePage(p, t) { page = p || ''; title = t || ''; }

function device() {
  const ua = navigator.userAgent || '';
  const kind = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'Phone' : 'Computer';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [kind, os, br].filter(Boolean).join(' · ');
}

/** Text of what was clicked: the button, link, tab or menu item. Fields and what is typed are never recorded. */
function clickLabel(target) {
  const el = target && target.closest && target.closest('button, a, [role="button"], [role="tab"], .nav-link, .dropdown-item, label, th, .stat-card, tr[data-row], .list-group-item');
  if (!el || el.closest('[data-mon-ignore]')) return '';
  const text = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '';
  return text.replace(/\s+/g, ' ').trim().slice(0, 60);
}
function onClick(e) {
  const label = clickLabel(e.target);
  if (!label) return;
  clicks.push({ t: Date.now(), label, page });
  if (clicks.length > 40) clicks = clicks.slice(-40);
}

/* ---------------------------------------------------------------- location (v1.9.1: required to use B-LED) */
/**
 * Ask the browser for the position. Resolves 'granted', 'denied' (the person or the browser refused) or 'unavailable'
 * (no location on this device right now). The browser shows its own Allow / Block prompt the first time.
 */
let geoAllowed = false; // v1.12.3: read the position only on devices that already allow it; never prompt
export async function ensureLocation() {
  // Already allowed on this device: open at once and read the position in the background. Already blocked: refuse at once.
  try {
    const st = navigator.permissions && await navigator.permissions.query({ name: 'geolocation' });
    if (st && st.state === 'granted') { geoAllowed = true; lastGeoAt = 0; readGeo(); st.onchange = () => { if (st.state !== 'granted') geoListeners.forEach(fn => fn()); }; return 'granted'; }
    if (st && st.state === 'denied') { geoStatus = 'denied'; return 'denied'; }
  } catch { /* no Permissions API: ask below */ }
  return new Promise((resolve) => {
    if (!navigator.geolocation) { geoStatus = 'unavailable'; resolve('unavailable'); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => { geo = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, at: Date.now() }; geoSent = false; geoStatus = 'shared'; geoAllowed = true; lastGeoAt = Date.now(); resolve('granted'); },
      (err) => { geoStatus = err && err.code === 1 ? 'denied' : 'unavailable'; resolve(geoStatus); },
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 });
  });
}
function readGeo() {
  if (!geoAllowed || !navigator.geolocation || geoStatus === 'denied' || Date.now() - lastGeoAt < GEO_EVERY_MS) return;
  lastGeoAt = Date.now();
  navigator.geolocation.getCurrentPosition(
    (pos) => { geo = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, at: Date.now() }; geoSent = false; geoStatus = 'shared'; },
    (err) => { geoStatus = err && err.code === 1 ? 'denied' : 'unavailable'; if (geoStatus === 'denied') geoListeners.forEach(fn => fn()); },
    { enableHighAccuracy: false, maximumAge: GEO_EVERY_MS, timeout: 20000 });
}
const geoListeners = new Set();
/** Run fn if location is switched off while B-LED is open. */
export function onLocationLost(fn) { geoListeners.add(fn); }

async function check() {
  const hidden = document.visibilityState !== 'visible';
  if (busy) return;
  if (hidden) { if (Date.now() - lastHiddenPing < HIDDEN_INTERVAL_MS) return; lastHiddenPing = Date.now(); }
  busy = true;
  readGeo();
  const sent = clicks; clicks = [];
  const mon = { page, title, hidden, clicks: sent };
  if (!deviceSent) mon.device = device();
  if (geo && !geoSent) mon.geo = geo;
  if (geoStatus) mon.geoStatus = geoStatus;
  try {
    const r = await call('sync.check', { mon });
    deviceSent = true; if (mon.geo) geoSent = true;
    if (!hidden) {
      if (lastRev !== null && r.rev !== lastRev) notifyDataChange();
      if (lastMsgRev !== null && r.msgRev !== lastMsgRev) notifyMessageChange();
      lastRev = r.rev; lastMsgRev = r.msgRev;
    }
    if (r.online) onlineListeners.forEach(fn => { try { fn(r.online); } catch (e) { console.error(e); } });
  } catch { clicks = sent.concat(clicks).slice(-40); /* offline or signed out: the next check tries again */ }
  finally { busy = false; }
}

export function startLive() {
  if (started) return;
  started = true;
  document.addEventListener('click', onClick, true);
  check();
  timer = setInterval(check, LIVE_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}
export function stopLive() { clearInterval(timer); started = false; document.removeEventListener('click', onClick, true); }
