import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, dataTable, submit, modal, spinner, alertBox, errorText, badge, confirmDialog, emptyState } from '../ui.js';
import { call } from '../api.js';
import { can } from '../permissions.js';
import { num, fmtDateTime } from '../utilities.js';

boot({ page: 'stock-count', title: 'Stock count', any: ['stockcount.submit', 'stockcount.view'] }, async (main, me) => {
  // v1.11: sales staff only view past counts; counting is for the CEO and the System Administrator.
  if (!can(me, 'stockcount.submit')) { mount(main, tabs([{ id: 'history', label: 'Past counts', icon: 'clock-history', render: () => historyTab() }])); return; }
  const locations = await call('locations.list', {});
  mount(main, tabs([
    { id: 'count', label: 'Count stock', icon: 'clipboard-check', render: () => countTab(locations) },
    { id: 'history', label: 'Past counts', icon: 'clock-history', render: () => historyTab() }
  ]));
});

function countTab(locations) {
  const loc = h('select', { class: 'form-select form-select-lg', id: 'loc' }, locations.map(l => h('option', { value: l.LocationID }, l.LocationName)));
  const filter = h('input', { class: 'form-control', type: 'search', placeholder: 'Find a product in the list', 'aria-label': 'Find product' });
  const list = h('div');
  const counted = new Map();
  let products = [];
  const err = h('div');
  const btn = h('button', { class: 'btn btn-primary btn-lg' }, icon('send', 'me-1'), 'Review and submit count');
  async function load() {
    mount(list, spinner());
    counted.clear();
    try { products = (await call('products.list', { status: 'Active', pageSize: 500 })).items; } catch (e) { mount(list, alertBox(errorText(e))); return; }
    render();
  }
  function render() {
    const q = filter.value.trim().toLowerCase();
    const rows = products.filter(p => !q || (p.ProductName + ' ' + p.SKU + ' ' + (p.Barcode || '') + ' ' + (p.ShelfLocation || '')).toLowerCase().includes(q));
    if (!rows.length) { mount(list, emptyState('No products match')); return; }
    mount(list, h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
      h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', null, 'Shelf'), h('th', { style: { width: '160px' } }, 'Counted'))),
      h('tbody', null, rows.map(p => {
        const inp = h('input', { class: 'form-control', type: 'number', min: 0, inputmode: 'numeric', 'aria-label': 'Counted quantity for ' + p.ProductName, value: counted.has(p.ProductID) ? counted.get(p.ProductID) : '' });
        inp.addEventListener('input', () => { if (inp.value === '') counted.delete(p.ProductID); else counted.set(p.ProductID, Number(inp.value)); summary(); });
        return h('tr', null, h('td', null, h('div', { class: 'fw-semibold' }, p.ProductName), h('div', { class: 'small text-muted' }, p.SKU)), h('td', null, p.ShelfLocation || ''), h('td', null, inp));
      })))));
  }
  const sum = h('span', { class: 'text-muted' });
  const summary = () => { sum.textContent = `${counted.size} product(s) counted`; };
  filter.addEventListener('input', render);
  loc.addEventListener('change', load);
  btn.addEventListener('click', async () => {
    mount(err, null);
    if (!counted.size) { mount(err, alertBox('Enter the counted quantity for at least one product.', 'warning')); return; }
    const bad = [...counted.values()].some(v => !(v >= 0) || Math.floor(v) !== v);
    if (bad) { mount(err, alertBox('Counted quantities must be whole numbers, 0 or more.', 'warning')); return; }
    if (!await confirmDialog({ title: 'Submit this count?', body: `${counted.size} product(s) at ${loc.selectedOptions[0].textContent}. Differences are sent to the CEO; stock does not change until they approve.`, confirmText: 'Submit count' })) return;
    const r = await submit(btn, 'stockCount.submit', { locationId: loc.value, items: [...counted.entries()].map(([productId, actualQuantity]) => ({ productId, actualQuantity })) }, { onError: e => mount(err, alertBox(errorText(e))) });
    if (r) { mount(err, alertBox(r.differences ? `Count saved. ${r.differences} difference(s) sent for CEO approval.` : 'Count saved. Everything matched.', 'success')); counted.clear(); render(); summary(); }
  });
  load(); summary();
  return h('div', { class: 'stack' },
    card(null, h('div', { class: 'row g-3 align-items-end' }, h('div', { class: 'col-md-4' }, h('label', { class: 'form-label', for: 'loc' }, 'Location being counted'), loc), h('div', { class: 'col-md-8' }, h('p', { class: 'text-muted mb-0' }, 'Count what is physically on the shelf. Leave a product empty if you did not count it. Expected quantities are hidden so the count stays honest.')))),
    card('Products', h('div', { class: 'stack' }, filter, list, err, h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2' }, sum, btn))));
}

function historyTab() {
  return card(null, dataTable({
    search: false, load: (p) => call('stockCount.list', p),
    columns: [{ key: 'CountDate', label: 'Date', type: 'datetime' }, { key: 'LocationName', label: 'Location' }, { key: 'CountedByName', label: 'Counted by' }, { key: 'items', label: 'Products', render: r => num(r.items.length), sortable: false }, { key: 'diff', label: 'Differences', sortable: false, render: r => num(r.items.filter(i => i.Variance !== 0).length) }, { key: 'Status', label: 'Status', type: 'badge' }],
    onRow: (r) => modal({ title: `Count ${fmtDateTime(r.CountDate)}`, size: 'modal-lg', body: h('table', { class: 'table table-sm' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Expected'), h('th', { class: 'text-end' }, 'Counted'), h('th', { class: 'text-end' }, 'Difference'))),
      h('tbody', null, r.items.map(i => h('tr', { class: i.Variance ? 'table-warning' : null }, h('td', null, i.ProductName), h('td', { class: 'text-end' }, num(i.ExpectedQuantity)), h('td', { class: 'text-end' }, num(i.ActualQuantity)), h('td', { class: 'text-end fw-semibold' }, (i.Variance > 0 ? '+' : '') + i.Variance))))) }),
    empty: { title: 'No counts yet' }
  }));
}
