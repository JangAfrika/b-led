import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, dataTable, selectFilter, dateFilter, field, readForm, submit, modal, spinner, alertBox, errorText, combobox, badge, confirmDialog } from '../ui.js';
import { call } from '../api.js';
import { money, num, fmtDateTime, words } from '../utilities.js';
import { can } from '../permissions.js';

const TYPE_LABEL = { OPENING: 'Opening stock', RECEIPT: 'Delivery received', SALE: 'Sale', RETURN_RESTOCK: 'Customer return', SUPPLIER_RETURN: 'Returned to supplier', WRITE_OFF: 'Write-off', ADJUSTMENT: 'Adjustment', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in' };

boot({ page: 'inventory', title: 'Stock', any: ['inventory.view'] }, async (main, me) => {
  const locations = await call('locations.list', {});
  const locOpts = [{ value: '', label: 'All locations' }].concat(locations.map(l => ({ value: l.LocationID, label: l.LocationName })));
  const defs = [
    { id: 'stock', label: 'Stock on hand', icon: 'boxes', render: () => stockTab(me, locOpts) },
    { id: 'movements', label: 'Movements', icon: 'arrow-left-right', render: () => movementsTab(me, locOpts) }
  ];
  if (can(me, 'inventory.transfer') && locations.length > 1) defs.push({ id: 'transfer', label: 'Transfer', icon: 'signpost-split', render: () => transferTab(locations) });
  if (can(me, 'adjustments.request') || can(me, 'adjustments.approve')) defs.push({ id: 'adjustments', label: 'Adjustments', icon: 'sliders', render: () => adjustmentsTab(me, locations) });
  mount(main, tabs(defs));
});

function stockTab(me, locOpts) {
  const cost = can(me, 'inventory.cost.view');
  const cols = [
    { key: 'ProductName', label: 'Product', render: r => h('div', null, h('div', { class: 'fw-semibold' }, r.ProductName), h('div', { class: 'small text-muted' }, `${r.SKU}${r.ShelfLocation ? ' · ' + r.ShelfLocation : ''}`)) },
    { key: 'CategoryName', label: 'Category', hideSm: true }, { key: 'LocationName', label: 'Location', hideSm: true },
    { key: 'QuantityOnHand', label: 'On hand', type: 'number', align: 'end' }, { key: 'ReorderLevel', label: 'Reorder at', type: 'number', align: 'end', hideSm: true },
    { key: 'SellingPrice', label: 'Price', align: 'end', hideSm: true, render: r => r.SellingPrice > 0 ? money(r.SellingPrice) : 'No price yet' }, { key: 'StockStatus', label: 'Status', type: 'badge' }
  ];
  if (cost) cols.splice(6, 0, { key: 'AverageUnitCost', label: 'Avg cost', type: 'money', align: 'end', hideSm: true }, { key: 'TotalValue', label: 'Value', type: 'money', align: 'end' });
  return card(null, dataTable({
    searchPlaceholder: 'Product name, SKU, barcode or shelf',
    filters: [selectFilter('locationId', 'Location', locOpts), selectFilter('stockStatus', 'Status', [{ value: '', label: 'All' }, { value: 'LOW', label: 'Low stock' }, { value: 'OUT', label: 'Out of stock' }, { value: 'OK', label: 'In stock' }])],
    load: (p) => call('inventory.balance', p), columns: cols, pageSize: 50,
    onRow: (r) => history(r, me),
    empty: { title: 'No stock found' },
    footer: (res) => h('div', { class: 'd-flex gap-3 justify-content-end small fw-semibold mt-2 flex-wrap' }, h('span', null, `${num(res.totals.units)} units`), res.totals.value !== undefined ? h('span', null, `Value at cost ${money(res.totals.value)}`) : null, h('span', null, `${res.totals.low} low · ${res.totals.out} out`))
  }));
}

async function history(r, me) {
  const box = h('div', null, spinner());
  modal({ title: `${r.ProductName}: stock history`, body: box, size: 'modal-lg' });
  try {
    const m = await call('inventory.movements', { productId: r.ProductID, locationId: r.LocationID || '', pageSize: 100 });
    mount(box, m.items.length ? h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm' }, h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'What happened'), h('th', null, 'Location'), h('th', { class: 'text-end' }, 'Units'), can(me, 'inventory.cost.view') ? h('th', { class: 'text-end' }, 'Value') : null, h('th', null, 'By'))),
      h('tbody', null, m.items.map(x => h('tr', null, h('td', null, fmtDateTime(x.TransactionDate)), h('td', null, TYPE_LABEL[x.MovementType] || words(x.MovementType)), h('td', null, x.LocationName), h('td', { class: 'text-end tabular ' + (x.QuantityChange < 0 ? 'text-danger' : 'text-success') }, (x.QuantityChange > 0 ? '+' : '') + x.QuantityChange), can(me, 'inventory.cost.view') ? h('td', { class: 'text-end tabular' }, money(x.ValueChange)) : null, h('td', null, x.RecordedByName))))))
      : h('p', { class: 'text-muted' }, 'No movements yet.'));
  } catch (e) { mount(box, alertBox(errorText(e))); }
}

