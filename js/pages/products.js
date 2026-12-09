import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, dataTable, selectFilter, field, readForm, submit, modal, alertBox, errorText, badge } from '../ui.js';
import { call } from '../api.js';
import { money, num, pct } from '../utilities.js';
import { startCamera, cameraError, beep } from '../../components/scanner.js';
import { can } from '../permissions.js';
import { pageHeader } from '../layout.js';

boot({ page: 'products', title: 'Products', any: ['products.view'] }, async (main, me) => {
  const [cats, locs] = await Promise.all([call('categories.list', {}), call('locations.list', {})]);
  const ctx = { me, cats, locs };
  const defs = [{ id: 'list', label: 'Products', icon: 'lightbulb', render: () => list(ctx) }];
  if (can(me, 'products.manage')) {
    defs.push({ id: 'categories', label: 'Categories', icon: 'collection', render: () => simpleList('Categories', cats, 'CategoryName', 'categories.create', 'categoryName', 'Category name') });
    defs.push({ id: 'locations', label: 'Locations', icon: 'geo-alt', render: () => simpleList('Stock locations', locs, 'LocationName', 'locations.create', 'locationName', 'Location name') });
  }
  mount(main, tabs(defs, 'list'));
  if (location.hash === '#new' && can(me, 'products.manage')) editProduct(ctx, null);
});

function list(ctx) {
  const { me, cats } = ctx;
  const cost = can(me, 'inventory.cost.view');
  const cols = [
    { key: 'ProductName', label: 'Product', render: r => h('div', null, h('div', { class: 'fw-semibold' }, r.ProductName), h('div', { class: 'small text-muted' }, [r.Wattage, r.ColourTemperature, r.Voltage].filter(Boolean).join(' · '))) },
    { key: 'SKU', label: 'SKU' }, { key: 'CategoryName', label: 'Category', hideSm: true },
    { key: 'SellingPrice', label: 'Price', align: 'end', render: r => r.SellingPrice > 0 ? money(r.SellingPrice) : h('span', { class: 'badge rounded-pill text-bg-warning' }, 'No price yet') }, { key: 'OnHand', label: 'On hand', align: 'end', render: r => h('span', { class: 'stock-left ' + (r.OnHand > 0 ? 'in' : 'out') }, num(r.OnHand)) }, { key: 'StockStatus', label: 'Stock', type: 'badge' }
  ];
  if (cost) cols.splice(4, 0, { key: 'AverageUnitCost', label: 'Avg cost', type: 'money', align: 'end', hideSm: true }, { key: 'MarginPercent', label: 'Margin', type: 'pct', align: 'end', hideSm: true });
  const table = dataTable({
    searchPlaceholder: 'Name, SKU, barcode, brand or model',
    filters: [selectFilter('categoryId', 'Category', [{ value: '', label: 'All categories' }].concat(cats.map(c => ({ value: c.CategoryID, label: c.CategoryName })))),
      selectFilter('stockStatus', 'Stock', [{ value: '', label: 'Any' }, { value: 'LOW', label: 'Low stock' }, { value: 'OUT', label: 'Out of stock' }]),
      selectFilter('status', 'Status', [{ value: '', label: 'Active and inactive' }, { value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }, { value: 'Archived', label: 'Archived' }])],
    toolbar: can(me, 'products.manage') ? h('button', { class: 'btn btn-primary ms-auto', onclick: () => editProduct(ctx, null, table) }, icon('plus-lg', 'me-1'), 'Register product') : null,
    load: (p) => call('products.list', p), columns: cols,
    onRow: can(me, 'products.manage') ? (r) => editProduct(ctx, r, table) : null,
    empty: { title: 'No products found', hint: can(me, 'products.manage') ? 'Register your first product.' : '' }
  });
  ctx.table = table;
  return card(null, table);
}

