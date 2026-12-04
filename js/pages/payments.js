import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, dataTable, dateFilter, selectFilter, field, readForm, submit, modal, spinner, alertBox, errorText, stat, confirmDialog, emptyState } from '../ui.js';
import { call } from '../api.js';
import { money, num, fmtDateTime, METHOD_LABEL } from '../utilities.js';
import { can } from '../permissions.js';

boot({ page: 'payments', title: 'Payments & cash', any: ['sales.view', 'supplierpayments.create', 'cash.operate'] }, async (main, me) => {
  const defs = [];
  if (can(me, 'cash.operate')) defs.push({ id: 'cash', label: 'My cash drawer', icon: 'cash-coin', render: () => drawer() });
  if (can(me, 'sales.view')) defs.push({ id: 'customer', label: 'Customer payments', icon: 'people', render: () => customerPayments(me) });
  if (can(me, 'supplierpayments.create')) defs.push({ id: 'supplier', label: 'Supplier payments', icon: 'truck', render: () => supplierPayments() });
  mount(main, tabs(defs));
});

function drawer() {
  const box = h('div', null, spinner());
  async function load() {
    let c;
    try { c = await call('cash.current', {}); } catch (e) { mount(box, alertBox(errorText(e))); return; }
    if (!c.open) {
      const f = h('form', { class: 'row' }, field({ label: 'Cash in the drawer now', name: 'openingBalance', money: true, required: true, help: 'Count the notes and coins before your first sale.', col: 'col-md-6' }));
      const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('unlock', 'me-1'), 'Open cash drawer');
      f.appendChild(h('div', { class: 'col-12' }, btn));
      f.addEventListener('submit', async (e) => { e.preventDefault(); const { values, ok } = readForm(f, { openingBalance: { money: true } }); if (ok && await submit(btn, 'cash.open', values, { success: 'Cash drawer opened.' })) load(); });
      mount(box, card('Your cash drawer is closed', h('div', null, h('p', { class: 'text-muted' }, 'Open your drawer at the start of your shift. Cash sales and cash refunds are added to it automatically.'), f)));
      return;
    }
    const f = h('form', { class: 'row' }, field({ label: 'Cash you counted', name: 'actualClosingBalance', money: true, required: true, col: 'col-md-6', help: 'Count everything in the drawer, then enter the total.' }));
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('lock', 'me-1'), 'Close drawer');
    f.appendChild(h('div', { class: 'col-12' }, btn));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { values, ok } = readForm(f, { actualClosingBalance: { money: true } });
      if (!ok) return;
      const diff = values.actualClosingBalance - c.expected;
      if (!await confirmDialog({ title: 'Close your cash drawer?', body: h('div', null, h('p', null, `Expected: ${money(c.expected)}. Counted: ${money(values.actualClosingBalance)}.`), h('p', { class: diff === 0 ? 'text-success fw-semibold' : 'text-danger fw-semibold' }, diff === 0 ? 'The drawer balances.' : `Difference: ${money(diff, { signed: true })}. It will be recorded for the CEO.`)), confirmText: 'Close drawer' })) return;
      const r = await submit(btn, 'cash.close', values, { success: 'Cash drawer closed.' });
      if (r) load();
    });
    mount(box, h('div', { class: 'stack' },
      h('div', { class: 'stat-grid' },
        stat('Opened with', money(c.session.OpeningBalance), { iconName: 'unlock', hint: fmtDateTime(c.session.OpeningDateTime) }),
        stat('Cash in', money(c.cashIn), { iconName: 'arrow-down-circle', tone: 'success' }),
        stat('Cash out', money(c.cashOut), { iconName: 'arrow-up-circle', tone: 'warning', hint: 'Refunds and payouts' }),
        stat('Expected in drawer', money(c.expected), { iconName: 'cash-stack', tone: 'info' })),
      card('Close the drawer at the end of your shift', f)));
  }
  load();
  return box;
}

