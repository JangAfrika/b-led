import { boot } from '../layout.js';
import { h, icon, mount, card, dataTable, toast, selectFilter, field, readForm, submit, modal, spinner, alertBox, errorText, badge, confirmDialog, emptyState } from '../ui.js';
import { call } from '../api.js';
import { money, num, fmtDate, fmtDateTime, parseMoney, codeKey } from '../utilities.js';
import { can, ceoDirect } from '../permissions.js';
import { productPicker } from './inventory.js';
import { importSupplies } from '../../components/supply-import.js';
import { scanPanel, beep } from '../../components/scanner.js';

boot({ page: 'supplies', title: 'Supplies', any: ['purchases.view'] }, async (main, me) => {
  const [suppliers, locations] = await Promise.all([can(me, 'suppliers.view') ? call('suppliers.list', { status: 'Active', pageSize: 500 }) : { items: [] }, call('locations.list', {})]);
  const ctx = { me, suppliers: suppliers.items, locations };
  const cost = can(me, 'inventory.cost.view');
  const cols = [
    { key: 'PurchaseNumber', label: 'Purchase' }, { key: 'InvoiceNumber', label: 'Supplier invoice' }, { key: 'SupplierName', label: 'Supplier' },
    { key: 'PurchaseDate', label: 'Date', type: 'date', hideSm: true },
    { key: 'AcceptedUnits', label: 'Received', align: 'end', render: r => `${num(r.AcceptedUnits)} of ${num(r.OrderedUnits)}` }, { key: 'Status', label: 'Status', render: r => h('span', null, badge(r.Status), r.CostsNeeded ? h('span', { class: 'badge rounded-pill text-bg-warning ms-1' }, 'Costs needed') : null) }
  ];
  if (cost) cols.splice(4, 0, { key: 'TotalAmount', label: 'Total', type: 'money', align: 'end', hideSm: true });
  if (can(me, 'supplierpayments.create')) cols.splice(5, 0, { key: 'Balance', label: 'Balance due', type: 'money', align: 'end', hideSm: true });
  const table = dataTable({
    searchPlaceholder: 'Purchase, invoice number or supplier',
    filters: [selectFilter('status', 'Show', [{ value: 'Open', label: 'Waiting for delivery' }, { value: '', label: 'All purchases' }, { value: 'Received', label: 'Fully received' }], location.hash === '#all' ? '' : 'Open')],
    toolbar: can(me, 'purchases.create') ? h('div', { class: 'd-flex flex-wrap gap-2 ms-auto' },
      h('button', { class: 'btn btn-outline-primary', onclick: () => importSupplies(ctx, (msg) => { toast(msg); table.refresh(); }) }, icon('file-earmark-arrow-up', 'me-1'), 'Import from file'),
      h('button', { class: 'btn btn-primary', onclick: () => newPurchase(ctx, table) }, icon('plus-lg', 'me-1'), 'Record supplier invoice')) : null,
    load: (p) => call('purchases.list', p), columns: cols,
    onRow: (r) => openPurchase(ctx, r.PurchaseID, table),
    rowActions: (r) => can(me, 'supplies.receive') && r.OutstandingUnits > 0 ? h('button', { class: 'btn btn-sm btn-primary', onclick: () => openPurchase(ctx, r.PurchaseID, table, true) }, icon('box-arrow-in-down', 'me-1'), 'Receive') : null,
    empty: { title: 'No purchases waiting for delivery', hint: 'Record a supplier invoice to start.' }
  });
  mount(main, card(null, table));
});

