// Application shell: collapsible sidebar, top bar, role-based navigation.
import { h, icon, mount, spinner, alertBox, errorText, confirmDialog } from './ui.js';
import { requireAuth, logout } from './auth.js';
import { navFor, canAny, homeFor, can } from './permissions.js';
import { store } from './utilities.js';
import { call } from './api.js';
import { pushState, enablePush, disablePush, refreshPush, onForegroundPush, pushNotNow, pushDismissed } from './push.js';
import { startLive, onDataChange, onMessageChange, setLivePage, onOnlineChange, ensureLocation, onLocationLost } from './live.js';

const prefs = store('local');

export async function boot({ page, title, any }, render) {
  const app = document.getElementById('app');
  mount(app, spinner('Opening B-LED…'));
  let me;
  try { me = await requireAuth(); }
  catch (e) { mount(app, h('div', { class: 'container py-5' }, alertBox(errorText(e)), h('a', { class: 'btn btn-primary', href: 'index.html' }, 'Go to sign in'))); return; }
  if (any && !canAny(me, any)) { location.replace(homeFor(me)); return; }
  // v1.9.1 (owner's rule): staff must share their location to use B-LED. The administrator who watches the monitor is not blocked.
  if (!can(me, 'monitor.view')) await locationGate(app, me);
  const main = h('main', { id: 'main', class: 'content', tabindex: '-1' });
  mount(app, shell(me, page, title, main));
  document.title = `${title} · B-LED`;
  try { await render(main, me); }
  catch (e) { mount(main, alertBox(errorText(e))); console.error(e); }
  refreshBadges(me);
  setLivePage(page, title);
  startLive();
  if (!can(me, 'monitor.view')) onLocationLost(() => location.reload());
  if (can(me, 'monitor.view')) watchOnline(me);
  onDataChange(() => refreshBadges(me));
  refreshMessageBadge();
  onMessageChange(refreshMessageBadge);
  // v1.10 push notifications
  if (!document.querySelector('link[rel="apple-touch-icon"]')) document.head.appendChild(h('link', { rel: 'apple-touch-icon', href: 'assets/icon-192.png' }));
  refreshPush(me);
  onForegroundPush(showForegroundPush);
  pushBanner(main, me);
}

/** v1.7: unread messages badge on the Messages menu item. Other pages can call it after reading a conversation. */
export async function refreshMessageBadge() {
  try {
    const r = await call('messages.unread', {});
    document.querySelectorAll('[data-badge="messages"]').forEach(b => { b.textContent = r.unread > 99 ? '99+' : r.unread; b.hidden = !r.unread; });
  } catch { /* badge is optional */ }
}

function shell(me, page, title, main) {
  const collapsed = prefs.get('bled.sidebarCollapsed', false);
  const groups = navFor(me);
  const nav = h('nav', { class: 'sidebar-nav', 'aria-label': 'Main' }, groups.map(g => h('div', { class: 'nav-group' },
    h('div', { class: 'nav-group-title' }, g.group),
    g.items.map(i => h('a', { class: 'nav-link' + (i.page === page ? ' active' : ''), href: i.href, 'aria-current': i.page === page ? 'page' : null, title: i.label },
      icon(i.icon), h('span', { class: 'nav-text' }, i.label), i.badge ? h('span', { class: 'badge rounded-pill text-bg-warning nav-badge', 'data-badge': i.badge, hidden: true }) : null)))));
  const sidebar = h('aside', { class: 'sidebar' + (collapsed ? ' collapsed' : ''), id: 'sidebar' },
    h('div', { class: 'brand' }, h('span', { class: 'brand-logo' }, h('img', { src: 'assets/bled-logo.jpg', alt: 'Barcelona LED' })), h('img', { class: 'brand-icon', src: 'assets/favicon.svg', alt: 'Barcelona LED', width: 40, height: 40 }), h('div', { class: 'brand-text' }, h('strong', null, 'B-LED'))),
    nav,
    h('button', { class: 'btn btn-sm collapse-btn d-none d-lg-flex', 'aria-label': 'Collapse menu', onclick: () => { sidebar.classList.toggle('collapsed'); prefs.set('bled.sidebarCollapsed', sidebar.classList.contains('collapsed')); } }, icon('chevron-double-left'), h('span', { class: 'nav-text' }, 'Collapse menu')));
  const backdrop = h('div', { class: 'sidebar-backdrop', onclick: () => document.body.classList.remove('nav-open') });
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'btn btn-light d-lg-none', 'aria-label': 'Open menu', onclick: () => document.body.classList.toggle('nav-open') }, icon('list')),
    h('h1', { class: 'page-title' }, title),
    h('div', { class: 'dropdown ms-auto' },
      h('button', { class: 'btn btn-light dropdown-toggle user-btn', 'data-bs-toggle': 'dropdown', 'aria-expanded': 'false' }, icon('person-circle', 'me-2'), h('span', { class: 'd-none d-sm-inline' }, me.fullName), h('span', { class: 'badge text-bg-primary ms-2 d-none d-md-inline' }, me.roleName)),
      h('ul', { class: 'dropdown-menu dropdown-menu-end' },
        h('li', null, h('span', { class: 'dropdown-item-text small text-muted' }, me.email)),
        h('li', null, h('hr', { class: 'dropdown-divider' })),
        h('li', null, h('button', { class: 'dropdown-item', onclick: () => passwordDialog(me) }, icon('key', 'me-2'), me.hasPassword ? 'Change password' : 'Set a password')),
        h('li', null, h('button', { class: 'dropdown-item', onclick: () => notificationsDialog(me) }, icon('bell', 'me-2'), 'Notifications')),
        h('li', null, h('button', { class: 'dropdown-item', onclick: logout }, icon('box-arrow-right', 'me-2'), 'Sign out')))));
  return h('div', { class: 'layout' }, h('a', { class: 'visually-hidden-focusable skip-link', href: '#main' }, 'Skip to content'), sidebar, backdrop, h('div', { class: 'main-col' }, top, main));
}