function movementsTab(me, locOpts) {
  const cols = [
    { key: 'TransactionDate', label: 'Date', type: 'datetime' }, { key: 'ProductName', label: 'Product' }, { key: 'LocationName', label: 'Location', hideSm: true },
    { key: 'MovementType', label: 'Type', render: r => TYPE_LABEL[r.MovementType] || r.MovementType }, { key: 'QuantityChange', label: 'Units', align: 'end', render: r => h('span', { class: r.QuantityChange < 0 ? 'text-danger' : 'text-success' }, (r.QuantityChange > 0 ? '+' : '') + r.QuantityChange) },
    { key: 'RecordedByName', label: 'By', hideSm: true }
  ];
  if (can(me, 'inventory.cost.view')) cols.push({ key: 'ValueChange', label: 'Value', type: 'money', align: 'end' });
  return card(null, dataTable({
    searchPlaceholder: 'Product or SKU',
    filters: [selectFilter('locationId', 'Location', locOpts), selectFilter('type', 'Type', [{ value: '', label: 'All types' }].concat(Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })))), dateFilter('from', 'From'), dateFilter('to', 'To')],
    load: (p) => call('inventory.movements', p), columns: cols, pageSize: 50, empty: { title: 'No movements found' }
  }));
}

export function productPicker(label, onPick, opts = {}) {
  return combobox({ label, required: true, placeholder: 'Search by name, SKU or barcode', search: async q => (await call('products.list', { q, pageSize: 10, status: 'Active' })).items,
    render: p => h('div', { class: 'd-flex justify-content-between' }, h('span', null, p.ProductName, h('div', { class: 'small text-muted' }, p.SKU)), h('span', { class: 'small text-muted' }, `${num(p.OnHand)} in stock`)),
    onPick: (p, input) => { input.value = `${p.ProductName} (${p.SKU})`; onPick(p); }, ...opts });
}

function transferTab(locations) {
  let product = null;
  const opts = locations.map(l => ({ value: l.LocationID, label: l.LocationName }));
  const f = h('form', { class: 'row' },
    h('div', { class: 'col-md-6' }, productPicker('Product', p => { product = p; })),
    field({ label: 'Quantity', name: 'quantity', type: 'number', min: 1, required: true, col: 'col-md-6' }),
    field({ label: 'From', name: 'fromLocationId', type: 'select', options: opts, required: true, col: 'col-md-6', value: opts[0].value }),
    field({ label: 'To', name: 'toLocationId', type: 'select', options: opts, required: true, col: 'col-md-6', value: opts[1] && opts[1].value }));
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('signpost-split', 'me-1'), 'Move stock');
  const err = h('div');
  f.append(h('div', { class: 'col-12' }, err, btn));
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); mount(err, null);
    if (!product) { mount(err, alertBox('Choose a product.', 'warning')); return; }
    const { values, ok } = readForm(f);
    if (!ok) return;
    if (await submit(btn, 'inventory.transfer', Object.assign({ productId: product.ProductID }, values), { success: 'Stock moved.', onError: (x) => mount(err, alertBox(errorText(x))) })) { f.reset(); product = null; }
  });
  return card('Move stock between locations', h('div', null, h('p', { class: 'text-muted' }, 'The stock keeps its cost when it moves.'), f));
}

