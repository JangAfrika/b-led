import { boot } from '../layout.js';
import { h, icon, mount, card, dataTable, selectFilter, dateFilter, field, readForm, submit, modal, alertBox, errorText, confirmDialog, spinner } from '../ui.js';
import { call } from '../api.js';
import { money, METHOD_LABEL } from '../utilities.js';
import { can } from '../permissions.js';
import { EMBEDDED } from '../config.js';

boot({ page: 'expenses', title: 'Expenses', any: ['expenses.create', 'expenses.approve'] }, async (main, me) => {
  const cats = await call('expenses.categories', {});
  const table = dataTable({
    searchPlaceholder: 'Description',
    filters: [selectFilter('status', 'Status', [{ value: '', label: 'All' }, { value: 'Pending', label: 'Waiting for approval' }, { value: 'Approved', label: 'Approved' }, { value: 'Rejected', label: 'Rejected' }]),
      selectFilter('categoryId', 'Category', [{ value: '', label: 'All categories' }].concat(cats.map(c => ({ value: c.ExpenseCategoryID, label: c.CategoryName })))), dateFilter('from', 'From'), dateFilter('to', 'To')],
    toolbar: can(me, 'expenses.create') ? h('button', { class: 'btn btn-primary ms-auto', onclick: create }, icon('plus-lg', 'me-1'), 'Record expense') : null,
    load: (p) => call('expenses.list', p),
    columns: [{ key: 'ExpenseDate', label: 'Date', type: 'date' }, { key: 'CategoryName', label: 'Category' }, { key: 'Description', label: 'Description' }, { key: 'PaymentMethod', label: 'Paid by', type: 'method', hideSm: true }, { key: 'RecordedByName', label: 'Recorded by', hideSm: true }, { key: 'Amount', label: 'Amount', type: 'money', align: 'end' }, { key: 'Status', label: 'Status', type: 'badge' }],
    rowActions: r => [r.AttachmentID ? h('button', { class: 'btn btn-sm btn-outline-secondary me-1', onclick: () => viewFile(r.AttachmentID), 'aria-label': 'View receipt' }, icon('paperclip')) : null,
      r.CanApprove ? [h('button', { class: 'btn btn-sm btn-success me-1', onclick: () => decide(r, 'approve') }, 'Approve'), h('button', { class: 'btn btn-sm btn-outline-danger', onclick: () => decide(r, 'reject') }, 'Reject')] : null],
    empty: { title: 'No expenses found' },
    footer: res => h('div', { class: 'text-end small fw-semibold mt-2' }, `Approved ${money(res.totals.approved)} · Waiting ${money(res.totals.pending)}`)
  });
  mount(main, h('p', { class: 'text-muted' }, 'Operating expenses such as rent, salaries and utilities. Freight and import costs for stock belong on the supplier invoice instead.'), card(null, table));

  async function decide(r, decision) {
    if (!await confirmDialog({ title: decision === 'approve' ? 'Approve expense?' : 'Reject expense?', body: `${r.Description}: ${money(r.Amount)}`, confirmText: decision === 'approve' ? 'Approve' : 'Reject', danger: decision === 'reject' })) return;
    if (await submit(h('button'), 'expenses.approve', { expenseId: r.ExpenseID, decision }, { success: decision === 'approve' ? 'Expense approved.' : 'Expense rejected.' })) table.refresh();
  }
  function create() {
    const f = h('form', { class: 'row' },
      field({ label: 'Category', name: 'expenseCategoryId', type: 'select', required: true, col: 'col-md-6', options: cats.map(c => ({ value: c.ExpenseCategoryID, label: c.CategoryName })) }),
      field({ label: 'Amount', name: 'amount', money: true, required: true, col: 'col-md-6' }),
      field({ label: 'Description', name: 'description', required: true, col: 'col-12', max: 200 }),
      field({ label: 'Date', name: 'expenseDate', type: 'date', required: true, col: 'col-md-6', value: new Date().toISOString().slice(0, 10) }),
      field({ label: 'Paid by', name: 'paymentMethod', type: 'select', required: true, col: 'col-md-6', options: Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label })) }));
    const file = h('input', { class: 'form-control', type: 'file', id: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp' });
    f.append(h('div', { class: 'col-12 mb-3' }, h('label', { class: 'form-label', for: 'file' }, 'Receipt photo or PDF ', h('span', { class: 'text-muted small' }, '(optional, up to 5 MB)')), file));
    const err = h('div');
    const btn = h('button', { class: 'btn btn-primary' }, 'Save expense');
    const m = modal({ title: 'Record an expense', body: h('div', null, f, err), footer: [btn] });
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(f, { amount: { money: true } });
      if (!ok) return;
      if (file.files[0]) {
        const fl = file.files[0];
        if (fl.size > 5 * 1024 * 1024) { mount(err, alertBox('The file is larger than 5 MB.', 'warning')); return; }
        const base64 = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1]); rd.onerror = rej; rd.readAsDataURL(fl); });
        const up = await submit(btn, 'files.upload', { folder: 'Expenses', fileName: fl.name, mimeType: fl.type, base64 }, { onError: e => mount(err, alertBox(errorText(e))) });
        if (!up) return;
        values.attachmentId = up.id;
        file.value = '';
      }
      const r = await submit(btn, 'expenses.create', values, { onError: e => mount(err, alertBox(errorText(e))) });
      if (r) { m.close(); table.refresh(); }
    });
  }
  async function viewFile(id) {
    const box = h('div', null, spinner());
    modal({ title: 'Receipt file', body: box, size: 'modal-lg' });
    try {
      const f = await call('files.get', { attachmentId: id });
      const bytes = Uint8Array.from(atob(f.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: f.mimeType }));
      mount(box, f.mimeType.startsWith('image/') ? h('img', { src: url, alt: f.fileName, class: 'img-fluid rounded' })
        : EMBEDDED ? h('p', null, `${f.fileName} (PDF). Open it from the installed B-LED site to view it.`) : h('a', { href: url, target: '_blank', rel: 'noopener', class: 'btn btn-primary' }, icon('file-earmark-pdf', 'me-1'), 'Open ' + f.fileName));
    } catch (e) { mount(box, alertBox(errorText(e))); }
  }
});