async function refreshBadges(me) {
  if (!canAny(me, ['approvals.review'])) return;
  try {
    const r = await call('ceo.approvals.review', { op: 'list' });
    const n = r.items.filter(i => i.canDecide).length;
    document.querySelectorAll('[data-badge="approvals"]').forEach(b => { b.textContent = n; b.hidden = !n; });
  } catch { /* badge is optional */ }
}


async function passwordDialog(me) {
  const { passwordForm } = await import('../components/password-form.js');
  const { modal, toast } = await import('./ui.js');
  const m = modal({ title: me.hasPassword ? 'Change your password' : 'Set a password', body: h('div', null,
    me.hasPassword ? null : h('p', { class: 'text-muted' }, 'You sign in with Google. A password lets you sign in with your email as well.'),
    passwordForm({ needCurrent: me.hasPassword, onDone: (m2) => { me.hasPassword = m2.hasPassword; m.close(); toast('Password saved. Your other devices were signed out.'); } })) });
}

/** Page header row with optional action buttons. */
export function pageHeader(subtitle, ...actions) {
  return h('div', { class: 'd-flex flex-wrap gap-2 justify-content-between align-items-center mb-3' },
    h('p', { class: 'text-muted mb-0' }, subtitle), h('div', { class: 'd-flex flex-wrap gap-2' }, actions));
}

/* ---------------------------------------------------------------- v1.9 live monitor helpers */

/** Block the app until the browser gives the location. Only a refusal blocks; a device that cannot find its position is let in. */
async function locationGate(app, me) {
  for (;;) {
    mount(app, spinner('Location is required to use B-LED. Press Allow.'));
    const r = await ensureLocation();
    if (r !== 'denied') return;
    await new Promise((resolve) => {
      const again = h('button', { class: 'btn btn-primary', onclick: resolve }, icon('geo-alt', 'me-1'), 'Try again');
      mount(app, h('div', { class: 'container py-5', style: { maxWidth: '560px' } }, h('div', { class: 'card shadow-sm' }, h('div', { class: 'card-body p-4 text-center' },
        h('img', { src: 'assets/bled-logo.jpg', alt: 'Barcelona LED', style: { maxWidth: '120px' }, class: 'mb-3' }),
        h('h1', { class: 'h5' }, 'Location is required to use B-LED'),
        h('p', { class: 'text-muted' }, 'Location is blocked for this site. Allow it, then press Try again.'),
        h('ul', { class: 'text-start small text-muted' },
          h('li', null, h('strong', null, 'Phone (Chrome): '), 'tap the icon left of the web address → Permissions → Location → Allow.'),
          h('li', null, h('strong', null, 'iPhone (Safari): '), 'Settings → Privacy & Security → Location Services → Safari Websites → While Using; then tap "aA" in the address bar → Website Settings → Location → Allow.'),
          h('li', null, h('strong', null, 'Computer: '), 'click the padlock left of the web address → Location → Allow.')),
        h('div', { class: 'd-flex gap-2 justify-content-center' }, again, h('button', { class: 'btn btn-outline-secondary', onclick: logout }, 'Sign out'))))));
    });
  }
}

let onlineSeen = null;
/** Administrator: a pop-up (and a short sound) the moment someone comes online, on every page. */
function watchOnline(me) {
  const holder = h('div', { class: 'mon-online-toast', 'aria-live': 'polite', 'data-mon-ignore': '' });
  document.body.appendChild(holder);
  onOnlineChange((list) => {
    const ids = new Set(list.map(u => u.id));
    if (onlineSeen === null) { onlineSeen = ids; return; }   // people already online when the page opened are not announced
    list.filter(u => !onlineSeen.has(u.id) && u.id !== me.userId).forEach(u => {
      const item = h('div', { class: 'item' }, h('span', { class: 'mon-dot online' }), h('span', null, h('strong', null, u.name), ' is online'),
        h('a', { class: 'ms-2 link-light small', href: 'live-monitor.html' }, 'Watch'));
      holder.appendChild(item);
      setTimeout(() => item.remove(), 8000);
      try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = 0.05; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.12); } catch { /* no sound */ }
      try { if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') new Notification('B-LED', { body: `${u.name} is online`, icon: 'assets/favicon.svg' }); } catch { /* optional */ }
    });
    onlineSeen = ids;
  });
}