function adjustmentsTab(me, locations) {
  const table = dataTable({
    search: false,
    filters: [selectFilter('status', 'Status', [{ value: 'Pending', label: 'Waiting for approval' }, { value: '', label: 'All' }, { value: 'Approved', label: 'Approved' }, { value: 'Rejected', label: 'Rejected' }], 'Pending')],
    load: (p) => call('adjustments.list', p),
    columns: [
      { key: 'RequestedAt', label: 'Requested', type: 'datetime' }, { key: 'ProductName', label: 'Product' }, { key: 'LocationName', label: 'Location', hideSm: true },
      { key: 'AdjustmentType', label: 'Type', render: r => ({ COUNT: 'Count difference', OPENING: 'Opening stock', WRITE_OFF: 'Write-off', CORRECTION: 'Correction' })[r.AdjustmentType] || r.AdjustmentType },
      { key: 'QuantityChange', label: 'Change', align: 'end', render: r => (r.QuantityChange > 0 ? '+' : '') + r.QuantityChange }, { key: 'CurrentQuantity', label: 'Now on hand', type: 'number', align: 'end', hideSm: true },
      { key: 'Reason', label: 'Reason', hideSm: true }, { key: 'RequestedByName', label: 'By', hideSm: true }, { key: 'Status', label: 'Status', type: 'badge' }
    ],
    rowActions: r => r.CanApprove ? [h('button', { class: 'btn btn-sm btn-success me-1', onclick: () => decide(r, 'approve') }, 'Approve'), h('button', { class: 'btn btn-sm btn-outline-danger', onclick: () => decide(r, 'reject') }, 'Reject')] : null,
    empty: { title: 'No adjustments waiting' }
  });
  async function decide(r, decision) {
    if (!await confirmDialog({ title: decision === 'approve' ? 'Post this adjustment?' : 'Reject this adjustment?', body: `${r.ProductName}: ${r.QuantityChange > 0 ? '+' : ''}${r.QuantityChange} unit(s). Stock now: ${r.CurrentQuantity}.`, confirmText: decision === 'approve' ? 'Approve and post' : 'Reject', danger: decision === 'reject' })) return;
    const b = h('button');
    if (await submit(b, 'adjustments.approve', { adjustmentId: r.AdjustmentID, decision }, { success: decision === 'approve' ? 'Adjustment posted.' : 'Adjustment rejected.' })) table.refresh();
  }
  const parts = [card('Adjustments', table)];
  if (can(me, 'adjustments.request')) {
    let product = null;
    const f = h('form', { class: 'row' },
      field({ label: 'Type', name: 'adjustmentType', type: 'select', required: true, col: 'col-md-4', placeholder: false, options: [{ value: 'WRITE_OFF', label: 'Write-off (broken, lost)' }, { value: 'OPENING', label: 'Opening stock' }, { value: 'CORRECTION', label: 'Correction' }] }),
      h('div', { class: 'col-md-8' }, productPicker('Product', p => { product = p; })),
      field({ label: 'Location', name: 'locationId', type: 'select', required: true, col: 'col-md-4', placeholder: false, options: locations.map(l => ({ value: l.LocationID, label: l.LocationName })) }),
      field({ label: 'Quantity change', name: 'quantityChange', type: 'number', required: true, col: 'col-md-4', help: 'Use a minus sign to reduce stock, e.g. -2.' }),
      field({ label: 'Unit cost', name: 'unitCost', money: true, col: 'col-md-4', help: 'Needed for opening stock.' }),
      field({ label: 'Reason', name: 'reason', required: true, col: 'col-12', max: 200 }));
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send for approval');
    const err = h('div');
    f.append(h('div', { class: 'col-12' }, err, btn));
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); mount(err, null);
      if (!product) { mount(err, alertBox('Choose a product.', 'warning')); return; }
      const { values, ok } = readForm(f, { unitCost: { money: true } });
      if (!ok) return;
      const r = await submit(btn, 'adjustments.request', Object.assign({ productId: product.ProductID }, values), { onError: x => mount(err, alertBox(errorText(x))) });
      if (r) { mount(err, alertBox(r.approvedDirectly ? 'Adjustment applied to stock.' : 'Adjustment sent for approval.', 'success')); f.reset(); product = null; table.refresh(); }
    });
    parts.push(card('Request a stock adjustment', h('div', null, h('p', { class: 'text-muted' }, 'Stock does not change until the CEO approves.'), f)));
  }
  return h('div', { class: 'stack' }, parts);
}
