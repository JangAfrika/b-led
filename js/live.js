// Background refresh. While the page is on screen, ask the server every LIVE_INTERVAL_MS whether
// anything changed (a tiny request). Lists and dashboards reload only when it did. Checks pause
// while the page is hidden and do not count as activity, so the idle sign-out still works.
import { call } from './api.js';

export const LIVE_INTERVAL_MS = 2000;
const listeners = new Set();
const msgListeners = new Set();
let lastMsgRev = null;
let lastRev = null, timer = null, busy = false, started = false;

/** Run fn whenever data changed on the server. Returns an unsubscribe function. */
export function onDataChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** v1.7: run fn whenever a message was sent, edited or deleted anywhere (chat screens and the unread badge). */
export function onMessageChange(fn) { msgListeners.add(fn); return () => msgListeners.delete(fn); }
export function notifyMessageChange() { msgListeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

/** Tell listeners now (for example right after this user saved something). */
export function notifyDataChange() { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

async function check() {
  if (busy || document.visibilityState !== 'visible') return;
  busy = true;
  try {
    const { rev, msgRev } = await call('sync.check', {});
    if (lastRev !== null && rev !== lastRev) notifyDataChange();
    if (lastMsgRev !== null && msgRev !== lastMsgRev) notifyMessageChange();
    lastRev = rev; lastMsgRev = msgRev;
  } catch { /* offline or signed out: the next check tries again */ }
  finally { busy = false; }
}

export function startLive() {
  if (started) return;
  started = true;
  check();
  timer = setInterval(check, LIVE_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}
export function stopLive() { clearInterval(timer); started = false; }
