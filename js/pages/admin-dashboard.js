import { boot } from '../layout.js';
import { h, icon, mount, card, stat, alertBox, errorText, spinner } from '../ui.js';
import { call } from '../api.js';
import { onDataChange } from '../live.js';
import { fmtDateTime, words } from '../utilities.js';
import { healthList } from '../../components/health.js';

boot({ page: 'admin-dashboard', title: 'Admin console', any: ['system.health'] }, async (main, me) => {
  mount(main, spinner());
  const render = async (quiet) => {
  let r;
  try { r = await call('admin.system.health'); } catch (e) { if (quiet !== true) mount(main, alertBox(errorText(e))); return; }
  const c = r.counts;
  const can = (p) => me.permissions.includes(p);
  const quick = [
    can('monitor.view') ? ['broadcast', 'Live monitor: who is online and what they do', 'live-monitor.html'] : null,
    can('purchases.create') ? ['file-earmark-arrow-up', 'Import a supply (delivery list in €, $ or D)', 'supplies.html'] : null,
    can('supplies.receive') ? ['upc-scan', 'Receive a delivery (scan items)', 'supplies.html'] : null,
    can('products.manage') ? ['lightbulb', 'Add or edit products', 'products.html'] : null,
    can('suppliers.manage') ? ['building', 'Suppliers', 'suppliers.html'] : null,
    ['person-plus', 'Add a user', 'users.html'], ['database-check', 'Back up now', 'backups.html'], ['shield-exclamation', 'Security log', 'security-logs.html']].filter(Boolean);
  const sec = r.recentSecurity.length ? h('ul', { class: 'list-unstyled small mb-0' }, r.recentSecurity.map(s => h('li', { class: 'mb-2 d-flex justify-content-between gap-2' },
    h('span', null, words(s.EventType), h('span', { class: 'text-muted' }, ` · ${s.Description || ''}`)), h('span', { class: 'text-muted text-nowrap' }, fmtDateTime(s.Timestamp))))) : h('p', { class: 'small text-muted mb-0' }, 'No events yet.');
  mount(main,
    h('p', { class: 'text-muted' }, `Welcome, ${me.fullName}. You manage users and the system, record products, supplies and suppliers, and watch live activity. Sales figures and finance are not available to this role.`),
    h('div', { class: 'row g-3 mb-3' },
      h('div', { class: 'col-6 col-lg-3' }, stat('Active users', `${c.activeUsers} of ${c.users}`, { iconName: 'people', href: 'users.html' })),
      h('div', { class: 'col-6 col-lg-3' }, stat('Signed in now', String(c.activeSessions), { iconName: 'pc-display', href: 'sessions.html' })),
      h('div', { class: 'col-6 col-lg-3' }, stat('Security alerts (24 h)', String(c.securityEvents24h), { iconName: 'shield-exclamation', tone: c.securityEvents24h ? 'danger' : 'primary', href: 'security-logs.html' })),
      h('div', { class: 'col-6 col-lg-3' }, stat('Last backup', r.lastBackupAt ? fmtDateTime(r.lastBackupAt) : 'Never', { iconName: 'database-check', tone: r.lastBackupAt ? 'primary' : 'warning', href: 'backups.html' }))),
    h('div', { class: 'row g-3' },
      h('div', { class: 'col-lg-7' }, card('System health', healthList(r.checks), { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'system-health.html' }, 'Details') })),
      h('div', { class: 'col-lg-5' },
        card('Quick actions', h('div', { class: 'd-grid gap-2' }, quick.map(([i, l, href]) => h('a', { class: 'btn btn-outline-secondary text-start', href }, icon(i, 'me-2'), l))), { cls: 'mb-3' }),
        card('Recent security events', sec))));
  };
  await render();
  onDataChange(() => render(true));
});
