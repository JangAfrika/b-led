import { h, icon, mount, alertBox, errorText, spinner } from '../ui.js';
import { CONFIG } from '../config.js';
import { loginWithGoogle, loginWithPassword, cachedMe, logout } from '../auth.js';
import { homeFor } from '../permissions.js';
import { passwordForm, passwordInput } from '../../components/password-form.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const reason = params.get('reason');
const me = cachedMe();
if (me && !reason && !me.mustChangePassword) location.replace(homeFor(me));

const status = h('div', { 'aria-live': 'polite' });

// Email and password sign-in for accounts the System Administrator created with a password.
const email = h('input', { class: 'form-control', type: 'email', id: 'email', name: 'email', autocomplete: 'username', required: true, maxlength: 120, placeholder: 'name@example.com' });
const pw = passwordInput('password', 'Password', 'current-password');
const pwBtn = h('button', { class: 'btn btn-primary w-100', type: 'submit' }, 'Sign in');
const pwForm = h('form', { id: 'pw-form', novalidate: true, onsubmit: async (e) => {
  e.preventDefault();
  mount(status, null);
  if (!email.value.trim() || !pw.input.value) { mount(status, alertBox('Enter your email and password.', 'warning')); return; }
  pwBtn.disabled = true; busy(true);
  try { done(await loginWithPassword(email.value.trim(), pw.input.value)); }
  catch (err) { showError(err); pw.input.value = ''; pw.input.focus(); }
  finally { pwBtn.disabled = false; }
} },
  h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'email' }, 'Email'), email), pw, pwBtn);

const divider = h('div', { class: 'or-divider my-3', role: 'separator' }, h('span', null, 'or'));

const panel = h('div', { class: 'login-card' },
  h('h2', { class: 'h3 mb-1' }, 'Sign in'),
  h('p', { class: 'text-muted' }, 'Sign in with Google, or with the email and password your administrator gave you.'),
  reason ? alertBox(reason === 'expired' ? 'Your session has ended. Please sign in again.' : reason, 'warning') : null,
  status,
  h('div', { id: 'gbtn', class: 'gbtn' }),
  divider,
  pwForm,
  h('p', { class: 'small text-muted mt-4 mb-0' }, icon('lock', 'me-1'), 'Customers do not have accounts. Ask the System Administrator if you need access or forgot your password.'));

mount(app, h('div', { class: 'login-wrap' },
  h('section', { class: 'login-art' },
    h('div', { class: 'login-brand' }, h('span', { class: 'brand-logo' }, h('img', { src: 'assets/bled-logo.jpg', alt: 'Barcelona LED' })), h('strong', { class: 'login-brand-title' }, 'B-LED Management System')),
    h('div', null, h('div', { class: 'lumen-bar mb-3', 'aria-hidden': 'true' }, h('span'), h('span'), h('span'), h('span'), h('span'), h('span')),
      h('h1', null, 'Every unit and every sale, accounted for.'),
      h('p', { class: 'hide-sm' }, 'Stock, sales, supplies and finance for Barcelona LED. Prices in Dalasi, times in Banjul.')),
    h('small', { class: 'hide-sm', style: { color: '#7f8fb0' } }, 'B-LED Management System')),
  h('section', { class: 'login-panel' }, panel)));

/** After any sign-in: a temporary password must be replaced before the app opens. */
function done(m) {
  if (!m.mustChangePassword) { location.href = homeFor(m); return; }
  busy(false);
  mount(panel,
    h('h2', { class: 'h3 mb-1' }, 'Choose your own password'),
    h('p', { class: 'text-muted' }, `Welcome, ${m.fullName}. You signed in with a temporary password. Choose a new one that only you know.`),
    passwordForm({ onDone: (me2) => { location.href = homeFor(me2); } }),
    h('button', { class: 'btn btn-link mt-2 px-0', onclick: logout }, 'Cancel and sign out'));
  setTimeout(() => document.getElementById('pw-current')?.focus(), 50);
}

if (me && me.mustChangePassword) done(me);

function busy(on) { mount(status, on ? spinner('Signing in…') : null); }
function showError(e) { busy(false); mount(status, alertBox(errorText(e))); }

if (!CONFIG.GOOGLE_CLIENT_ID) {
  divider.remove(); document.getElementById('gbtn')?.remove();
} else {
  const s = h('script', { src: 'https://accounts.google.com/gsi/client', async: true });
  s.onload = () => {
    google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID, ux_mode: 'popup', auto_select: false, itp_support: true,
      callback: async (resp) => { busy(true); try { done(await loginWithGoogle(resp.credential)); } catch (e) { showError(e); } }
    });
    google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'filled_blue', size: 'large', text: 'signin_with', shape: 'pill', width: Math.min(400, document.getElementById('gbtn').clientWidth || 320) });
  };
  s.onerror = () => mount(document.getElementById('gbtn'), h('p', { class: 'small text-muted mb-0' }, 'Google sign-in could not load. You can still sign in with your email and password.'));
  document.head.appendChild(s);
}

if ('serviceWorker' in navigator) { navigator.serviceWorker.register('service-worker.js').catch(() => {}); }