/* ---------------------------------------------------------------- v1.10 push notifications */

const PUSH_HELP = {
  'ios-home-screen': 'On iPhone and iPad, notifications work only when B-LED is on the Home Screen: in Safari tap Share → "Add to Home Screen", open B-LED from the new icon, then turn notifications on there.',
  unsupported: 'This browser cannot show notifications. Use Chrome, Edge or Firefox (on iPhone: from the Home Screen).',
  blocked: 'Notifications are blocked for B-LED in this browser. Allow them in the site settings (padlock or "aA" next to the address), then come back here.'
};

/** A notification that arrives while B-LED is open in front: show it as a pop-up with a link. */
async function showForegroundPush(d) {
  const { toast } = await import('./ui.js');
  toast(h('span', null, h('strong', null, d.title || 'B-LED'), d.body ? ' · ' + d.body : '', d.link ? h('a', { class: 'ms-2 link-light', href: d.link }, 'Open') : null), 'info');
}

/** Once per device: a small banner offering to turn notifications on. "Not now" hides it; the menu still has it. */
function pushBanner(main, me) {
  const st = pushState();
  if (pushDismissed() || st === 'on' || st === 'blocked' || st === 'unsupported') return;
  const bar = h('div', { class: 'alert alert-info d-flex flex-wrap align-items-center gap-2 py-2 push-banner', role: 'status' },
    icon('bell'), h('span', { class: 'me-auto' }, st === 'ios-home-screen' ? 'Get B-LED notifications on this iPhone: add B-LED to the Home Screen first.' : 'Get B-LED notifications on this device, even when B-LED is closed.'),
    h('button', { class: 'btn btn-sm btn-primary', onclick: () => notificationsDialog(me, () => bar.remove()) }, st === 'ios-home-screen' ? 'How' : 'Turn on'),
    h('button', { class: 'btn btn-sm btn-outline-secondary', onclick: () => { pushNotNow(); bar.remove(); } }, 'Not now'));
  main.prepend(bar);
}

async function notificationsDialog(me, onOn) {
  const { modal, toast } = await import('./ui.js');
  const body = h('div');
  const m = modal({ title: 'Notifications', body });
  const render = (msg, kind) => {
    const st = pushState();
    const status = h('p', null, h('strong', null, 'On this device: '), st === 'on' ? 'On' : st === 'blocked' ? 'Blocked' : st === 'ios-home-screen' ? 'Add to Home Screen first' : st === 'unsupported' ? 'Not available' : 'Off');
    const what = h('div', { class: 'small text-muted mb-3' }, h('div', null, 'You are told about:'), h('ul', { class: 'mb-0' },
      h('li', null, 'new messages to you and new announcements'),
      h('li', null, 'your requests being approved or refused'),
      can(me, 'approvals.review') || me.roleId === 'CEO' ? h('li', null, 'approvals waiting for you and monthly reports submitted') : null,
      can(me, 'monitor.view') ? h('li', null, 'staff coming online') : null));
    const turnOn = h('button', { class: 'btn btn-primary', onclick: async () => {
      turnOn.disabled = true; turnOn.textContent = 'Turning on…';
      try {
        const r = await enablePush(me);
        render(r && r.configured === false ? 'This device is ready, but the server is not set up yet (FCM_SERVICE_ACCOUNT). Notifications start once it is.' : 'Notifications are on for this device.', r && r.configured === false ? 'warning' : 'success');
        if (onOn) onOn();
      } catch (e) { render(e.message || String(e), 'danger'); }
    } }, icon('bell', 'me-1'), 'Turn on notifications');
    const test = h('button', { class: 'btn btn-outline-primary', onclick: async () => {
      test.disabled = true;
      try { await call('push.test', {}); toast('Test sent. It should appear in a few seconds.'); } catch (e) { render(errorText(e), 'danger'); }
      test.disabled = false;
    } }, 'Send me a test');
    const off = h('button', { class: 'btn btn-outline-secondary', onclick: async () => { await disablePush(); render('Notifications are off for this device.', 'info'); } }, 'Turn off');
    mount(body, h('div', null, msg ? alertBox(msg, kind) : null, status, PUSH_HELP[st] ? h('p', { class: 'text-muted' }, PUSH_HELP[st]) : null, what,
      h('div', { class: 'd-flex flex-wrap gap-2' }, st === 'off' ? turnOn : null, st === 'on' ? test : null, st === 'on' ? off : null, h('button', { class: 'btn btn-link', onclick: () => m.close() }, 'Close'))));
  };
  render();
}
