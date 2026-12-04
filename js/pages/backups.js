import { boot, pageHeader } from '../layout.js';
import { h, icon, mount, card, dataTable, field, readForm, submit, modal, alertBox, errorText, badge } from '../ui.js';
import { call } from '../api.js';
import { fmtDateTime } from '../utilities.js';

boot({ page: 'backups', title: 'Backups', any: ['backups.manage'] }, async (main) => {
  const requests = h('div');
  const table = dataTable({
    search: false,
    load: async p => { const r = await call('admin.backups.list', p); renderRequests(r.restoreRequests || []); return r; },
    columns: [
      { key: 'CreatedAt', label: 'Created', type: 'datetime' },
      { key: 'BackupType', label: 'Type', type: 'badge' },
      { key: 'CreatedByName', label: 'By', hideSm: true },
      { key: 'Status', label: 'Status', type: 'badge' }],
    rowActions: r => r.Status === 'Completed' ? h('button', { class: 'btn btn-sm btn-outline-warning', onclick: () => restoreDialog(r) }, 'Request restore') : null,
    empty: { title: 'No backups yet', hint: 'Create the first backup now. A daily backup runs automatically once the triggers are installed.' }
  });

  function renderRequests(list) {
    mount(requests, list.length ? card('Restore requests', h('ul', { class: 'list-group list-group-flush' }, list.slice(0, 10).map(a => h('li', { class: 'list-group-item d-flex justify-content-between flex-wrap gap-2' },
      h('div', null, h('div', null, `Backup of ${fmtDateTime(JSON.parse(a.Payload || '{}').createdAt)}`), h('div', { class: 'small text-muted' }, `Requested ${fmtDateTime(a.RequestedAt)} · ${a.Note || ''}`),
        a.Status === 'Approved' ? h('div', { class: 'small mt-1' }, 'Approved. Run ', h('code', null, `restoreBackup('${a.ApprovalID}')`), ' from the Apps Script editor. See the operations manual.') : null),
      badge(a.Status)))), { cls: 'mt-3' }) : null);
  }

  async function create(btn) {
    if (await submit(btn, 'admin.backups.create', {}, { success: 'Backup created in the private Backups folder.' })) table.refresh();
  }

  function restoreDialog(b) {
    const f = h('form', null, field({ label: 'Why is a restore needed?', name: 'reason', type: 'textarea', required: true, max: 300 }));
    const err = h('div'), btn = h('button', { class: 'btn btn-warning' }, 'Send to CEO for approval');
    const m = modal({ title: 'Request a restore', body: h('div', null,
      alertBox(`Restoring replaces business data with the backup from ${fmtDateTime(b.CreatedAt)}. Anything recorded after that time is removed from the live sheets. A safety backup is taken first, and audit and security history is kept.`, 'warning'),
      f, err), footer: [btn] });
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(f);
      if (!ok) return;
      if (await submit(btn, 'admin.backups.restoreRequest', Object.assign({ backupId: b.BackupID }, values), { success: 'Restore request sent to the CEO.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); table.refresh(); }
    });
  }

  const createBtn = h('button', { class: 'btn btn-primary' }, icon('database-add', 'me-1'), 'Back up now');
  createBtn.addEventListener('click', () => create(createBtn));
  mount(main, pageHeader('Backups are private copies of the database spreadsheet in the B-LED Drive folder. Restores need CEO approval.', createBtn), card(null, table), requests);
});