function newPurchase(ctx, table) {
  const lines = [];
  const linesBox = h('div');
  const totalBox = h('div', { class: 'text-end fw-semibold' });
  const head = h('form', { class: 'row' },
    field({ label: 'Supplier', name: 'supplierId', type: 'select', required: true, col: 'col-md-6', options: ctx.suppliers.map(s => ({ value: s.SupplierID, label: s.SupplierName })), help: ctx.suppliers.length ? null : 'Add a supplier first on the Suppliers page.' }),
    field({ label: 'Supplier invoice number', name: 'invoiceNumber', required: true, col: 'col-md-3', max: 60 }),
    field({ label: 'Invoice date', name: 'purchaseDate', type: 'date', required: true, col: 'col-md-3', value: new Date().toISOString().slice(0, 10) }));
  const costs = h('form', { class: 'row' },
    field({ label: 'Freight / transport', name: 'freightCost', money: true, col: 'col-md-4', help: 'Added to the cost of the goods.' }),
    field({ label: 'Other import costs', name: 'otherCosts', money: true, col: 'col-md-4', help: 'Duty, clearing, handling.' }),
    field({ label: 'Invoice discount', name: 'discount', money: true, col: 'col-md-4' }));
  const addLine = () => {
    const line = { product: null, qty: h('input', { class: 'form-control', type: 'number', min: 1, value: 1, 'aria-label': 'Quantity' }), cost: h('input', { class: 'form-control', inputmode: 'decimal', placeholder: '0.00', 'aria-label': 'Unit cost' }) };
    line.picker = productPicker('', p => { line.product = p; }, { required: false });
    line.picker.classList.remove('mb-3');
    line.qty.addEventListener('input', total); line.cost.addEventListener('input', total);
    lines.push(line); render();
    setTimeout(() => line.picker.input.focus(), 0);
  };
  function render() {
    mount(linesBox, h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
      h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { style: { width: '110px' } }, 'Quantity'), h('th', { style: { width: '160px' } }, 'Unit cost (D)'), h('th', { class: 'text-end' }, 'Line total'), h('th'))),
      h('tbody', null, lines.map((l, i) => h('tr', null, h('td', { style: { minWidth: '240px' } }, l.picker), h('td', null, l.qty), h('td', null, l.cost), h('td', { class: 'text-end tabular', 'data-line': i }), h('td', null, h('button', { class: 'btn btn-sm btn-outline-danger', type: 'button', 'aria-label': 'Remove line', onclick: () => { lines.splice(i, 1); render(); } }, icon('trash')))))))),
      h('button', { class: 'btn btn-outline-primary btn-sm', type: 'button', onclick: addLine }, icon('plus', 'me-1'), 'Add product line'));
    total();
  }
  function total() {
    let sum = 0;
    lines.forEach((l, i) => { const c = parseMoney(l.cost.value) || 0; const t = c * (Number(l.qty.value) || 0); sum += t; const td = linesBox.querySelector(`[data-line="${i}"]`); if (td) td.textContent = money(t); });
    const v = (n) => parseMoney(costs.querySelector(`[name="${n}"]`)?.value) || 0;
    mount(totalBox, `Goods ${money(sum)} · Invoice total ${money(sum - v('discount') + v('freightCost') + v('otherCosts'))}`);
  }
  costs.addEventListener('input', total);
  addLine();
  const err = h('div');
  const btn = h('button', { class: 'btn btn-primary' }, 'Review invoice');
  const m = modal({ title: 'Record a supplier invoice', size: 'modal-xl', static: true, body: h('div', null, head, h('h3', { class: 'h6 mt-2' }, 'Items on the invoice'), linesBox, h('h3', { class: 'h6 mt-3' }, 'Extra costs'), costs, totalBox, err), footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), btn] });
  btn.addEventListener('click', async () => {
    mount(err, null);
    const a = readForm(head), b = readForm(costs, { freightCost: { money: true }, otherCosts: { money: true }, discount: { money: true } });
    if (!a.ok || !b.ok) return;
    const items = [];
    for (const l of lines) {
      const c = parseMoney(l.cost.value);
      if (!l.product) { mount(err, alertBox('Choose a product on every line, or remove empty lines.', 'warning')); return; }
      if (!(Number(l.qty.value) > 0) || c === null) { mount(err, alertBox(`Enter the quantity and unit cost for ${l.product.ProductName}.`, 'warning')); return; }
      items.push({ productId: l.product.ProductID, quantity: Number(l.qty.value), unitCost: c, name: l.product.ProductName });
    }
    if (!items.length) { mount(err, alertBox('Add at least one product.', 'warning')); return; }
    const data = Object.assign({}, a.values, b.values, { items: items.map(({ productId, quantity, unitCost }) => ({ productId, quantity, unitCost })) });
    if (!await confirmDialog({ title: 'Save this supplier invoice?', body: h('ul', null, items.map(i => h('li', null, `${i.quantity} × ${i.name} at ${money(i.unitCost)}`))), confirmText: 'Save invoice' })) return;
    const r = await submit(btn, 'purchases.create', data, { success: 'Supplier invoice saved.', onError: e => mount(err, alertBox(errorText(e))) });
    if (r) { m.close(); table.refresh(); openPurchase(ctx, r.id, table, can(ctx.me, 'supplies.receive')); }
  });
}

