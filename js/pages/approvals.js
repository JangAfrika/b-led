import { boot } from '../layout.js';
import { h, icon, mount, card, spinner, alertBox, errorText, submit, modal, emptyState, toast } from '../ui.js';
import { call } from '../api.js';
import { money, fmtDateTime } from '../utilities.js';

const TYPE = { RETURN: ['Customer returns', 'arrow-counterclockwise'], ADJUSTMENT: ['Stock adjustments and count differences', 'sliders'], PRICE: ['Price changes', 'tags'], EXPENSE: ['Expenses', 'receipt'], SUPPLIER_RETURN: ['Supplier returns and claims', 'truck'], PERMISSION_GRANT: ['Permission grants', 'key'], BACKUP_RESTORE: ['Backup restores', 'database-exclamation'], SETTING_CHANGE: ['Policy setting changes', 'gear'], MONTHLY_REPORT: ['Monthly reports', 'calendar-check'] };

boot({ page: 'approvals', title: 'Approvals', any: ['approvals.review'] }, async (main) => {
  const box = h('div', null, spinner());
  mount(main, h('p', { class: 'text-muted' }, 'Everything here waits for your decision. You cannot approve a request you made yourself.'), box);
  async function load() {
    let r;
    try { r = await call('ceo.approvals.review', { op: 'list' }); } catch (e) { mount(box, alertBox(errorText(e))); return; }
    if (!r.items.length) { mount(box, card(null, emptyState('Nothing is waiting for approval', 'New requests from staff and the administrator appear here.'))); return; }
    const groups = {};
    r.items.forEach(i => { (groups[i.type] = groups[i.type] || []).push(i); });
    mount(box, h('div', { class: 'stack' }, Object.keys(groups).map(t => card(h('span', null, icon(TYPE[t][1], 'me-2'), TYPE[t][0], h('span', { class: 'badge text-bg-warning ms-2' }, groups[t].length)),
      h('ul', { class: 'list-group list-group-flush' }, groups[t].map(i => h('li', { class: 'list-group-item d-flex flex-wrap justify-content-between gap-3 align-items-center' },
        h('div', { class: 'min-w-0' }, h('div', { class: 'fw-semibold' }, i.title), h('div', { class: 'small' }, i.detail), h('div', { class: 'small text-muted' }, `Requested by ${i.requestedBy} · ${fmtDateTime(i.requestedAt)}`)),
        h('div', { class: 'd-flex align-items-center gap-2' }, i.amount !== null && i.amount !== undefined ? h('span', { class: 'fw-semibold tabular me-2' }, money(i.amount)) : null,
          i.type === 'MONTHLY_REPORT' ? h('a', { class: 'btn btn-primary btn-sm', href: 'monthly-reports.html' }, icon('eye', 'me-1'), 'Open and review')
          : i.canDecide ? [h('button', { class: 'btn btn-success btn-sm', onclick: () => decide(i, 'approve') }, icon('check-lg', 'me-1'), 'Approve'), h('button', { class: 'btn btn-outline-danger btn-sm', onclick: () => decide(i, 'reject') }, 'Reject')]
            : h('span', { class: 'small text-muted' }, i.ownRequest ? 'Your request: another approver must decide' : 'Not yours to decide')))))))));
  }
  function decide(i, decision) {
    const note = h('textarea', { class: 'form-control', id: 'note', rows: 2, maxlength: 200 });
    const btn = h('button', { class: 'btn ' + (decision === 'approve' ? 'btn-success' : 'btn-danger') }, decision === 'approve' ? 'Approve' : 'Reject');
    const m = modal({ title: decision === 'approve' ? 'Approve this request?' : 'Reject this request?', body: h('div', null, h('p', { class: 'fw-semibold' }, i.title), h('p', null, i.detail), i.type === 'BACKUP_RESTORE' && decision === 'approve' ? alertBox('After approval the administrator runs the restore. Current data will be replaced by the backup (a safety copy is taken first).', 'warning') : null, h('label', { class: 'form-label', for: 'note' }, 'Note (optional)'), note), footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Go back'), btn] });
    btn.addEventListener('click', async () => { if (await submit(btn, 'ceo.approvals.decide', { type: i.type, id: i.id, decision, note: note.value.trim() }, { success: decision === 'approve' ? 'Approved.' : 'Rejected.' })) { m.close(); load(); } });
  }
  load();
});
