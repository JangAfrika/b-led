// API client: one POST endpoint, JSON envelope { action, requestId, token, data }.
// Content-Type text/plain keeps it a "simple" CORS request (no preflight) for Apps Script.
import { CONFIG } from './config.js';
import { uuid, store } from './utilities.js';

const session = store('session');
export class ApiError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}
export const NETWORK_CODES = ['NETWORK', 'TIMEOUT', 'UNCONFIRMED'];

export function getToken() { return session.get('bled.token'); }
export function setToken(t) { if (t) session.set('bled.token', t); else session.del('bled.token'); }

const timeouts = new WeakMap();   // v1.12: longer waits for file uploads and downloads
async function transport(body) {
  if (!CONFIG.API_URL) throw new ApiError('NOT_CONFIGURED', 'Server is not connected. Check your network connection.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeouts.get(body) || CONFIG.REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(CONFIG.API_URL, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', signal: ctrl.signal, credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw new ApiError('NETWORK', 'The server could not be reached. Check your connection.');
    return await res.json();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', e.name === 'AbortError' ? 'The server took too long to answer.' : 'The server could not be reached. Check your connection.');
  } finally { clearTimeout(timer); }
}

let onAuthLost = () => {};
export function setAuthLostHandler(fn) { onAuthLost = fn; }

/**
 * Call an action. For a write, pass a stable requestId and reuse it if the user retries the same
 * submission: the server returns the original result instead of posting twice.
 */
export async function call(action, data = {}, { requestId, timeoutMs } = {}) {
  const id = requestId || uuid();
  const body = { action, requestId: id, token: getToken(), data };
  if (timeoutMs) timeouts.set(body, timeoutMs);
  let res;
  try {
    res = await transport(body);
  } catch (e) {
    if (requestId && NETWORK_CODES.includes(e.code)) {
      // The write may or may not have been committed. Ask the server before allowing a retry.
      const status = await checkStatus(id);
      if (status && status.status === 'COMMITTED') return status.result;
      throw new ApiError('UNCONFIRMED', status && status.status === 'FAILED'
        ? 'The request failed and nothing was saved. You can try again.'
        : 'We could not confirm whether this was saved. Press "Try again": it is safe and will not save it twice.');
    }
    throw e;
  }
  if (!res || typeof res !== 'object') throw new ApiError('NETWORK', 'Unexpected answer from the server.');
  if (!res.success) {
    if (res.code === 'AUTH_REQUIRED' && action !== 'auth.login') { setToken(null); onAuthLost(res.message); }
    if (res.code === 'PASSWORD_CHANGE_REQUIRED') location.href = 'index.html?change=1';
    throw new ApiError(res.code, res.message || 'Something went wrong.', res.data);
  }
  return res.data;
}

async function checkStatus(id) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await transport({ action: 'tx.status', requestId: uuid(), token: getToken(), data: { requestId: id } });
      if (r && r.success) return r.data;
    } catch { await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
  }
  return null;
}

