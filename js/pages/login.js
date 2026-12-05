import { h, icon, mount, alertBox, errorText, spinner } from '../ui.js';
import { CONFIG, DEMO } from '../config.js';
import { demoLogin, loginWithGoogle, loginWithPassword, cachedMe, logout } from '../auth.js';
import { homeFor } from '../permissions.js';
import { demoApi } from '../api.js';
import { passwordForm, passwordInput } from '../../components/password-form.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const reason = params.get('reason');
const me = cachedMe();
if (me && !reason && !me.mustChangePassword) location.replace(homeFor(me));

const status = h('div', { 'aria-live': 'polite' });
const ROLE_ICON = { 'System Administrator': ['shield-lock', 'info'], CEO: ['graph-up-arrow', 'primary'], 'Sales Manager': ['cart3', 'success'], 'Inventory Officer': ['boxes', 'warning'] };
const ROLE_HINT = { 'System Administrator': 'Users, roles, backups and system health', CEO: 'Results, stock, approvals and forecasts', 'Sales Manager': 'Sales, payments, receipts and stock', 'Inventory Officer': 'Supplies, stock counts, movements and sales' };
const DEMO_PASSWORD = 'Demo-pass-2026';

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
  h('p', { class: 'text-muted' }, DEMO ? 'Demo mode with test data only. Choose a role, or sign in with a demo email and password.' : 'Sign in with Google, or with the email and password your administrator gave you.'),
  reason ? alertBox(reason === 'expired' ? 'Your session has ended. Please sign in again.' : reason, 'warning') : null,
  status,
  DEMO ? h('div', { class: 'd-grid gap-2', id: 'roles' }, spinner('Preparing demo…')) : h('div', { id: 'gbtn', class: 'gbtn' }),
  divider,
  pwForm,
  DEMO ? h('p', { class: 'small text-muted mt-2 mb-0' }, 'Demo emails: admin@demo.bled, ceo@demo.bled, sales@demo.bled, inventory@demo.bled. Password: ', h('code', null, DEMO_PASSWORD), '. To see a first sign-in, use new@demo.bled with ', h('code', null, 'Welcome-2026'), '.') : null,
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

if (DEMO) {
  demoApi().then(demo => {
    mount(document.getElementById('roles'), demo.fixtureUsers().map(u => {
      const [ic, tone] = ROLE_ICON[u.role] || ['person', 'primary'];
      return h('button', { class: 'role-card', onclick: async () => { busy(true); try { const m = await demoLogin(u.email); location.href = homeFor(m); } catch (e) { showError(e); } } },
        h('div', { class: `stat-icon tone-${tone}` }, icon(ic)),
        h('div', null, h('div', { class: 'fw-semibold' }, u.role), h('div', { class: 'small text-muted' }, `${u.name} · ${ROLE_HINT[u.role] || ''}`)),
        icon('chevron-right', 'ms-auto text-muted'));
    }));
  }).catch(showError);
} else if (!CONFIG.GOOGLE_CLIENT_ID) {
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

if ('serviceWorker' in navigator && !DEMO) { navigator.serviceWorker.register('service-worker.js').catch(() => {}); }