function customerPayments(me) {
  const methods = [{ value: '', label: 'All methods' }].concat(me.settings.paymentMethods.map(m => ({ value: m, label: METHOD_LABEL[m] })));
  return card(null, dataTable({
    searchPlaceholder: 'Invoice, receipt or reference number',
    filters: [dateFilter('from', 'From'), dateFilter('to', 'To'), selectFilter('method', 'Method', methods)],
    load: (p) => call('payments.list', p),
    columns: [
      { key: 'ReceiptNumber', label: 'Receipt' }, { key: 'InvoiceNumber', label: 'Invoice' }, { key: 'PaymentDate', label: 'Date', type: 'datetime' },
      { key: 'PaymentMethod', label: 'Method', type: 'method' }, { key: 'ReferenceNumber', label: 'Reference', hideSm: true },
      { key: 'ReceivedByName', label: 'Received by', hideSm: true }, { key: 'Amount', label: 'Amount', type: 'money', align: 'end' }
    ],
    empty: { title: 'No payments in this period' },
    footer: (res) => h('div', { class: 'd-flex flex-wrap gap-3 justify-content-end small fw-semibold mt-2' }, Object.entries(res.totals || {}).map(([k, v]) => h('span', null, `${METHOD_LABEL[k] || k}: ${money(v)}`)))
  }));
}

function supplierPayments() {
  const open = h('div', null, spinner());
  const paidTable = h('div');
  async function load() {
    try {
      const r = await call('purchases.list', { pageSize: 200 });
      const unpaid = r.items.filter(p => p.Balance > 0);
      mount(open, unpaid.length ? h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
        h('thead', null, h('tr', null, h('th', null, 'Supplier'), h('th', null, 'Invoice'), h('th', { class: 'text-end' }, 'Total'), h('th', { class: 'text-end' }, 'Paid'), h('th', { class: 'text-end' }, 'Balance'), h('th'))),
        h('tbody', null, unpaid.map(p => h('tr', null, h('td', null, p.SupplierName), h('td', null, p.InvoiceNumber, h('div', { class: 'small text-muted' }, p.PurchaseNumber)), h('td', { class: 'text-end tabular' }, money(p.TotalAmount)), h('td', { class: 'text-end tabular' }, money(p.PaidAmount)), h('td', { class: 'text-end tabular fw-semibold' }, money(p.Balance)),
          h('td', { class: 'text-end' }, h('button', { class: 'btn btn-sm btn-primary', onclick: () => pay(p) }, 'Record payment'))))))) : emptyState('No unpaid supplier invoices'));
      const pays = await call('payments.list', { pageSize: 1 });
      const sp = pays.supplierPayments || [];
      mount(paidTable, sp.length ? h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm' }, h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Invoice'), h('th', null, 'Method'), h('th', null, 'Reference'), h('th', { class: 'text-end' }, 'Amount'))),
        h('tbody', null, sp.map(p => h('tr', null, h('td', null, fmtDateTime(p.PaymentDate)), h('td', null, p.InvoiceNumber), h('td', null, METHOD_LABEL[p.Method]), h('td', null, p.Reference), h('td', { class: 'text-end tabular' }, money(p.Amount))))))) : emptyState('No supplier payments recorded'));
    } catch (e) { mount(open, alertBox(errorText(e))); }
  }
  function pay(p) {
    const f = h('form', null,
      h('p', null, `${p.SupplierName}, invoice ${p.InvoiceNumber}. Balance due: `, h('strong', null, money(p.Balance))),
      field({ label: 'Amount paid', name: 'amount', money: true, required: true, value: p.Balance }),
      field({ label: 'Method', name: 'method', type: 'select', required: true, options: Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label })), value: 'BANK' }),
      field({ label: 'Reference', name: 'reference', help: 'Required for bank and mobile money payments.' }),
      field({ label: 'Payment date', name: 'paymentDate', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) }));
    const btn = h('button', { class: 'btn btn-primary' }, 'Save payment');
    const m = modal({ title: 'Pay supplier', body: f, footer: [btn] });
    btn.addEventListener('click', async () => {
      const { values, ok } = readForm(f, { amount: { money: true } });
      if (!ok) return;
      const r = await submit(btn, 'payments.create', Object.assign({ kind: 'supplier', purchaseId: p.PurchaseID }, values), { success: 'Supplier payment saved.' });
      if (r) { m.close(); load(); }
    });
  }
  load();
  return h('div', { class: 'stack' }, card('Unpaid supplier invoices', open), card('Payments made', paidTable));
}
