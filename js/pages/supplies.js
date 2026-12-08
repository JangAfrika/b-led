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
  // v1.9.4: today's live exchange rates, always visible to whoever records supplies.
  const fxBar = h('div', { class: 'fx-bar d-flex flex-wrap align-items-center gap-3 mb-3 small' });
  const showRates = async () => {
    mount(fxBar, h('span', { class: 'text-muted' }, icon('currency-exchange', 'me-1'), 'Fetching today\'s exchange rates…'));
    try {
      const r = await call('fx.rates', {});
      const part = (c, sign) => { const x = r.rates[c]; return x ? h('span', { class: 'fx-chip' }, h('strong', null, `1 ${sign} = D ${Number(x.rate).toLocaleString('en-GB', { maximumFractionDigits: 4 })}`)) : h('span', { class: 'fx-chip text-danger' }, `${c}: not available`); };
      const src = r.rates.EUR || r.rates.USD;
      mount(fxBar, icon('currency-exchange', 'text-primary'), h('span', { class: 'fw-semibold' }, 'Live exchange rates'), part('EUR', '€'), part('USD', '$'),
        h('span', { class: 'text-muted' }, src ? `${src.source}${src.asOf ? ' · ' + String(src.asOf).replace(/ \+0000$/, '').slice(0, 25) : ''}` : 'No rate service could be reached from the server.'),
        h('button', { class: 'btn btn-sm btn-link p-0', onclick: showRates }, icon('arrow-repeat', 'me-1'), 'Refresh'));
    } catch (e) { mount(fxBar, h('span', { class: 'text-danger' }, icon('exclamation-triangle', 'me-1'), 'Exchange rates: ', errorText(e))); }
  };
  if (can(me, 'purchases.create') || can(me, 'inventory.cost.view')) showRates();
  mount(main, can(me, 'purchases.create') || can(me, 'inventory.cost.view') ? fxBar : null, card(null, table));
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
    field({ label: 'Shipment (total)', name: 'freightCost', money: true, col: 'col-md-4', help: 'In dalasi. Shared across the items by value.' }),
    field({ label: 'Customs duties & clearing (total)', name: 'otherCosts', money: true, col: 'col-md-4', help: 'In dalasi. Shared across the items by value.' }),
    field({ label: 'Invoice discount', name: 'discount', money: true, col: 'col-md-4', help: 'In dalasi.' }));
  // v1.9: invoices in euro or dollars. Costs are typed as on the invoice and converted at the rate.
  const fx = currencyPicker(() => { render(); });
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
      h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { style: { width: '110px' } }, 'Quantity'), h('th', { style: { width: '160px' } }, `Unit cost (${fx.sign()})`), h('th', { class: 'text-end' }, 'Line total'), h('th'))),
      h('tbody', null, lines.map((l, i) => h('tr', null, h('td', { style: { minWidth: '240px' } }, l.picker), h('td', null, l.qty), h('td', null, l.cost), h('td', { class: 'text-end tabular', 'data-line': i }), h('td', null, h('button', { class: 'btn btn-sm btn-outline-danger', type: 'button', 'aria-label': 'Remove line', onclick: () => { lines.splice(i, 1); render(); } }, icon('trash')))))))),
      h('button', { class: 'btn btn-outline-primary btn-sm', type: 'button', onclick: addLine }, icon('plus', 'me-1'), 'Add product line'));
    total();
  }
  function total() {
    let sum = 0, fsum = 0;
    const rate = fx.rate();
    lines.forEach((l, i) => {
      let t, f = 0;
      if (fx.foreign()) { f = (decimal(l.cost.value) || 0) * (Number(l.qty.value) || 0); fsum += f; t = Math.round(f * (rate || 0) * 100); }
      else t = (parseMoney(l.cost.value) || 0) * (Number(l.qty.value) || 0);
      sum += t;
      const td = linesBox.querySelector(`[data-line="${i}"]`); if (td) td.textContent = fx.foreign() ? `${fx.sign()} ${f.toFixed(2)} = ${money(t)}` : money(t);
    });
    const v = (n) => parseMoney(costs.querySelector(`[name="${n}"]`)?.value) || 0;
    mount(totalBox, `Goods ${fx.foreign() ? fx.sign() + ' ' + fsum.toFixed(2) + ' = ' : ''}${money(sum)} · Invoice total ${money(sum - v('discount') + v('freightCost') + v('otherCosts'))}`);
  }
  fx.onRate(total);
  costs.addEventListener('input', total);
  addLine();
  const err = h('div');
  const btn = h('button', { class: 'btn btn-primary' }, 'Review invoice');
  const m = modal({ title: 'Record a supplier invoice', size: 'modal-xl', static: true, body: h('div', null, head, fx.node, h('h3', { class: 'h6 mt-2' }, 'Items on the invoice'), linesBox, h('h3', { class: 'h6 mt-3' }, 'Shipment, customs and discount'), costs, totalBox, err), footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), btn] });
  btn.addEventListener('click', async () => {
    mount(err, null);
    const a = readForm(head), b = readForm(costs, { freightCost: { money: true }, otherCosts: { money: true }, discount: { money: true } });
    if (!a.ok || !b.ok) return;
    const items = [];
    const foreign = fx.foreign(), rate = fx.rate();
    if (foreign && !(rate > 0)) { mount(err, alertBox(`Enter the exchange rate: dalasi for 1 ${fx.currency()}.`, 'warning')); return; }
    for (const l of lines) {
      const c = foreign ? decimal(l.cost.value) : parseMoney(l.cost.value);
      if (!l.product) { mount(err, alertBox('Choose a product on every line, or remove empty lines.', 'warning')); return; }
      if (!(Number(l.qty.value) > 0) || c === null || c === undefined) { mount(err, alertBox(`Enter the quantity and unit cost for ${l.product.ProductName}.`, 'warning')); return; }
      items.push({ productId: l.product.ProductID, quantity: Number(l.qty.value), unitCost: foreign ? Math.round(c * rate * 100) : c, foreignUnitCost: foreign ? String(c) : undefined, name: l.product.ProductName, shown: foreign ? `${fx.sign()} ${c} (${money(Math.round(c * rate * 100))})` : money(c) });
    }
    if (!items.length) { mount(err, alertBox('Add at least one product.', 'warning')); return; }
    const data = Object.assign({}, a.values, b.values, foreign ? { currency: fx.currency(), exchangeRate: String(rate), rateSource: fx.source() } : {},
      { items: items.map(({ productId, quantity, unitCost, foreignUnitCost }) => foreign ? { productId, quantity, foreignUnitCost } : { productId, quantity, unitCost }) });
    if (!await confirmDialog({ title: 'Save this supplier invoice?', body: h('ul', null, items.map(i => h('li', null, `${i.quantity} × ${i.name} at ${i.shown}`))), confirmText: 'Save invoice' })) return;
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
        p.Currency && p.Currency !== 'GMD' ? h('span', null, 'Prices in ', h('strong', null, p.Currency), ' at ', h('strong', null, `1 ${SIGN[p.Currency] || p.Currency} = D ${p.ExchangeRate}`), p.RateSource ? h('span', { class: 'text-muted' }, ` (${p.RateSource})`) : null) : null,
        cost ? h('span', null, 'Total ', h('strong', null, money(p.TotalAmount))) : null, p.Balance !== undefined ? h('span', null, 'Balance due ', h('strong', null, money(p.Balance))) : null),
      h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Ordered'), h('th', { class: 'text-end' }, 'Accepted'), h('th', { class: 'text-end' }, 'Damaged'), h('th', { class: 'text-end' }, 'Outstanding'), cost ? h('th', { class: 'text-end' }, 'Landed unit cost') : null)),
        h('tbody', null, d.items.map(i => h('tr', null, h('td', null, i.ProductName, i.CostPending ? h('span', { class: 'badge rounded-pill text-bg-warning ms-1' }, 'Cost needed') : null), h('td', { class: 'text-end' }, num(i.OrderedQuantity)), h('td', { class: 'text-end' }, num(i.AcceptedQuantity)), h('td', { class: 'text-end' }, num(i.DamagedQuantity)), h('td', { class: 'text-end fw-semibold' }, num(i.OutstandingQuantity)), cost ? h('td', { class: 'text-end tabular' }, money(i.LandedUnitCost)) : null))))),
      d.receipts.length ? h('div', null, h('h3', { class: 'h6' }, 'Deliveries'), h('ul', { class: 'list-group' }, d.receipts.map(r => h('li', { class: 'list-group-item' }, h('div', { class: 'd-flex justify-content-between' }, h('span', null, `${r.ReceiptNumber} · delivery note ${r.DeliveryNote}`), h('span', { class: 'small text-muted' }, fmtDateTime(r.ReceivedDate))),
        h('div', { class: 'small' }, d.receiptItems.filter(x => x.ReceiptID === r.ReceiptID).map(x => h('div', { class: 'd-flex justify-content-between align-items-center gap-2' }, h('span', null, `${x.ProductName}: ${x.AcceptedQuantity} accepted${x.DamagedQuantity ? ', ' + x.DamagedQuantity + ' damaged' : ''}${x.ReturnedQuantity ? ', ' + x.ReturnedQuantity + ' returned' : ''} (${x.LocationName})`),
          can(ctx.me, 'supplies.receive') && x.AcceptedQuantity - x.ReturnedQuantity > 0 ? h('button', { class: 'btn btn-link btn-sm p-0', onclick: () => supplierReturn(x) }, 'Return to supplier') : null))))))) : h('p', { class: 'text-muted mb-0' }, 'Nothing received yet.')));
    const pendingCosts = d.items.filter(i => i.CostPending && !i.Received);
    mount(footer,
      can(ctx.me, 'purchases.create') && d.items.some(i => !i.Received) ? h('button', { class: pendingCosts.length ? 'btn btn-warning' : 'btn btn-outline-primary', onclick: showCosts }, icon('cash-coin', 'me-1'), pendingCosts.length ? `Enter costs (${pendingCosts.length} missing)` : 'Costs, rate, shipment & customs') : null,
      can(ctx.me, 'supplies.receive') && p.Status !== 'Received' ? h('button', { class: 'btn btn-primary', onclick: showReceive }, icon('box-arrow-in-down', 'me-1'), 'Receive a delivery') : null);
  };
  const showCosts = () => {
    const foreign = p.Currency && p.Currency !== 'GMD';
    const cur = foreign ? p.Currency : 'GMD', sign = SIGN[cur] || cur;
    const nothingReceived = !d.items.some(i => i.Received);
    const lines = d.items.filter(i => !i.Received);
    const rows = lines.map(i => ({ i, inp: h('input', { class: 'form-control', inputmode: 'decimal', placeholder: i.CostPending ? 'Needed' : 'Keep', value: i.CostPending ? '' : foreign ? (i.ForeignUnitCost || '') : (i.UnitCost !== undefined ? (i.UnitCost / 100).toFixed(2) : ''), 'aria-label': 'Unit cost of ' + i.ProductName }) }));
    const err = h('div');
    const rateInp = h('input', { class: 'form-control', inputmode: 'decimal', value: p.ExchangeRate || '', readonly: true, 'aria-label': 'Exchange rate' });
    const rateNote = h('div', { class: 'form-text' }, p.RateSource ? `Saved rate: ${p.RateSource}` : null);
    let liveSource = '';
    const refreshRate = h('button', { type: 'button', class: 'btn btn-outline-secondary', title: "Use today's live rate" }, icon('arrow-repeat'));
    refreshRate.addEventListener('click', async () => {
      mount(rateNote, 'Fetching today\'s rate…');
      try { const x = (await call('fx.rates', { currency: p.Currency })).rates[p.Currency]; if (x) { rateInp.value = x.rate; liveSource = x.source + (x.asOf ? ' (' + String(x.asOf).slice(0, 25) + ')' : ''); mount(rateNote, `Live rate from ${x.source}. Press Save to convert every item again.`); } else { rateInp.readOnly = false; mount(rateNote, h('span', { class: 'text-danger' }, 'No online rate could be fetched. Type the rate.')); } }
      catch (e) { mount(rateNote, h('span', { class: 'text-danger' }, errorText(e))); }
    });
    const ship = h('input', { class: 'form-control', inputmode: 'decimal', placeholder: p.FreightCost === undefined ? 'Keep' : '0.00', value: p.FreightCost ? (p.FreightCost / 100).toFixed(2) : '', 'aria-label': 'Shipment' });
    const customs = h('input', { class: 'form-control', inputmode: 'decimal', placeholder: p.OtherCosts === undefined ? 'Keep' : '0.00', value: p.OtherCosts ? (p.OtherCosts / 100).toFixed(2) : '', 'aria-label': 'Customs' });
    const head = nothingReceived ? h('div', { class: 'row g-2 mb-3' },
      foreign ? h('div', { class: 'col-md-4' }, h('label', { class: 'form-label' }, 'Exchange rate'), h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, `1 ${sign} =`), rateInp, h('span', { class: 'input-group-text' }, 'D'), refreshRate), rateNote) : null,
      h('div', { class: 'col-md-4' }, h('label', { class: 'form-label' }, 'Shipment (total)'), h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, 'D'), ship)),
      h('div', { class: 'col-md-4' }, h('label', { class: 'form-label' }, 'Customs duties (total)'), h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, 'D'), customs))) : null;
    mount(box, h('div', null,
      h('p', { class: 'small text-muted' }, foreign
        ? `Type the cost of ONE unit in ${cur}, as on the supplier list. It is converted to dalasi at the rate. Shipment and customs are shared across the items again. Items already received cannot change.`
        : 'Type the cost of ONE unit in dalasi. Shipment, customs and the discount are shared across the items again. Items already received cannot change.'),
      head,
      h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Quantity'), h('th', null, `Cost of one (${sign})`))),
        h('tbody', null, rows.map(r => h('tr', { class: r.i.CostPending ? 'table-warning' : '' }, h('td', null, r.i.ProductName, h('div', { class: 'small text-muted' }, r.i.SKU || '')), h('td', { class: 'text-end' }, num(r.i.OrderedQuantity)), h('td', { style: { width: '170px' } }, r.inp)))))), err));
    const btn = h('button', { class: 'btn btn-primary' }, 'Save costs');
    mount(footer, h('button', { class: 'btn btn-outline-secondary', onclick: showDetail }, 'Back'), btn);
    btn.addEventListener('click', async () => {
      mount(err, null);
      const items = [], data = { purchaseId: id };
      for (const r of rows) {
        if (!r.inp.value.trim()) continue;
        if (foreign) {
          const c = decimal(r.inp.value);
          if (!(c > 0)) { mount(err, alertBox(`Enter a cost above zero for ${r.i.ProductName}, or leave it blank.`, 'warning')); return; }
          if (String(c) !== String(r.i.ForeignUnitCost)) items.push({ purchaseItemId: r.i.PurchaseItemID, foreignUnitCost: String(c) });
        } else {
          const c = parseMoney(r.inp.value);
          if (!(c > 0)) { mount(err, alertBox(`Enter a cost above zero for ${r.i.ProductName}, or leave it blank.`, 'warning')); return; }
          if (c !== r.i.UnitCost) items.push({ purchaseItemId: r.i.PurchaseItemID, unitCost: c });
        }
      }
      data.items = items;
      if (nothingReceived) {
        if (foreign && rateInp.value.trim() && decimal(rateInp.value) !== Number(p.ExchangeRate)) { if (!(decimal(rateInp.value) > 0)) { mount(err, alertBox('Enter a valid exchange rate.', 'warning')); return; } data.exchangeRate = String(decimal(rateInp.value)); data.rateSource = liveSource || 'Entered'; }
        const sv = ship.value.trim(), cv = customs.value.trim();
        if (sv) { const v = parseMoney(sv); if (v === null) { mount(err, alertBox('Shipment is not an amount.', 'warning')); return; } data.freightCost = v; }
        if (cv) { const v = parseMoney(cv); if (v === null) { mount(err, alertBox('Customs is not an amount.', 'warning')); return; } data.otherCosts = v; }
      }
      if (!items.length && data.exchangeRate === undefined && data.freightCost === undefined && data.otherCosts === undefined) { mount(err, alertBox('Enter at least one new cost.', 'warning')); return; }
      const res = await submit(btn, 'purchases.setCosts', data, { success: 'Costs saved and converted to dalasi.', onError: e => mount(err, alertBox(errorText(e))) });
      if (res) { m.close(); table.refresh(); openPurchase(ctx, id, table); }
    });
  };
  // v1.9: receiving made plain. Each scan adds to the ONE line whose barcode or item code matches; the other lines never
  // change. Every line shows its own progress, its own +1 / "All here" buttons and a "Scan for this line" button.
  const showReceive = () => {
    const open = d.items.filter(i => i.OutstandingQuantity > 0);
    const mk = (i, v, extra = {}) => h('input', Object.assign({ class: 'form-control form-control-sm text-end', type: 'number', min: 0, value: v, disabled: i.CostPending || null }, extra));
    const rows = open.map(i => ({ i, acc: mk(i, 0, { max: i.OutstandingQuantity, 'aria-label': 'Good ' + i.ProductName }), dmg: mk(i, 0, { 'aria-label': 'Damaged ' + i.ProductName }), mis: h('input', { class: 'form-control form-control-sm text-end', type: 'number', min: 0, value: 0, 'aria-label': 'Missing ' + i.ProductName }) }));
    const headF = h('form', { class: 'row' },
      field({ label: 'Delivery note number', name: 'deliveryNote', required: true, col: 'col-md-4', max: 60 }),
      field({ label: 'Received on', name: 'receivedDate', type: 'date', required: true, col: 'col-md-4', value: new Date().toISOString().slice(0, 10) }),
      field({ label: 'Put stock in', name: 'locationId', type: 'select', required: true, placeholder: false, col: 'col-md-4', options: ctx.locations.map(l => ({ value: l.LocationID, label: l.LocationName })) }));
    const err = h('div');
    let target = null;   // the line chosen with "Scan for this line"
    const lastScan = h('div', { class: 'scan-last', 'aria-live': 'assertive' }, h('span', { class: 'text-muted' }, 'Nothing scanned yet.'));
    const progress = h('div', { class: 'small fw-semibold' });
    const asDamaged = h('input', { class: 'form-check-input', type: 'checkbox', id: 'scanDmg' });
    const perScan = h('input', { class: 'form-control form-control-sm text-end', type: 'number', min: 1, max: 10000, value: 1, style: { width: '80px' }, 'aria-label': 'Units counted per scan' });
    const norm = (x) => codeKey(x);
    const done = (r) => (Number(r.acc.value) || 0) + (Number(r.dmg.value) || 0);
    const refresh = () => {
      const want = rows.filter(r => !r.i.CostPending).reduce((a, r) => a + r.i.OutstandingQuantity, 0);
      const got = rows.reduce((a, r) => a + done(r), 0);
      mount(progress, `Counted ${num(got)} of ${num(want)} unit(s) on ${num(rows.filter(r => !r.i.CostPending).length)} line(s)`);
      rows.forEach(r => {
        const n = done(r), out = r.i.OutstandingQuantity, pctDone = out ? Math.min(100, Math.round(n / out * 100)) : 0;
        r.bar.style.width = pctDone + '%';
        r.bar.className = 'progress-bar ' + (n >= out ? 'bg-success' : n ? 'bg-primary' : '');
        r.count.textContent = r.i.CostPending ? 'Cost needed' : `${num(n)} / ${num(out)}`;
        r.tr.classList.toggle('scan-complete', !r.i.CostPending && n >= out);
        r.tr.classList.toggle('scan-target', target === r);
        r.targetBtn.classList.toggle('active', target === r);
        r.targetBtn.setAttribute('aria-pressed', target === r ? 'true' : 'false');
      });
    };
    const flash = (r) => { r.tr.classList.remove('scan-hit'); void r.tr.offsetWidth; r.tr.classList.add('scan-hit'); r.tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
    const show = (tone, iconName, title, sub) => mount(lastScan, h('div', { class: `scan-last-box scan-last-${tone}` }, icon(iconName, 'fs-3'), h('div', null, h('div', { class: 'fw-semibold' }, title), sub ? h('div', { class: 'small' }, sub) : null)));
    const add = (r, howMany, viaScan) => {
      if (r.i.CostPending) { beep(false); show('warn', 'exclamation-triangle', `${r.i.ProductName} has no cost yet`, 'Press "Enter costs" at the bottom first, then receive it.'); return; }
      const out = r.i.OutstandingQuantity, have = done(r);
      const n = Math.min(howMany, out - have);
      if (n <= 0) { beep(false); flash(r); show('warn', 'exclamation-triangle', `${r.i.ProductName}: all ${num(out)} already counted`, 'This one is extra. Put it aside and tell the supplier.'); return; }
      const f = asDamaged.checked ? r.dmg : r.acc;
      f.value = (Number(f.value) || 0) + n;
      if (viaScan) beep(true);
      flash(r); refresh();
      show('ok', 'check-circle-fill', `+${n} ${asDamaged.checked ? 'damaged' : 'good'}: ${r.i.ProductName}`, `This line is now ${num(have + n)} of ${num(out)}.${n < howMany ? ' The rest of this scan was more than ordered.' : ''} Other lines did not change.`);
    };
    const onCode = (code) => {
      const c = norm(code);
      const r = rows.find(x => x.i.Barcode && norm(x.i.Barcode) === c) || rows.find(x => norm(x.i.SKU) === c);
      const step = Math.max(1, Number(perScan.value) || 1);
      if (r) {
        if (target && target !== r) show('info', 'info-circle', `That barcode is ${r.i.ProductName}`, 'It was counted on its own line, not on the line you chose.');
        add(r, step, true);
        return;
      }
      const finished = d.items.find(i => (i.Barcode && norm(i.Barcode) === c) || norm(i.SKU) === c);
      beep(false);
      if (finished) { show('bad', 'x-circle', `${finished.ProductName}: everything on this invoice was already received`, 'Put this one aside.'); return; }
      const candidates = rows.filter(x => !x.i.Barcode);
      if (!can(ctx.me, 'products.manage') || !candidates.length || code.length > 200) { show('bad', 'x-circle', `${code} is not on this invoice`, 'Put the item aside and check it with the supplier.'); return; }
      // A barcode B-LED does not know yet: link it once to a line (the chosen line, or pick one) and it is known for ever.
      const pick = h('select', { class: 'form-select form-select-sm', 'aria-label': 'Product for this barcode' }, h('option', { value: '' }, 'Choose the product…'), candidates.map((x, k) => h('option', { value: String(k), selected: target === x || null }, `${x.i.ProductName} (${x.i.SKU})`)));
      const link = h('button', { type: 'button', class: 'btn btn-sm btn-primary' }, 'Save barcode and count it');
      link.addEventListener('click', async () => {
        const x = candidates[Number(pick.value)];
        if (!pick.value || !x) return;
        const res = await submit(link, 'products.update', { productId: x.i.ProductID, barcode: code }, { onError: e => show('bad', 'x-circle', 'The barcode was not saved', errorText(e)) });
        if (!res) return;
        x.i.Barcode = code; x.code.textContent = [x.i.SKU, code].join(' · ');
        d.items.forEach(i => { if (i.ProductID === x.i.ProductID) i.Barcode = code; });
        onCode(code);
        scanner.focusInput();
      });
      mount(lastScan, h('div', { class: 'scan-last-box scan-last-warn' }, icon('question-circle', 'fs-3'), h('div', { class: 'flex-grow-1' },
        h('div', { class: 'fw-semibold' }, `New barcode ${code}`),
        h('div', { class: 'small mb-1' }, 'B-LED does not know this barcode yet. Choose which item it is: it is saved, so next time it is counted by itself.'),
        h('div', { class: 'd-flex gap-2 flex-wrap' }, h('div', { style: { minWidth: '220px', flex: '1' } }, pick), link))));
    };
    const scanner = scanPanel({ onCode, placeholder: 'Scan ONE item (or type its barcode / item code), then Enter' });
    const restMissing = h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary' }, icon('dash-circle', 'me-1'), 'Mark the rest as missing');
    restMissing.addEventListener('click', () => rows.forEach(r => { if (!r.i.CostPending) r.mis.value = Math.max(0, r.i.OutstandingQuantity - done(r)); }));
    const allHere = h('button', { type: 'button', class: 'btn btn-sm btn-outline-success' }, icon('check2-all', 'me-1'), 'Everything arrived');
    allHere.addEventListener('click', () => { rows.forEach(r => { if (!r.i.CostPending) { r.acc.value = Math.max(0, r.i.OutstandingQuantity - (Number(r.dmg.value) || 0)); r.mis.value = 0; } }); refresh(); show('ok', 'check2-all', 'Every line filled with its full quantity', 'Change any line that is short or damaged.'); });
    const reset = h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger' }, icon('arrow-counterclockwise', 'me-1'), 'Start again');
    reset.addEventListener('click', () => { rows.forEach(r => { r.acc.value = 0; r.dmg.value = 0; r.mis.value = 0; }); target = null; refresh(); mount(lastScan, h('span', { class: 'text-muted' }, 'All counts set back to 0.')); });
    rows.forEach(r => {
      [r.acc, r.dmg].forEach(inp => inp.addEventListener('input', refresh));
      r.bar = h('div', { class: 'progress-bar', role: 'progressbar' });
      r.count = h('div', { class: 'small fw-semibold text-end' });
      r.code = h('div', { class: 'small text-muted' }, [r.i.SKU, r.i.Barcode].filter(Boolean).join(' · ') || '');
      const plus = h('button', { type: 'button', class: 'btn btn-sm btn-outline-primary', title: 'Add one', disabled: r.i.CostPending || null }, '+1');
      plus.addEventListener('click', () => add(r, 1, false));
      const full = h('button', { type: 'button', class: 'btn btn-sm btn-outline-success', title: 'All of this line arrived', disabled: r.i.CostPending || null }, 'All here');
      full.addEventListener('click', () => { r.acc.value = Math.max(0, r.i.OutstandingQuantity - (Number(r.dmg.value) || 0)); r.mis.value = 0; flash(r); refresh(); show('ok', 'check-circle-fill', `${r.i.ProductName}: all ${num(r.i.OutstandingQuantity)} here`, 'Other lines did not change.'); });
      r.targetBtn = h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary', title: 'Scan for this line', 'aria-pressed': 'false', disabled: r.i.CostPending || null }, icon('upc-scan'));
      r.targetBtn.addEventListener('click', () => { target = target === r ? null : r; refresh(); scanner.focusInput(); if (target) show('info', 'upc-scan', `Scanning for: ${r.i.ProductName}`, r.i.Barcode ? 'Scan its barcode. Each scan adds to this line only.' : 'This item has no barcode yet. Scan it once and B-LED will save the barcode for this item.'); });
      r.tr = h('tr', null,
        h('td', null, h('div', { class: 'fw-semibold' }, r.i.ProductName), r.code,
          r.i.CostPending ? h('div', { class: 'small text-warning-emphasis' }, icon('exclamation-triangle', 'me-1'), 'No cost yet: press "Enter costs" below first') : (!r.i.Barcode ? h('div', { class: 'small text-muted' }, 'No barcode saved yet') : null)),
        h('td', { style: { minWidth: '130px' } }, r.count, h('div', { class: 'progress mt-1', style: { height: '6px' } }, r.bar)),
        h('td', { style: { width: '95px' } }, r.acc), h('td', { style: { width: '85px' } }, r.dmg), h('td', { style: { width: '85px' } }, r.mis),
        h('td', { class: 'text-nowrap' }, h('div', { class: 'btn-group' }, r.targetBtn, plus, full)));
    });
    mount(box, h('div', null, headF,
      h('div', { class: 'scan-card mb-3' },
        h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mb-2' }, h('strong', null, icon('upc-scan', 'me-1'), 'Scan the items as you unpack'),
          h('div', { class: 'd-flex align-items-center gap-3 flex-wrap' },
            h('label', { class: 'small d-flex align-items-center gap-1 mb-0' }, 'Each scan counts', perScan, 'unit(s)'),
            h('div', { class: 'form-check form-switch mb-0' }, asDamaged, h('label', { class: 'form-check-label small', for: 'scanDmg' }, 'Count scans as damaged')))),
        h('ol', { class: 'scan-help small mb-2' },
          h('li', null, h('strong', null, 'One scan = one item. '), 'Only the line with that barcode goes up. The other lines do not change.'),
          h('li', null, 'Scan every piece. For a sealed box of 20, set "Each scan counts" to 20 and scan the box once, or press ', h('strong', null, 'All here'), ' on that line.'),
          h('li', null, 'Item without a barcode yet? Press ', icon('upc-scan'), ' on its line, then scan it: the barcode is saved for next time.')),
        scanner,
        lastScan,
        h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mt-2' }, progress, h('div', { class: 'd-flex gap-2 flex-wrap' }, allHere, restMissing, reset))),
      h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle receive-table' }, h('thead', null, h('tr', null, h('th', null, 'Item'), h('th', null, 'Counted'), h('th', null, 'Good'), h('th', null, 'Damaged'), h('th', null, 'Missing'), h('th', null, ''))),
        h('tbody', null, rows.map(r => r.tr)))), err));
    refresh();
    setTimeout(() => scanner.focusInput(), 300);
    const btn = h('button', { class: 'btn btn-primary' }, 'Review delivery');
    const pending = d.items.filter(i => i.CostPending && !i.Received).length;
    mount(footer, h('button', { class: 'btn btn-outline-secondary', onclick: showDetail }, 'Back'),
      pending && can(ctx.me, 'purchases.create') ? h('button', { class: 'btn btn-warning', onclick: showCosts }, icon('cash-coin', 'me-1'), `Enter costs (${pending})`) : null, btn);
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(headF);
      if (!ok) return;
      const items = rows.map(r => ({ purchaseItemId: r.i.PurchaseItemID, acceptedQuantity: Number(r.acc.value) || 0, damagedQuantity: Number(r.dmg.value) || 0, missingQuantity: Number(r.mis.value) || 0, name: r.i.ProductName, out: r.i.OutstandingQuantity }));
      const over = items.find(x => x.acceptedQuantity + x.damagedQuantity > x.out);
      if (over) { mount(err, alertBox(`${over.name}: you entered more than is outstanding (${over.out}).`, 'warning')); return; }
      const used = items.filter(x => x.acceptedQuantity + x.damagedQuantity + x.missingQuantity > 0);
      if (!used.length) { mount(err, alertBox('Nothing is counted yet. Scan the items, or press "All here" on the lines that arrived.', 'warning')); return; }
      const untouched = items.filter(x => x.acceptedQuantity + x.damagedQuantity + x.missingQuantity === 0).length;
      if (!await confirmDialog({ title: 'Post this delivery to stock?', body: h('div', null, h('ul', null, used.map(x => h('li', null, `${x.name}: ${x.acceptedQuantity} into stock${x.damagedQuantity ? ', ' + x.damagedQuantity + ' damaged' : ''}${x.missingQuantity ? ', ' + x.missingQuantity + ' missing' : ''}`))),
        untouched ? h('p', { class: 'small text-muted mb-0' }, `${untouched} line(s) with nothing counted stay open for a later delivery.`) : null), confirmText: 'Post delivery' })) return;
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