function editProduct(ctx, p, table) {
  const { cats, locs } = ctx;
  const isNew = !p;
  const sec = (title, ...fields) => h('fieldset', { class: 'mb-2' }, h('legend', { class: 'h6 text-muted text-uppercase small mt-2' }, title), h('div', { class: 'row' }, fields));
  const f = h('form', null,
    sec('Basics',
      field({ label: 'Product name', name: 'productName', required: true, value: p?.ProductName, col: 'col-md-8', max: 120 }),
      field({ label: 'Category', name: 'categoryId', type: 'select', required: true, value: p?.CategoryID, col: 'col-md-4', options: cats.map(c => ({ value: c.CategoryID, label: c.CategoryName })) }),
      barcodeField(p),
      field({ label: 'SKU', name: 'sku', value: p?.SKU, col: 'col-md-4', help: 'Needed only if there is no barcode or QR code. Letters, numbers, dashes.', max: 40 }),
      field({ label: 'Unit', name: 'unit', value: p?.Unit || 'pcs', col: 'col-md-4', max: 20 })),
    sec('LED details',
      field({ label: 'Wattage', name: 'wattage', value: p?.Wattage, col: 'col-6 col-md-3', placeholder: '9W', max: 20 }),
      field({ label: 'Voltage', name: 'voltage', value: p?.Voltage, col: 'col-6 col-md-3', placeholder: '220-240V', max: 30 }),
      field({ label: 'Colour temperature', name: 'colourTemperature', value: p?.ColourTemperature, col: 'col-6 col-md-3', placeholder: '3000K', max: 30 }),
      field({ label: 'Lumens', name: 'lumens', value: p?.Lumens, col: 'col-6 col-md-3', placeholder: '806', max: 20 }),
      field({ label: 'Brand', name: 'brand', value: p?.Brand, col: 'col-md-4', max: 60 }),
      field({ label: 'Model', name: 'model', value: p?.Model, col: 'col-md-4', max: 60 }),
      field({ label: 'Warranty', name: 'warrantyPeriod', value: p?.WarrantyPeriod, col: 'col-md-4', placeholder: '12 months', max: 40 })),
    sec('Price and stock',
      isNew ? field({ label: 'Selling price', name: 'sellingPrice', money: true, required: true, col: 'col-md-4' }) : h('div', { class: 'col-md-4 mb-3' }, h('div', { class: 'form-label' }, 'Selling price'), h('div', { class: 'fs-5 fw-semibold' }, p.SellingPrice > 0 ? money(p.SellingPrice) : 'No price yet'), h('div', { class: 'form-text' }, 'Change prices on the Pricing page. The CEO approves changes.')),
      field({ label: 'Reorder when stock reaches', name: 'reorderLevel', type: 'number', min: 0, value: p?.ReorderLevel ?? 10, col: 'col-md-4' }),
      field({ label: 'Usual order quantity', name: 'reorderQuantity', type: 'number', min: 0, value: p?.ReorderQuantity ?? 50, col: 'col-md-4' }),
      field({ label: 'Main location', name: 'defaultLocationId', type: 'select', value: p?.DefaultLocationID, col: 'col-md-4', options: locs.map(l => ({ value: l.LocationID, label: l.LocationName })) }),
      field({ label: 'Shelf / bin', name: 'shelfLocation', value: p?.ShelfLocation, col: 'col-md-4', max: 60 }),
      !isNew ? field({ label: 'Status', name: 'status', type: 'select', placeholder: false, value: p.Status, col: 'col-md-4', options: [{ value: 'Active', label: 'Active (can be sold)' }, { value: 'Inactive', label: 'Inactive (hidden from sale)' }, { value: 'Archived', label: 'Archived' }] }) : null));
  const err = h('div');
  const btn = h('button', { class: 'btn btn-primary', type: 'button' }, isNew ? 'Register product' : 'Save changes');
  // A handheld scanner presses Enter after the code: stay in the form instead of doing anything else.
  f.querySelector('[name=barcode]').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  const m = modal({ title: isNew ? 'Register a product' : 'Edit ' + p.ProductName, body: h('div', null, f, err), footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), btn], size: 'modal-lg', static: true });
  btn.addEventListener('click', async () => {
    mount(err, null);
    const { values, ok } = readForm(f, { sellingPrice: { money: true } });
    if (!ok) return;
    if (!String(values.sku || '').trim() && !String(values.barcode || '').trim()) { mount(err, alertBox('Scan or type the barcode / QR code, or enter an SKU. One of the two is required.', 'warning')); return; }
    if (!isNew) { values.productId = p.ProductID; values.version = p.Version; }
    const r = await submit(btn, isNew ? 'products.create' : 'products.update', values, { success: isNew ? 'Product registered.' : 'Product saved.', onError: e => mount(err, alertBox(errorText(e))) });
    if (r) { m.close(); (table || ctx.table)?.refresh(); }
  });
}

