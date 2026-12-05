import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, dataTable, selectFilter, field, readForm, submit, modal, alertBox, errorText, spinner, confirmDialog } from '../ui.js';
import { call } from '../api.js';
import { money, pct, fmtDateTime, parseMoney } from '../utilities.js';
import { can, ceoDirect } from '../permissions.js';
let ME = null;
import { productPicker } from './inventory.js';

const FLAG = { NEGATIVE_MARGIN: ['Selling below cost', 'danger'], LOW_MARGIN: ['Low margin', 'warning'], NO_COST: ['No cost yet', 'secondary'] };

boot({ page: 'pricing', title: 'Pricing', any: ['pricing.request', 'pricing.approve'] }, async (main, me) => {
  ME = me;
  const defs = [];
  if (can(me, 'inventory.cost.view')) defs.push({ id: 'margins', label: 'Margins and recommendations', icon: 'calculator', render: () => margins(me) });
  defs.push({ id: 'needed', label: 'Needs a price', icon: 'tag', render: () => needsPrice(me) });
  defs.push({ id: 'requests', label: 'Price change requests', icon: 'list-check', render: () => requests(me) });
  mount(main, tabs(defs));
});

function requestDialog(product, suggested, onDone) {
  let picked = product;
  const f = h('form', null,
    product ? h('p', null, h('strong', null, product.ProductName), ` · now ${money(product.SellingPrice)}`) : productPicker('Product', p => { picked = p; }),
    field({ label: 'New selling price', name: 'newPrice', money: true, required: true, value: suggested || null }),
    field({ label: 'Reason', name: 'reason', required: true, max: 200, placeholder: 'For example: supplier cost increase' }));
  const err = h('div');
  const direct = ceoDirect(ME);
  const btn = h('button', { class: 'btn btn-primary' }, direct ? 'Change price now' : 'Send for approval');
  const m = modal({ title: direct ? 'Change a selling price' : 'Request a price change', body: h('div', null, f, err, h('p', { class: 'small text-muted mb-0' }, direct ? 'The new price is used at once and kept in price history.' : 'The price changes only after an independent approver agrees.')), footer: [btn] });
  btn.addEventListener('click', async () => {
    mount(err, null);
    if (!picked) { mount(err, alertBox('Choose a product.', 'warning')); return; }
    const { values, ok } = readForm(f, { newPrice: { money: true } });
    if (!ok) return;
    if (await submit(btn, 'pricing.request', Object.assign({ productId: picked.ProductID }, values), { success: direct ? 'Price changed.' : 'Price change sent for approval.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); onDone && onDone(); }
  });
}

function margins(me) {
  const target = h('input', { class: 'form-control', type: 'number', min: 0, max: 90, id: 'tm', value: me.settings.targetMarginPercent, style: { width: '110px' } });
  const box = h('div', null, spinner());
  async function load() {
    mount(box, spinner());
    try {
      const r = await call('pricing.recommend', { targetMarginPercent: Number(target.value) });
      mount(box, h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
        h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Landed unit cost'), h('th', { class: 'text-end' }, 'Price now'), h('th', { class: 'text-end' }, 'Margin now'), h('th', { class: 'text-end' }, 'Recommended'), h('th', null, 'Note'), h('th'))),
        h('tbody', null, r.items.map(i => h('tr', null, h('td', null, i.ProductName, h('div', { class: 'small text-muted' }, i.SKU)), h('td', { class: 'text-end tabular' }, money(i.UnitCost)), h('td', { class: 'text-end tabular' }, money(i.SellingPrice)), h('td', { class: 'text-end tabular' }, pct(i.MarginPercent)), h('td', { class: 'text-end tabular fw-semibold' }, i.RecommendedPrice ? money(i.RecommendedPrice) : '–'),
          h('td', null, i.Flag ? h('span', { class: `badge text-bg-${FLAG[i.Flag][1]}` }, FLAG[i.Flag][0]) : null, i.CostChangePercent ? h('div', { class: 'small text-muted' }, `Last cost change ${i.CostChangePercent > 0 ? '+' : ''}${i.CostChangePercent}%`) : null),
          h('td', { class: 'text-end' }, can(me, 'pricing.request') && i.RecommendedPrice && i.RecommendedPrice !== i.SellingPrice ? h('button', { class: 'btn btn-sm btn-outline-primary', onclick: () => requestDialog({ ProductID: i.ProductID, ProductName: i.ProductName, SellingPrice: i.SellingPrice }, i.RecommendedPrice, load) }, ceoDirect(me) ? 'Change price' : 'Request change') : null)))))));
    } catch (e) { mount(box, alertBox(errorText(e))); }
  }
  target.addEventListener('change', load);
  load();
  return card(null, h('div', null, h('div', { class: 'd-flex flex-wrap align-items-center gap-2 mb-3' }, h('label', { for: 'tm', class: 'form-label mb-0' }, 'Target gross margin (%)'), target, h('span', { class: 'small text-muted' }, 'Recommended price = landed unit cost ÷ (1 − target margin), rounded up to the next dalasi. Prices never change automatically.')), box));
}

function requests(me) {
  const table = dataTable({
    search: false,
    filters: [selectFilter('status', 'Status', [{ value: 'Pending', label: 'Waiting for approval' }, { value: '', label: 'All' }, { value: 'Approved', label: 'Approved' }, { value: 'Rejected', label: 'Rejected' }, { value: 'Initial', label: 'Initial prices' }], 'Pending')],
    toolbar: can(me, 'pricing.request') ? h('button', { class: 'btn btn-primary ms-auto', onclick: () => requestDialog(null, null, () => table.refresh()) }, icon('plus-lg', 'me-1'), ceoDirect(me) ? 'Change a price' : 'Request price change') : null,
    load: p => call('pricing.list', p),
    columns: [{ key: 'RequestedAt', label: 'Requested', type: 'datetime' }, { key: 'ProductName', label: 'Product' }, { key: 'OldPrice', label: 'From', type: 'money', align: 'end' }, { key: 'NewPrice', label: 'To', type: 'money', align: 'end' }, { key: 'Reason', label: 'Reason', hideSm: true }, { key: 'RequestedByName', label: 'By', hideSm: true }, { key: 'ApprovedByName', label: 'Decided by', hideSm: true }, { key: 'Status', label: 'Status', type: 'badge' }],
    rowActions: r => r.CanApprove ? [h('button', { class: 'btn btn-sm btn-success me-1', onclick: () => decide(r, 'approve') }, 'Approve'), h('button', { class: 'btn btn-sm btn-outline-danger', onclick: () => decide(r, 'reject') }, 'Reject')] : (r.Status === 'Pending' ? h('span', { class: 'small text-muted' }, 'Waiting for the CEO') : null),
    empty: { title: 'No price change requests' }
  });
  async function decide(r, decision) {
    if (!await confirmDialog({ title: decision === 'approve' ? 'Approve new price?' : 'Reject price change?', body: `${r.ProductName}: ${money(r.OldPrice)} → ${money(r.NewPrice)}`, confirmText: decision === 'approve' ? 'Approve' : 'Reject', danger: decision === 'reject' })) return;
    if (await submit(h('button'), 'pricing.approve', { priceChangeId: r.PriceChangeID, decision }, { success: decision === 'approve' ? 'New price is live.' : 'Price change rejected.' })) table.refresh();
  }
  return card(null, table);
}

/** Products with no selling price yet (for example from a supply import). A price approver sets first prices here in one go. */
function needsPrice(me) {
  const canSet = can(me, 'pricing.approve');
  const box = h('div', null, spinner());
  const inputs = new Map();
  const err = h('div');
  const btn = h('button', { class: 'btn btn-primary' }, icon('check2', 'me-1'), 'Save prices');
  async function load() {
    mount(box, spinner()); inputs.clear();
    let res;
    try { res = await call('pricing.needed', { pageSize: 500 }); } catch (e) { mount(box, alertBox(errorText(e))); return; }
    if (!res.items.length) { mount(box, h('p', { class: 'text-muted mb-0' }, 'Every product has a selling price.')); return; }
    const showCost = res.items.some(i => i.UnitCost !== undefined);
    mount(box, h('div', null,
      h('p', { class: 'small text-muted' }, canSet
        ? 'These products cannot be sold until they have a price. Enter the prices you know and press Save; leave the rest empty for later. Later changes go through a price change request.'
        : 'These products cannot be sold until a price approver gives them a price.'),
      h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
        h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', null, 'Category'), showCost ? h('th', { class: 'text-end' }, 'Unit cost') : null, showCost ? h('th', { class: 'text-end' }, 'Suggested') : null, canSet ? h('th', null, 'Selling price (D)') : null)),
        h('tbody', null, res.items.map(i => {
          const inp = canSet ? h('input', { class: 'form-control', inputmode: 'decimal', placeholder: i.Recommended ? (i.Recommended / 100).toFixed(2) : '0.00', 'aria-label': 'Price of ' + i.ProductName }) : null;
          if (inp) inputs.set(i.ProductID, { inp, name: i.ProductName });
          return h('tr', null, h('td', null, i.ProductName, h('div', { class: 'small text-muted' }, i.SKU)), h('td', null, i.CategoryName),
            showCost ? h('td', { class: 'text-end tabular' }, i.UnitCost ? money(i.UnitCost) : 'Not known') : null,
            showCost ? h('td', { class: 'text-end tabular' }, i.Recommended ? h('button', { type: 'button', class: 'btn btn-link btn-sm p-0', title: 'Use this price', onclick: () => { inp.value = (i.Recommended / 100).toFixed(2); } }, money(i.Recommended)) : '–') : null,
            canSet ? h('td', { style: { width: '170px' } }, inp) : null);
        })))),
      err, canSet ? h('div', { class: 'text-end' }, btn) : null));
  }
  btn.addEventListener('click', async () => {
    mount(err, null);
    const items = [];
    for (const [productId, { inp, name }] of inputs) {
      if (!inp.value.trim()) continue;
      const v = parseMoney(inp.value);
      if (!(v > 0)) { mount(err, alertBox(`Enter a price above zero for ${name}, or leave it empty.`, 'warning')); return; }
      items.push({ productId, newPrice: v, name });
    }
    if (!items.length) { mount(err, alertBox('Enter at least one price.', 'warning')); return; }
    if (!await confirmDialog({ title: `Set ${items.length} price(s)?`, body: h('ul', null, items.slice(0, 40).map(i => h('li', null, `${i.name}: ${money(i.newPrice)}`))), confirmText: 'Set prices' })) return;
    if (await submit(btn, 'pricing.setFirst', { items: items.map(({ productId, newPrice }) => ({ productId, newPrice })) }, { success: `${items.length} price(s) set. These products can now be sold.`, onError: e => mount(err, alertBox(errorText(e))) })) load();
  });
  load();
  return card(null, box);
}
