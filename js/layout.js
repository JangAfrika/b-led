// Application shell: collapsible sidebar, top bar, role-based navigation.
import { h, icon, mount, spinner, alertBox, errorText, confirmDialog } from './ui.js';
import { requireAuth, logout } from './auth.js';
import { navFor, canAny, homeFor } from './permissions.js';
import { DEMO } from './config.js';
import { store } from './utilities.js';
import { call, demoApi } from './api.js';
import { startLive, onDataChange, onMessageChange } from './live.js';

const prefs = store('local');

export async function boot({ page, title, any }, render) {
  const app = document.getElementById('app');
  mount(app, spinner('Opening B-LED…'));
  let me;
  try { me = await requireAuth(); }
  catch (e) { mount(app, h('div', { class: 'container py-5' }, alertBox(errorText(e)), h('a', { class: 'btn btn-primary', href: 'index.html' }, 'Go to sign in'))); return; }
  if (any && !canAny(me, any)) { location.replace(homeFor(me)); return; }
  const main = h('main', { id: 'main', class: 'content', tabindex: '-1' });
  mount(app, shell(me, page, title, main));
  document.title = `${title} · B-LED`;
  try { await render(main, me); }
  catch (e) { mount(main, alertBox(errorText(e))); console.error(e); }
  refreshBadges(me);
  startLive();
  onDataChange(() => refreshBadges(me));
  refreshMessageBadge();
  onMessageChange(refreshMessageBadge);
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
    h('div', { class: 'brand' }, h('span', { class: 'brand-logo' }, h('img', { src: 'assets/bled-logo.jpg', alt: 'Barcelona LED' })), h('img', { class: 'brand-icon', src: 'assets/favicon.svg', alt: 'Barcelona LED', width: 40, height: 40 }), h('div', { class: 'brand-text' }, h('strong', null, 'B-LED Management System'))),
    nav,
    h('button', { class: 'btn btn-sm collapse-btn d-none d-lg-flex', 'aria-label': 'Collapse menu', onclick: () => { sidebar.classList.toggle('collapsed'); prefs.set('bled.sidebarCollapsed', sidebar.classList.contains('collapsed')); } }, icon('chevron-double-left'), h('span', { class: 'nav-text' }, 'Collapse menu')));
  const backdrop = h('div', { class: 'sidebar-backdrop', onclick: () => document.body.classList.remove('nav-open') });
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'btn btn-light d-lg-none', 'aria-label': 'Open menu', onclick: () => document.body.classList.toggle('nav-open') }, icon('list')),
    h('h1', { class: 'page-title' }, title),
    DEMO ? h('button', { class: 'btn btn-sm btn-warning demo-pill', onclick: () => demoMenu(me), title: 'Demo mode: test data only' }, icon('beaker', 'me-1'), 'Demo') : null,
    h('div', { class: 'dropdown ms-auto' },
      h('button', { class: 'btn btn-light dropdown-toggle user-btn', 'data-bs-toggle': 'dropdown', 'aria-expanded': 'false' }, icon('person-circle', 'me-2'), h('span', { class: 'd-none d-sm-inline' }, me.fullName), h('span', { class: 'badge text-bg-primary ms-2 d-none d-md-inline' }, me.roleName)),
      h('ul', { class: 'dropdown-menu dropdown-menu-end' },
        h('li', null, h('span', { class: 'dropdown-item-text small text-muted' }, me.email)),
        h('li', null, h('hr', { class: 'dropdown-divider' })),
        h('li', null, h('button', { class: 'dropdown-item', onclick: () => passwordDialog(me) }, icon('key', 'me-2'), me.hasPassword ? 'Change password' : 'Set a password')),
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

async function demoMenu(me) {
  const demo = await demoApi();
  const users = demo.fixtureUsers();
  const body = h('div', null,
    h('p', null, 'This is a demo with test data only. Nothing here touches the real B-LED spreadsheet.'),
    h('div', { class: 'list-group mb-3' }, users.map(u => h('button', { class: 'list-group-item list-group-item-action d-flex justify-content-between' + (u.email === me.email ? ' active' : ''), onclick: async () => { const { demoLogin } = await import('./auth.js'); const m = await demoLogin(u.email); location.href = homeFor(m); } },
      h('span', null, u.name), h('small', null, u.role)))),
    h('button', { class: 'btn btn-outline-danger btn-sm', onclick: async () => { if (await confirmDialog({ title: 'Reset demo data?', body: 'All demo changes in this browser will be lost.', confirmText: 'Reset', danger: true })) { demo.reset(); location.href = 'index.html'; } } }, icon('arrow-repeat', 'me-1'), 'Reset demo data'));
  const { modal } = await import('./ui.js');
  modal({ title: 'Demo: switch user', body });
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
