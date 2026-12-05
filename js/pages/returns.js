import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, dataTable, selectFilter, submit, modal, spinner, alertBox, errorText, confirmDialog, toast } from '../ui.js';
import { call } from '../api.js';
import { money, num, fmtDateTime, METHOD_LABEL } from '../utilities.js';
import { can } from '../permissions.js';

boot({ page: 'returns', title: 'Returns', any: ['returns.request', 'returns.approve'] }, async (main, me) => {
  const defs = [];
  if (can(me, 'returns.request')) defs.push({ id: 'new', label: 'New return', icon: 'plus-circle', render: () => newReturn(me) });
  defs.push({ id: 'requests', label: 'Return requests', icon: 'list-check', render: () => requests(me) });
  mount(main, tabs(defs, new URLSearchParams(location.search).get('invoice') ? 'new' : undefined));
});

function newReturn(me) {
  const inv = h('input', { class: 'form-control form-control-lg', id: 'inv', placeholder: 'BLED-INV-000123', autocomplete: 'off', value: new URLSearchParams(location.search).get('invoice') || '' });
  const out = h('div');
  const find = async (e) => {
    e && e.preventDefault();
    if (!inv.value.trim()) return;
    mount(out, spinner('Finding the sale…'));
    try { show(await call('sales.get', { invoiceNumber: inv.value.trim() })); } catch (err) { mount(out, alertBox(errorText(err), 'warning')); }
  };
  function show(sale) {
    const rows = sale.lines.map(l => {
      const left = l.quantity - l.returnedQuantity;
      const qty = h('input', { class: 'form-control', type: 'number', min: 0, max: left, value: 0, disabled: left <= 0 || null, 'aria-label': 'Quantity to return of ' + l.productName });
      const cond = h('select', { class: 'form-select', 'aria-label': 'Condition', disabled: left <= 0 || null }, h('option', { value: 'Sellable' }, 'Can be sold again'), h('option', { value: 'Damaged' }, 'Damaged / faulty'));
      return { l, left, qty, cond };
    });
    const reason = h('input', { class: 'form-control', id: 'reason', maxlength: 200, placeholder: 'For example: wrong fitting, faulty unit' });
    const method = h('select', { class: 'form-select', id: 'rm' }, Object.entries(METHOD_LABEL).map(([v, l]) => h('option', { value: v }, l)));
    const err = h('div');
    const btn = h('button', { class: 'btn btn-primary btn-lg' }, 'Review return');
    mount(out, card(`Sale ${sale.invoiceNumber} · ${fmtDateTime(sale.date)} · ${money(sale.total)}`, h('div', { class: 'stack' },
      h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
        h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Sold'), h('th', { class: 'text-end' }, 'Already returned'), h('th', null, 'Return now'), h('th', null, 'Condition'))),
        h('tbody', null, rows.map(r => h('tr', null, h('td', null, r.l.productName, h('div', { class: 'small text-muted' }, `${money(r.l.lineTotal)} for ${r.l.quantity}`)), h('td', { class: 'text-end' }, num(r.l.quantity)), h('td', { class: 'text-end' }, num(r.l.returnedQuantity)), h('td', { style: { width: '120px' } }, r.qty), h('td', { style: { minWidth: '180px' } }, r.cond)))))),
      h('div', { class: 'row g-3' }, h('div', { class: 'col-md-8' }, h('label', { class: 'form-label', for: 'reason' }, 'Reason', h('span', { class: 'text-danger ms-1' }, '*')), reason), h('div', { class: 'col-md-4' }, h('label', { class: 'form-label', for: 'rm' }, 'Refund by'), method)),
      h('p', { class: 'small text-muted mb-0' }, 'Only items that can be sold again go back into stock. The CEO approves every return before the refund is paid.'),
      err, h('div', null, btn))));
    btn.addEventListener('click', async () => {
      mount(err, null);
      const items = rows.map(r => ({ saleItemId: r.l.saleItemId, quantity: Number(r.qty.value) || 0, condition: r.cond.value, left: r.left, name: r.l.productName })).filter(i => i.quantity > 0);
      if (!items.length) { mount(err, alertBox('Enter how many of each item are being returned.', 'warning')); return; }
      const bad = items.find(i => i.quantity > i.left);
      if (bad) { mount(err, alertBox(`Only ${bad.left} ${bad.name} can still be returned.`, 'warning')); return; }
      if (!reason.value.trim()) { mount(err, alertBox('Enter the reason for the return.', 'warning')); reason.focus(); return; }
      if (!await confirmDialog({ title: 'Send this return for approval?', body: h('ul', null, items.map(i => h('li', null, `${i.quantity} × ${i.name} (${i.condition === 'Sellable' ? 'can be resold' : 'damaged'})`))), confirmText: 'Send for approval' })) return;
      const r = await submit(btn, 'returns.request', { saleId: sale.saleId, reason: reason.value.trim(), refundMethod: method.value, items: items.map(({ saleItemId, quantity, condition }) => ({ saleItemId, quantity, condition })) }, { onError: (e) => mount(err, alertBox(errorText(e))) });
      if (r) { mount(out, alertBox(r.approvedDirectly ? `Return approved. Refund due: ${money(r.refundAmount)}. Pay it from the returns list.` : `Return sent for approval. Refund due: ${money(r.refundAmount)}.`, 'success')); inv.value = ''; }
    });
  }
  const f = h('form', { class: 'row g-2 align-items-end mb-3', onsubmit: find }, h('div', { class: 'col-md-6' }, h('label', { class: 'form-label', for: 'inv' }, 'Invoice number from the receipt'), inv), h('div', { class: 'col-auto' }, h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, icon('search', 'me-1'), 'Find sale')));
  if (inv.value) setTimeout(find, 0);
  return h('div', null, f, out);
}