/**
 * Barcode / QR box with a camera button, so the code on the box can be read with the phone instead of typed. The text
 * read is saved exactly; scanning the same code at a sale then finds this product.
 */
function barcodeField(p) {
  const wrap = field({ label: 'Barcode or QR code', name: 'barcode', value: p?.Barcode, col: 'col-md-4', max: 200, help: 'Scan the code on the box (camera or handheld scanner), or type it.' });
  const input = wrap.querySelector('input');
  const camBtn = h('button', { type: 'button', class: 'btn btn-outline-primary', title: 'Read the code with the camera', 'aria-label': 'Read the code with the camera' }, icon('camera'));
  const group = h('div', { class: 'input-group' });
  input.replaceWith(group);
  group.append(input, camBtn);
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const note = h('div', { class: 'small mt-1' });
  const box = h('div', { class: 'scan-camera', hidden: true }, video, h('div', { class: 'scan-frame', 'aria-hidden': 'true' }));
  wrap.append(box, note);
  let cam = null;
  const stop = () => { if (cam) { try { cam.stop(); } catch { /* stopped */ } cam = null; } box.hidden = true; camBtn.replaceChildren(icon('camera')); };
  camBtn.addEventListener('click', async () => {
    if (cam || !box.hidden) { stop(); note.textContent = ''; return; }
    box.hidden = false; camBtn.replaceChildren(icon('x-lg')); note.textContent = 'Hold the barcode or QR code inside the box…';
    try {
      cam = await startCamera(video, (code) => {
        if (!cam) return;
        input.value = String(code).replace(/\s+/g, ' ').trim().slice(0, 200);
        beep(true); stop();
        note.textContent = 'Code read. Save to link it to this product.';
      });
    } catch (e) { stop(); note.textContent = cameraError(e); }
  });
  const watch = setInterval(() => { if (!wrap.isConnected && wrap.dataset.shown) { stop(); clearInterval(watch); } else if (wrap.isConnected) wrap.dataset.shown = '1'; }, 1000);
  return wrap;
}

function simpleList(title, rows, labelKey, action, field_, label) {
  const listBox = h('ul', { class: 'list-group mb-3' }, rows.map(r => h('li', { class: 'list-group-item d-flex justify-content-between' }, r[labelKey], r.Description ? h('span', { class: 'small text-muted' }, r.Description) : null)));
  const f = h('form', { class: 'row g-2 align-items-end' }, field({ label, name: field_, required: true, col: 'col-md-6 mb-0', max: 60 }), field({ label: 'Description', name: 'description', col: 'col-md-6 mb-0', max: 200 }));
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus-lg', 'me-1'), 'Add');
  f.append(h('div', { class: 'col-12 mt-3' }, btn));
  f.addEventListener('submit', async (e) => { e.preventDefault(); const { values, ok } = readForm(f); if (ok && await submit(btn, action, values, { success: 'Added.' })) location.reload(); });
  return card(title, h('div', null, listBox, f));
}
