// v1.10 Push notifications through Google Firebase Cloud Messaging.
// Each person switches notifications on once per device (the browser requires a tap for that). After that the device
// gets notifications even when B-LED is closed. On iPhone and iPad, B-LED must first be added to the Home Screen
// (Share → Add to Home Screen) and opened from there: Apple only allows web notifications for Home Screen apps.
import { call } from './api.js';
import { FIREBASE_CONFIG, VAPID_KEY } from './firebase-config.js';

const TOKEN_KEY = 'bled.push.token';
const USER_KEY = 'bled.push.user';
const AT_KEY = 'bled.push.at';
const DISMISS_KEY = 'bled.push.notNow';

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } }
};

export function isIos() { return /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
export function isStandalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }

/** 'on' | 'off' | 'blocked' | 'ios-home-screen' (add to Home Screen first) | 'unsupported' */
export function pushState() {
  if (isIos() && !isStandalone()) return 'ios-home-screen';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission === 'granted' && ls.get(TOKEN_KEY)) return 'on';
  return 'off';
}

function device() {
  const ua = navigator.userAgent || '';
  const kind = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'Phone' : 'Computer';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
  return [kind, os].filter(Boolean).join(' · ');
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.dataset.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

let messagingP = null;
async function messaging() {
  if (!messagingP) messagingP = (async () => {
    await loadScript('vendor/firebase-app-compat.js');
    await loadScript('vendor/firebase-messaging-compat.js');
    const fb = window.firebase;
    const app = fb.apps && fb.apps.length ? fb.app() : fb.initializeApp(FIREBASE_CONFIG);
    return fb.messaging(app);
  })();
  return messagingP;
}

async function registration() {
  const reg = await navigator.serviceWorker.register('service-worker.js');
  await navigator.serviceWorker.ready;
  return reg;
}

async function fetchToken() {
  if (!VAPID_KEY) throw new Error('Notifications are not finished on this site yet: the Web Push key is missing in js/firebase-config.js.');
  const [m, reg] = await Promise.all([messaging(), registration()]);
  const token = await m.getToken({ vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) throw new Error('The browser did not give a notification address. Try again.');
  return token;
}

async function sendToken(token, me) {
  const r = await call('push.register', { token, device: device() });
  ls.set(TOKEN_KEY, token); ls.set(USER_KEY, me.userId); ls.set(AT_KEY, String(Date.now()));
  return r;
}

/** Tap "Turn on notifications". Returns the server's answer ({ configured, devices }). Throws with a plain message. */
export async function enablePush(me) {
  const st = pushState();
  if (st === 'ios-home-screen') throw new Error('On iPhone and iPad: tap Share → "Add to Home Screen", open B-LED from the Home Screen, then turn notifications on there.');
  if (st === 'unsupported') throw new Error('This browser cannot show notifications. Use Chrome, Edge, Firefox or Safari (on iPhone: from the Home Screen).');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser settings, then try again.');
  return sendToken(await fetchToken(), me);
}

export async function disablePush() {
  const token = ls.get(TOKEN_KEY);
  ls.del(TOKEN_KEY); ls.del(USER_KEY); ls.del(AT_KEY);
  if (!token) return;
  try { await call('push.unregister', { token }); } catch { /* already gone */ }
  try { const m = await messaging(); await m.deleteToken(); } catch { /* best effort */ }
}

/** Sign-out: stop this device getting the signed-out person's notifications. Fast; never blocks sign-out for long. */
export async function forgetPushOnSignOut() {
  const token = ls.get(TOKEN_KEY);
  if (!token) return;
  ls.del(USER_KEY);
  try { await Promise.race([call('push.unregister', { token }), new Promise(r => setTimeout(r, 2500))]); } catch { /* fine */ }
}

/** Every page: keep this device's address up to date (another person signed in, or the address changed). Silent. */
export async function refreshPush(me) {
  if (pushState() !== 'on') return;
  try {
    const stale = Date.now() - Number(ls.get(AT_KEY) || 0) > 24 * 3600000;
    if (!stale && ls.get(USER_KEY) === me.userId) return;
    const token = await fetchToken();
    await sendToken(token, me);
  } catch (e) { console.warn('Push refresh:', e && e.message); }
}

/** A notification that arrives while B-LED is open on screen: the page shows it as a pop-up instead. */
export function onForegroundPush(fn) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'bled-push') fn(e.data.data || {}); });
}

export function pushNotNow() { ls.set(DISMISS_KEY, '1'); }
export function pushDismissed() { return ls.get(DISMISS_KEY) === '1'; }
