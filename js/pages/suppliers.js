import { boot } from '../layout.js';
import { h, icon, mount, card, dataTable, field, readForm, submit, modal, alertBox, errorText, selectFilter } from '../ui.js';
import { call } from '../api.js';
import { can } from '../permissions.js';

boot({ page: 'suppliers', title: 'Suppliers', any: ['suppliers.view'] }, async (main, me) => {
  const cols = [
    { key: 'SupplierName', label: 'Supplier', render: r => h('div', null, h('div', { class: 'fw-semibold' }, r.SupplierName), h('div', { class: 'small text-muted' }, r.ContactPerson || '')) },
    { key: 'Phone', label: 'Phone' }, { key: 'Email', label: 'Email', hideSm: true }, { key: 'PaymentTerms', label: 'Terms', hideSm: true },
    { key: 'LeadTimeDays', label: 'Lead time (days)', type: 'number', align: 'end', hideSm: true }, { key: 'Status', label: 'Status', type: 'badge' }
  ];
  if (can(me, 'supplierpayments.create')) cols.splice(5, 0, { key: 'Balance', label: 'Balance due', type: 'money', align: 'end' });
  const table = dataTable({
    searchPlaceholder: 'Supplier, contact, phone or email',
    filters: [selectFilter('status', 'Status', [{ value: '', label: 'Active and inactive' }, { value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }])],
    toolbar: can(me, 'suppliers.manage') ? h('button', { class: 'btn btn-primary ms-auto', onclick: () => edit(null) }, icon('plus-lg', 'me-1'), 'Add supplier') : null,
    load: (p) => call('suppliers.list', p), columns: cols, onRow: can(me, 'suppliers.manage') ? (r) => edit(r) : null,
    empty: { title: 'No suppliers yet' }
  });
  function edit(s) {
    const f = h('form', { class: 'row' },
      field({ label: 'Supplier name', name: 'supplierName', required: true, value: s?.SupplierName, col: 'col-md-8', max: 120 }),
      field({ label: 'Lead time (days)', name: 'leadTimeDays', type: 'number', min: 0, value: s?.LeadTimeDays ?? 14, col: 'col-md-4', help: 'Days from order to delivery.' }),
      field({ label: 'Contact person', name: 'contactPerson', value: s?.ContactPerson, col: 'col-md-6', max: 80 }),
      field({ label: 'Phone', name: 'phone', value: s?.Phone, col: 'col-md-6', type: 'tel', max: 30 }),
      field({ label: 'Email', name: 'email', value: s?.Email, col: 'col-md-6', type: 'email', max: 120 }),
      field({ label: 'Payment terms', name: 'paymentTerms', value: s?.PaymentTerms, col: 'col-md-6', placeholder: '30 days', max: 60 }),
      field({ label: 'Address', name: 'address', value: s?.Address, col: 'col-12', max: 200 }),
      s ? field({ label: 'Status', name: 'status', type: 'select', placeholder: false, value: s.Status, col: 'col-md-6', options: [{ value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }] }) : null);
    const err = h('div');
    const btn = h('button', { class: 'btn btn-primary' }, s ? 'Save changes' : 'Add supplier');
    const m = modal({ title: s ? 'Edit supplier' : 'Add supplier', body: h('div', null, f, err), footer: [btn], size: 'modal-lg' });
    btn.addEventListener('click', async () => {
      const { values, ok } = readForm(f);
      if (!ok) return;
      if (s) { values.supplierId = s.SupplierID; values.version = s.Version; }
      if (await submit(btn, s ? 'suppliers.update' : 'suppliers.create', values, { success: 'Supplier saved.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); table.refresh(); }
    });
  }
  mount(main, card(null, table));
});
