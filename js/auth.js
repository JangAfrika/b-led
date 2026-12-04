import { call, setToken, getToken, setAuthLostHandler } from './api.js';
import { store } from './utilities.js';

const session = store('session');

export async function loginWithGoogle(idToken) {
  const r = await call('auth.login', { idToken });
  setToken(r.token); session.set('bled.me', r.me);
  return r.me;
}
export async function loginWithPassword(email, password) {
  const r = await call('auth.passwordLogin', { email, password });
  setToken(r.token); session.set('bled.me', r.me);
  return r.me;
}
export async function changePassword(currentPassword, newPassword, requestId) {
  const r = await call('auth.changePassword', { currentPassword, newPassword }, { requestId });
  session.set('bled.me', r.me);
  return r.me;
}
export async function demoLogin(email) {
  const r = await call('auth.demoLogin', { email });
  setToken(r.token); session.set('bled.me', r.me);
  return r.me;
}
export async function logout() {
  try { if (getToken()) await call('auth.logout', {}); } catch { /* already signed out */ }
  setToken(null); session.del('bled.me');
  location.href = 'index.html';
}
export function cachedMe() { return getToken() ? session.get('bled.me') : null; }

/** Ensure the user is signed in; otherwise go to the sign-in page. Always re-validates with the server. */
export async function requireAuth() {
  setAuthLostHandler((msg) => { session.del('bled.me'); location.href = 'index.html?reason=' + encodeURIComponent(msg || 'expired'); });
  if (!getToken()) { location.href = 'index.html'; return new Promise(() => {}); }
  const cached = session.get('bled.me');
  const verify = call('auth.me', {}).then(me => {
    const changed = cached && JSON.stringify([cached.permissions, cached.roleId]) !== JSON.stringify([me.permissions, me.roleId]);
    session.set('bled.me', me);
    if (me.mustChangePassword) location.href = 'index.html?change=1';
    else if (changed) location.reload(); // role or permissions changed since this tab signed in
    return me;
  });
  // Pages open at once with the profile saved at sign-in; the server check runs alongside.
  // Every request is still checked by the server, so a stale profile can never grant access.
  const me = cached || await verify;
  if (cached) verify.catch(() => { /* a signed-out session is handled by the auth-lost handler */ });
  if (me.mustChangePassword) { location.href = 'index.html?change=1'; return new Promise(() => {}); }
  startIdleTimer(me.settings.sessionIdleMinutes || 90);
  return me;
}

function startIdleTimer(minutes) {
  let last = Date.now();
  const bump = () => { last = Date.now(); };
  ['click', 'keydown', 'touchstart', 'mousemove', 'scroll'].forEach(e => window.addEventListener(e, bump, { passive: true }));
  // Minimising the browser does not sign you out: only the time since the last touch, click or key counts.
  const checkIdle = () => {
    if (Date.now() - last > minutes * 60000) {
      setToken(null); session.del('bled.me');
      location.href = 'index.html?reason=' + encodeURIComponent('You were signed out after ' + minutes + ' minutes without activity.');
    }
  };
  setInterval(checkIdle, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkIdle(); });
}