/** "4,50" / "1.234,56" / "12.5" → Number; '' → undefined; anything else → null. */
function decimal(t) {
  let s = String(t ?? '').trim().replace(/[€$D\s]/gi, '');
  if (!s) return undefined;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
const SIGN = { GMD: 'D', EUR: '€', USD: '$' };

/** v1.9: currency + exchange rate picker for a supplier invoice. Fetches today's rate; the person may type another. */
function currencyPicker(onChange, initial = 'GMD') {
  let source = '', listeners = [];
  const sel = h('select', { class: 'form-select', 'aria-label': 'Invoice currency' }, ['GMD', 'EUR', 'USD'].map(c => h('option', { value: c, selected: c === initial || null }, { GMD: 'Dalasi (D)', EUR: 'Euro (€)', USD: 'US dollar ($)' }[c])));
  const rate = h('input', { class: 'form-control', inputmode: 'decimal', placeholder: 'Fetching…', readonly: true, 'aria-label': 'Exchange rate' });
  const pre = h('span', { class: 'input-group-text' }, '1 € =');
  const note = h('div', { class: 'form-text' });
  const btn = h('button', { type: 'button', class: 'btn btn-outline-secondary' }, icon('arrow-repeat', 'me-1'), "Today's rate");
  const rateCol = h('div', { class: 'col-md-8', hidden: true }, h('label', { class: 'form-label' }, 'Exchange rate to dalasi (live)'), h('div', { class: 'input-group' }, pre, rate, h('span', { class: 'input-group-text' }, 'D'), btn), note);
  const fire = () => listeners.forEach(f => f());
  async function live() {
    const c = sel.value; if (c === 'GMD') return;
    mount(note, 'Fetching today\'s rate…');
    try {
      const r = await call('fx.rates', { currency: c });
      const x = r.rates[c];
      if (sel.value !== c) return;
      if (x) { rate.value = x.rate; rate.readOnly = true; source = `${x.source}${x.asOf ? ' (' + String(x.asOf).slice(0, 25) + ')' : ''}`; mount(note, `Live rate from ${source}.`); }
      else { source = 'Entered'; rate.readOnly = false; rate.placeholder = 'e.g. 80.50'; mount(note, h('span', { class: 'text-danger' }, 'No online rate could be fetched. Type the rate.')); }
    } catch (e) { source = 'Entered'; rate.readOnly = false; mount(note, h('span', { class: 'text-danger' }, errorText(e))); }
    fire();
  }
  sel.addEventListener('change', () => { rateCol.hidden = sel.value === 'GMD'; pre.textContent = `1 ${SIGN[sel.value]} =`; rate.value = ''; source = ''; onChange(); live(); fire(); });
  rate.addEventListener('input', () => { source = 'Entered'; fire(); });
  btn.addEventListener('click', live);
  const node = h('div', { class: 'row align-items-start' }, h('div', { class: 'col-md-4 mb-3' }, h('label', { class: 'form-label' }, 'Prices on the invoice are in'), sel), rateCol);
  return {
    node, currency: () => sel.value, foreign: () => sel.value !== 'GMD', sign: () => SIGN[sel.value],
    rate: () => sel.value === 'GMD' ? 1 : decimal(rate.value), source: () => source || 'Entered', onRate: (f) => listeners.push(f)
  };
}
