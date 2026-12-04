import { boot } from '../layout.js';
import { h, mount, card, dataTable, selectFilter, submit, confirmDialog } from '../ui.js';
import { call } from '../api.js';

boot({ page: 'sessions', title: 'Sessions', any: ['sessions.manage'] }, async (main) => {
  const table = dataTable({
    search: false,
    filters: [selectFilter('all', 'Show', [{ value: '', label: 'Signed in now' }, { value: '1', label: 'All sessions' }])],
    load: p => call('admin.sessions.list', Object.assign({}, p, { all: p.all === '1' })),
    columns: [
      { key: 'UserName', label: 'User', render: r => h('span', null, r.UserName, r.IsCurrent ? h('span', { class: 'badge text-bg-light ms-2' }, 'This session') : null) },
      { key: 'CreatedAt', label: 'Signed in', type: 'datetime' },
      { key: 'LastActivity', label: 'Last activity', type: 'datetime' },
      { key: 'ExpiresAt', label: 'Expires', type: 'datetime', hideSm: true },
      { key: 'Status', label: 'Status', type: 'badge' }],
    rowActions: r => r.Status === 'Active' && !r.IsCurrent ? h('button', { class: 'btn btn-sm btn-outline-danger', onclick: () => revoke(r) }, 'Sign out') : null,
    empty: { title: 'No one is signed in' }
  });
  async function revoke(r) {
    if (!await confirmDialog({ title: `Sign out ${r.UserName}?`, body: 'This device is signed out at once. Unsaved work on it is lost.', confirmText: 'Sign out', danger: true })) return;
    if (await submit(h('button'), 'admin.sessions.revoke', { sessionId: r.SessionID }, { success: 'Session ended.' })) table.refresh();
  }
  mount(main, h('p', { class: 'text-muted' }, 'Sessions end automatically after the idle timeout or the maximum session length. Only a fingerprint of each session key is stored.'), card(null, table));
});