function requests(me) {
  const table = dataTable({
    search: true, searchPlaceholder: 'Invoice number or reason',
    filters: [selectFilter('status', 'Status', [{ value: '', label: 'All' }, { value: 'Pending', label: 'Waiting for approval' }, { value: 'Approved', label: 'Approved: refund to pay' }, { value: 'Refunded', label: 'Refunded' }, { value: 'Rejected', label: 'Rejected' }])],
    load: (p) => call('returns.list', p),
    columns: [
      { key: 'InvoiceNumber', label: 'Invoice' }, { key: 'ReturnDate', label: 'Requested', type: 'datetime' }, { key: 'Units', label: 'Units', type: 'number', align: 'end' },
      { key: 'RefundAmount', label: 'Refund', type: 'money', align: 'end' }, { key: 'RefundMethod', label: 'By', type: 'method', hideSm: true }, { key: 'Reason', label: 'Reason', hideSm: true },
      { key: 'RequestedByName', label: 'Requested by', hideSm: true }, { key: 'Status', label: 'Status', type: 'badge' }
    ],
    rowActions: (r) => [
      r.CanApprove ? h('button', { class: 'btn btn-sm btn-success me-1', onclick: () => decide(r, 'approve') }, 'Approve') : null,
      r.CanApprove ? h('button', { class: 'btn btn-sm btn-outline-danger me-1', onclick: () => decide(r, 'reject') }, 'Reject') : null,
      r.Status === 'Approved' && can(me, 'payments.create') ? h('button', { class: 'btn btn-sm btn-primary', onclick: () => payRefund(r) }, 'Pay refund') : null,
      r.Status === 'Pending' && !r.CanApprove ? h('span', { class: 'small text-muted' }, 'Waiting for CEO') : null
    ],
    empty: { title: 'No return requests' }
  });
  async function decide(r, decision) {
    if (!await confirmDialog({ title: decision === 'approve' ? 'Approve this return?' : 'Reject this return?', body: `${r.Units} unit(s) on ${r.InvoiceNumber}. Refund ${money(r.RefundAmount)}.`, confirmText: decision === 'approve' ? 'Approve' : 'Reject', danger: decision === 'reject' })) return;
    try { await call('returns.approve', { returnId: r.ReturnID, decision }, { requestId: crypto.randomUUID() }); toast(decision === 'approve' ? 'Return approved.' : 'Return rejected.'); table.refresh(); } catch (e) { toast(errorText(e), 'danger'); }
  }
  function payRefund(r) {
    const ref = h('input', { class: 'form-control', id: 'rref', maxlength: 60 });
    const btn = h('button', { class: 'btn btn-primary' }, 'Refund paid');
    const m = modal({ title: 'Pay refund', body: h('div', null, h('p', null, `Give the customer `, h('strong', null, money(r.RefundAmount)), ` by ${METHOD_LABEL[r.RefundMethod].toLowerCase()}.`),
      r.RefundMethod === 'CASH' ? h('p', { class: 'small text-muted' }, 'The cash is taken from your open cash drawer.') : h('div', null, h('label', { class: 'form-label', for: 'rref' }, 'Transaction reference'), ref)), footer: [btn] });
    btn.addEventListener('click', async () => { if (await submit(btn, 'returns.refund', { returnId: r.ReturnID, reference: ref.value.trim() }, { success: 'Refund recorded.' })) { m.close(); table.refresh(); } });
  }
  return card(null, table);
}