async function openPurchase(ctx, id, table, receive = false) {
  const box = h('div', null, spinner());
  const footer = h('div', { class: 'd-flex gap-2 flex-wrap' });
  const m = modal({ title: 'Purchase', body: box, footer, size: 'modal-xl' });
  let d;
  try { d = await call('purchases.get', { purchaseId: id }); } catch (e) { mount(box, alertBox(errorText(e))); return; }
  const p = d.purchase;
  const cost = can(ctx.me, 'inventory.cost.view');
  m.el.querySelector('.modal-title').textContent = `${p.PurchaseNumber} · ${p.SupplierName}`;
  const showDetail = () => {
    mount(box, h('div', { class: 'stack' },
      h('div', { class: 'd-flex flex-wrap gap-3 small' }, h('span', null, 'Supplier invoice ', h('strong', null, p.InvoiceNumber)), h('span', null, 'Date ', h('strong', null, fmtDate(p.PurchaseDate))), badge(p.Status),
        cost ? h('span', null, 'Total ', h('strong', null, money(p.TotalAmount))) : null, p.Balance !== undefined ? h('span', null, 'Balance due ', h('strong', null, money(p.Balance))) : null),
      h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Ordered'), h('th', { class: 'text-end' }, 'Accepted'), h('th', { class: 'text-end' }, 'Damaged'), h('th', { class: 'text-end' }, 'Outstanding'), cost ? h('th', { class: 'text-end' }, 'Landed unit cost') : null)),
        h('tbody', null, d.items.map(i => h('tr', null, h('td', null, i.ProductName, i.CostPending ? h('span', { class: 'badge rounded-pill text-bg-warning ms-1' }, 'Cost needed') : null), h('td', { class: 'text-end' }, num(i.OrderedQuantity)), h('td', { class: 'text-end' }, num(i.AcceptedQuantity)), h('td', { class: 'text-end' }, num(i.DamagedQuantity)), h('td', { class: 'text-end fw-semibold' }, num(i.OutstandingQuantity)), cost ? h('td', { class: 'text-end tabular' }, money(i.LandedUnitCost)) : null))))),
      d.receipts.length ? h('div', null, h('h3', { class: 'h6' }, 'Deliveries'), h('ul', { class: 'list-group' }, d.receipts.map(r => h('li', { class: 'list-group-item' }, h('div', { class: 'd-flex justify-content-between' }, h('span', null, `${r.ReceiptNumber} · delivery note ${r.DeliveryNote}`), h('span', { class: 'small text-muted' }, fmtDateTime(r.ReceivedDate))),
        h('div', { class: 'small' }, d.receiptItems.filter(x => x.ReceiptID === r.ReceiptID).map(x => h('div', { class: 'd-flex justify-content-between align-items-center gap-2' }, h('span', null, `${x.ProductName}: ${x.AcceptedQuantity} accepted${x.DamagedQuantity ? ', ' + x.DamagedQuantity + ' damaged' : ''}${x.ReturnedQuantity ? ', ' + x.ReturnedQuantity + ' returned' : ''} (${x.LocationName})`),
          can(ctx.me, 'supplies.receive') && x.AcceptedQuantity - x.ReturnedQuantity > 0 ? h('button', { class: 'btn btn-link btn-sm p-0', onclick: () => supplierReturn(x) }, 'Return to supplier') : null))))))) : h('p', { class: 'text-muted mb-0' }, 'Nothing received yet.')));
    const pendingCosts = d.items.filter(i => i.CostPending && i.AcceptedQuantity === 0 && i.DamagedQuantity === 0);
    mount(footer,
      can(ctx.me, 'purchases.create') && pendingCosts.length ? h('button', { class: 'btn btn-outline-primary', onclick: showCosts }, icon('cash-coin', 'me-1'), `Enter costs (${pendingCosts.length})`) : null,
      can(ctx.me, 'supplies.receive') && p.Status !== 'Received' ? h('button', { class: 'btn btn-primary', onclick: showReceive }, icon('box-arrow-in-down', 'me-1'), 'Receive a delivery') : null);
  };
  const showCosts = () => {
    const lines = d.items.filter(i => i.AcceptedQuantity === 0 && i.DamagedQuantity === 0);
    const rows = lines.map(i => ({ i, inp: h('input', { class: 'form-control', inputmode: 'decimal', placeholder: '0.00', value: i.CostPending ? '' : (i.UnitCost / 100).toFixed(2), 'aria-label': 'Unit cost of ' + i.ProductName }) }));
    const err = h('div');
    mount(box, h('div', null,
      h('p', { class: 'small text-muted' }, 'Enter the unit cost from the supplier invoice, in dalasi. Freight, other costs and the discount are shared across the lines again. Lines already received cannot change.'),
      h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Quantity'), h('th', null, 'Unit cost (D)'))),
        h('tbody', null, rows.map(r => h('tr', null, h('td', null, r.i.ProductName, h('div', { class: 'small text-muted' }, r.i.SKU || '')), h('td', { class: 'text-end' }, num(r.i.OrderedQuantity)), h('td', { style: { width: '170px' } }, r.inp)))))), err));
    const btn = h('button', { class: 'btn btn-primary' }, 'Save costs');
    mount(footer, h('button', { class: 'btn btn-outline-secondary', onclick: showDetail }, 'Back'), btn);
    btn.addEventListener('click', async () => {
      mount(err, null);
      const items = [];
      for (const r of rows) {
        if (!r.inp.value.trim()) continue;
        const c = parseMoney(r.inp.value);
        if (!(c > 0)) { mount(err, alertBox(`Enter a cost above zero for ${r.i.ProductName}, or leave it blank.`, 'warning')); return; }
        if (c !== r.i.UnitCost) items.push({ purchaseItemId: r.i.PurchaseItemID, unitCost: c });
      }
      if (!items.length) { mount(err, alertBox('Enter at least one new cost.', 'warning')); return; }
      const res = await submit(btn, 'purchases.setCosts', { purchaseId: id, items }, { success: 'Costs saved.', onError: e => mount(err, alertBox(errorText(e))) });
      if (res) { m.close(); table.refresh(); openPurchase(ctx, id, table); }
    });
  };
  const showReceive = () => {
    const open = d.items.filter(i => i.OutstandingQuantity > 0);
    const rows = open.map(i => ({ i, acc: h('input', { class: 'form-control', type: 'number', min: 0, max: i.OutstandingQuantity, value: i.CostPending ? 0 : i.OutstandingQuantity, disabled: i.CostPending || null, 'aria-label': 'Accepted ' + i.ProductName }), dmg: h('input', { class: 'form-control', type: 'number', min: 0, value: 0, disabled: i.CostPending || null, 'aria-label': 'Damaged ' + i.ProductName }), mis: h('input', { class: 'form-control', type: 'number', min: 0, value: 0, 'aria-label': 'Missing ' + i.ProductName }) }));
    const headF = h('form', { class: 'row' },
      field({ label: 'Delivery note number', name: 'deliveryNote', required: true, col: 'col-md-4', max: 60 }),
      field({ label: 'Received on', name: 'receivedDate', type: 'date', required: true, col: 'col-md-4', value: new Date().toISOString().slice(0, 10) }),
      field({ label: 'Put stock in', name: 'locationId', type: 'select', required: true, placeholder: false, col: 'col-md-4', options: ctx.locations.map(l => ({ value: l.LocationID, label: l.LocationName })) }));
    const err = h('div');
    // ---- Scanning: each scan adds one unit to the matching line (by barcode, then item code).
    let scanning = false;
    const scanMsg = h('div', { class: 'scan-msg', 'aria-live': 'polite' });
    const progress = h('div', { class: 'small fw-semibold' });
    const asDamaged = h('input', { class: 'form-check-input', type: 'checkbox', id: 'scanDmg' });
    const norm = (x) => codeKey(x);
    const showProgress = () => {
      const want = rows.filter(r => !r.i.CostPending).reduce((a, r) => a + r.i.OutstandingQuantity, 0);
      const got = rows.reduce((a, r) => a + (Number(r.acc.value) || 0) + (Number(r.dmg.value) || 0), 0);
      mount(progress, scanning ? `Scanned ${num(got)} of ${num(want)} unit(s)` : null);
    };
    const flash = (r) => { r.tr.classList.remove('scan-hit'); void r.tr.offsetWidth; r.tr.classList.add('scan-hit'); r.tr.scrollIntoView({ block: 'nearest' }); };
    const say = (text, tone) => mount(scanMsg, h('div', { class: `alert alert-${tone} py-1 px-2 mb-0 small` }, text));
    const onCode = (code) => {
      const c = norm(code);
      const r = rows.find(x => x.i.Barcode && norm(x.i.Barcode) === c) || rows.find(x => norm(x.i.SKU) === c);
      if (!r) {
        const done = d.items.find(i => (i.Barcode && norm(i.Barcode) === c) || norm(i.SKU) === c);
        beep(false);
        if (done) { say(`${done.ProductName}: everything on this invoice was already received.`, 'danger'); return; }
        const candidates = rows.filter(x => !x.i.Barcode);
        if (!can(ctx.me, 'products.manage') || !candidates.length || code.length > 200) { say(`${code} is not on this invoice. Put the item aside and check it with the supplier.`, 'danger'); return; }
        // A new barcode (for example on products imported with only an item code): let the user link it once.
        const pick = h('select', { class: 'form-select form-select-sm', 'aria-label': 'Product for this barcode' }, h('option', { value: '' }, 'Choose the product…'), candidates.map((x, k) => h('option', { value: String(k) }, `${x.i.ProductName} (${x.i.SKU})`)));
        const link = h('button', { type: 'button', class: 'btn btn-sm btn-primary' }, 'Save barcode and count');
        link.addEventListener('click', async () => {
          const x = candidates[Number(pick.value)];
          if (!pick.value || !x) return;
          const res = await submit(link, 'products.update', { productId: x.i.ProductID, barcode: code }, { onError: e => say(errorText(e), 'danger') });
          if (!res) return;
          x.i.Barcode = code;
          d.items.forEach(i => { if (i.ProductID === x.i.ProductID) i.Barcode = code; });
          onCode(code);
          scanner.focusInput();
        });
        mount(scanMsg, h('div', { class: 'alert alert-warning py-2 px-2 mb-0 small' },
          h('div', { class: 'mb-1' }, `Barcode ${code} is not known yet. If it belongs to a product on this invoice, choose it once and the barcode is saved for next time.`),
          h('div', { class: 'd-flex gap-2 flex-wrap' }, h('div', { style: { minWidth: '220px', flex: '1' } }, pick), link)));
        return;
      }
      if (r.i.CostPending) { beep(false); say(`${r.i.ProductName} has no cost yet. Go Back → Enter costs before receiving it.`, 'warning'); return; }
      if (!scanning) { scanning = true; rows.forEach(x => { x.acc.value = 0; x.dmg.value = 0; }); }
      const field = asDamaged.checked ? r.dmg : r.acc;
      const total = (Number(r.acc.value) || 0) + (Number(r.dmg.value) || 0);
      if (total >= r.i.OutstandingQuantity) { beep(false); say(`${r.i.ProductName}: already ${total} of ${r.i.OutstandingQuantity}. This one is extra; put it aside.`, 'warning'); flash(r); return; }
      field.value = (Number(field.value) || 0) + 1;
      beep(true); flash(r);
      say(`${asDamaged.checked ? 'Damaged' : 'Good'}: ${r.i.ProductName} (${total + 1} of ${r.i.OutstandingQuantity})`, 'success');
      showProgress();
    };
    const scanner = scanPanel({ onCode });
    const restMissing = h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary' }, 'Mark the rest as missing');
    restMissing.addEventListener('click', () => rows.forEach(r => { if (!r.i.CostPending) r.mis.value = Math.max(0, r.i.OutstandingQuantity - (Number(r.acc.value) || 0) - (Number(r.dmg.value) || 0)); }));
    rows.forEach(r => [r.acc, r.dmg].forEach(inp => inp.addEventListener('input', showProgress)));
    mount(box, h('div', null, headF,
      h('div', { class: 'scan-card mb-3' },
        h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mb-2' }, h('strong', null, 'Scan items as you unpack'),
          h('div', { class: 'form-check form-switch mb-0' }, asDamaged, h('label', { class: 'form-check-label small', for: 'scanDmg' }, 'Count scans as damaged'))),
        scanner,
        h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mt-2' }, progress, restMissing),
        scanMsg,
        h('div', { class: 'small text-muted mt-1' }, 'The first scan sets every count to zero; each scan then adds one. You can still type numbers in the table.')),
      h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Outstanding'), h('th', null, 'Accepted (good)'), h('th', null, 'Damaged'), h('th', null, 'Missing'))),
        h('tbody', null, rows.map(r => (r.tr = h('tr', null, h('td', null, r.i.ProductName, h('div', { class: 'small text-muted' }, [r.i.SKU, r.i.Barcode].filter(Boolean).join(' · ')), r.i.CostPending ? h('div', { class: 'small text-warning-emphasis' }, 'Enter its cost first (Back → Enter costs)') : null), h('td', { class: 'text-end' }, num(r.i.OutstandingQuantity)), h('td', { style: { width: '130px' } }, r.acc), h('td', { style: { width: '110px' } }, r.dmg), h('td', { style: { width: '110px' } }, r.mis))))))), err));
    setTimeout(() => scanner.focusInput(), 300);
    const btn = h('button', { class: 'btn btn-primary' }, 'Review delivery');
    mount(footer, h('button', { class: 'btn btn-outline-secondary', onclick: showDetail }, 'Back'), btn);
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(headF);
      if (!ok) return;
      const items = rows.map(r => ({ purchaseItemId: r.i.PurchaseItemID, acceptedQuantity: Number(r.acc.value) || 0, damagedQuantity: Number(r.dmg.value) || 0, missingQuantity: Number(r.mis.value) || 0, name: r.i.ProductName, out: r.i.OutstandingQuantity }));
      const over = items.find(x => x.acceptedQuantity + x.damagedQuantity > x.out);
      if (over) { mount(err, alertBox(`${over.name}: you entered more than is outstanding (${over.out}).`, 'warning')); return; }
      const used = items.filter(x => x.acceptedQuantity + x.damagedQuantity + x.missingQuantity > 0);
      if (!used.length) { mount(err, alertBox('Enter the quantities that arrived.', 'warning')); return; }
      if (!await confirmDialog({ title: 'Post this delivery to stock?', body: h('ul', null, used.map(x => h('li', null, `${x.name}: ${x.acceptedQuantity} into stock${x.damagedQuantity ? ', ' + x.damagedQuantity + ' damaged' : ''}${x.missingQuantity ? ', ' + x.missingQuantity + ' missing' : ''}`))), confirmText: 'Post delivery' })) return;
      const r = await submit(btn, 'supplies.receive', Object.assign({ purchaseId: id }, values, { items: used.map(({ name, out, ...rest }) => rest) }), { success: 'Delivery received into stock.', onError: e => mount(err, alertBox(errorText(e))) });
      if (r) { m.close(); table.refresh(); }
    });
  };
  const supplierReturn = (x) => {
    const f = h('form', null, h('p', null, `${x.ProductName}: up to ${x.AcceptedQuantity - x.ReturnedQuantity} can be returned.`),
      field({ label: 'Quantity', name: 'quantity', type: 'number', min: 1, required: true }), field({ label: 'Reason', name: 'reason', required: true, max: 200 }));
    const b = h('button', { class: 'btn btn-primary' }, 'Send for approval');
    const mm = modal({ title: 'Return to supplier', body: f, footer: [b] });
    b.addEventListener('click', async () => { const { values, ok } = readForm(f); if (ok && await submit(b, 'supplierReturns.request', Object.assign({ receiptItemId: x.ReceiptItemID }, values), { success: ceoDirect(ctx.me) ? 'Supplier return approved.' : 'Supplier return sent for CEO approval.' })) mm.close(); });
  };
  if (receive && p.Status !== 'Received' && can(ctx.me, 'supplies.receive')) showReceive(); else showDetail();
}
