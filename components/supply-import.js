// Import supplier invoices from a CSV or Excel file. The file is read in the browser, checked by the
// server (preview, nothing saved), then imported in one step. New suppliers, categories and
// products in the file are added automatically.
import { h, icon, mount, field, modal, spinner, alertBox, errorText, submit } from '../js/ui.js';
import { call } from '../js/api.js';
import { money, num, fmtDate, todayKey } from '../js/utilities.js';
import { can } from '../js/permissions.js';

export const TEMPLATE_COLUMNS = ['Supplier', 'Invoice Number', 'Invoice Date', 'Freight', 'Other Costs', 'Discount', 'SKU', 'Barcode', 'Product Name', 'Category', 'Quantity', 'Unit Cost', 'Selling Price', 'Brand', 'Model', 'Wattage', 'Voltage', 'Colour Temperature', 'Supplier Phone'];
const TEMPLATE_ROWS = [
  ['Bright Lights Co', 'BL-1001', '15/11/2026', '500.00', '', '', '', '', 'LED panel light 18W', 'Panels', '20', '150.00', '250.00', 'Brite', 'PL-18', '18W', '220-240V', '6500K', '+220 7000000'],
  ['Bright Lights Co', 'BL-1001', '15/11/2026', '', '', '', 'TUBE-T8-120', '', 'T8 LED tube 1.2m', 'Tubes', '50', '90.00', '160.00', 'Brite', '', '18W', '220-240V', '4000K', '']
];

/** Simple, strict CSV reader: commas or semicolons, quoted fields, "" inside quotes. */
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return toObjects(rows);
}

function toObjects(rows) {
  const head = (rows.shift() || []).map(x => String(x).trim());
  return rows.filter(r => r.some(x => String(x).trim() !== '')).map(r => {
    const o = {}; head.forEach((k, i) => { if (k) o[k] = r[i] === undefined || r[i] === null ? '' : r[i]; }); return o;
  });
}

let xlsxLoading;
function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxLoading = xlsxLoading || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/xlsx.full.min.js', import.meta.url).href;
    s.onload = () => res(window.XLSX); s.onerror = () => { xlsxLoading = null; rej(new Error('The Excel reader could not be loaded. Save the file as CSV and try again.')); };
    document.head.appendChild(s);
  });
  return xlsxLoading;
}

async function readFile(file) {
  if (file.size > 3 * 1024 * 1024) throw new Error('The file is larger than 3 MB. Split it into smaller files.');
  if (/\.csv$|\.txt$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
  if (/\.xlsx?$/i.test(file.name)) {
    const XLSX = await loadXlsx();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).map(r => r.map(v =>
      v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(v)));
    return toObjects(rows);
  }
  throw new Error('Choose a .csv or .xlsx file.');
}

function downloadTemplate() {
  const esc = v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const csv = [TEMPLATE_COLUMNS, ...TEMPLATE_ROWS].map(r => r.map(esc).join(',')).join('\r\n') + '\r\n';
  const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), download: 'B-LED supply import template.csv' });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function importSupplies(ctx, onDone) {
  let rows = null, fileName = '';
  const canReceive = can(ctx.me, 'supplies.receive');
  const fileInput = h('input', { class: 'form-control', type: 'file', accept: '.csv,.xlsx,.xls,text/csv', id: 'impFile' });
  const receiveBox = canReceive ? field({ label: 'The goods have arrived: put everything into stock now', name: 'receiveAll', type: 'checkbox', help: 'Leave unticked to receive each delivery later from the purchase, counting damaged and missing units.' }) : null;
  const receiveCheck = receiveBox && receiveBox.querySelector('input');
  const receiveOpts = h('div', { class: 'row', hidden: true },
    field({ label: 'Put stock in', name: 'locationId', type: 'select', required: true, placeholder: false, col: 'col-sm-6', options: ctx.locations.map(l => ({ value: l.LocationID, label: l.LocationName })) }),
    field({ label: 'Received on', name: 'receivedDate', type: 'date', required: true, col: 'col-sm-6', value: todayKey() }));
  const result = h('div', { 'aria-live': 'polite' });
  const importBtn = h('button', { class: 'btn btn-primary', disabled: true }, icon('cloud-upload', 'me-1'), 'Import');
  const options = () => {
    const o = { rows };
    if (receiveCheck && receiveCheck.checked) {
      o.receiveAll = true;
      o.locationId = receiveOpts.querySelector('[name=locationId]').value;
      o.receivedDate = receiveOpts.querySelector('[name=receivedDate]').value;
    }
    return o;
  };

  const body = h('div', null,
    h('p', null, 'Upload a CSV or Excel file with one line per product on the supplier invoice. Suppliers, categories and products that do not exist yet are added automatically. Existing products are matched by SKU, barcode or exact name.'),
    h('p', { class: 'small' }, h('button', { type: 'button', class: 'btn btn-link p-0 align-baseline', onclick: downloadTemplate }, icon('download', 'me-1'), 'Download the template'),
      ' · Needed on every line: ', h('strong', null, 'Supplier, Invoice Number, Product Name or SKU, Quantity'), '. ', h('strong', null, 'Unit Cost'), ' and ', h('strong', null, 'Selling Price'), ' may be left empty and added later. Amounts in dalasi, dates as DD/MM/YYYY.'),
    h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'impFile' }, 'File'), fileInput),
    receiveBox, receiveOpts, result);
  const m = modal({ title: 'Import supplies from a file', size: 'modal-lg', body, footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), importBtn] });

  async function preview() {
    importBtn.disabled = true;
    if (!rows) return;
    mount(result, spinner('Checking the file…'));
    try {
      showPreview(await call('purchases.importPreview', options()));
    } catch (e) { mount(result, alertBox(errorText(e))); }
  }

  function showPreview(p) {
    const blocks = [];
    blocks.push(h('h3', { class: 'h6 mt-2' }, `${fileName}: ${num(p.rowCount)} line(s), ${num(p.invoices.length)} invoice(s)`));
    if (p.errorCount) {
      blocks.push(alertBox(h('div', null, h('strong', null, `${num(p.errorCount)} problem(s) to fix. Nothing will be imported until the file is corrected.`),
        h('ul', { class: 'mb-0 mt-1 small' }, p.errors.map(e => h('li', null, `Line ${e.row}: ${e.message}`)))), 'danger'));
    }
    const adds = [];
    if (p.newSuppliers.length) adds.push(h('li', null, h('strong', null, `${p.newSuppliers.length} new supplier(s): `), p.newSuppliers.join(', ')));
    if (p.newCategories.length) adds.push(h('li', null, h('strong', null, `${p.newCategories.length} new categor${p.newCategories.length === 1 ? 'y' : 'ies'}: `), p.newCategories.join(', ')));
    if (p.newProducts.length) adds.push(h('li', null, h('strong', null, `${p.newProducts.length} new product(s): `),
      p.newProducts.slice(0, 30).map(x => `${x.productName} (${x.sku}, ${x.category}, ${x.sellingPrice ? money(x.sellingPrice) : "no price yet"})`).join('; '), p.newProducts.length > 30 ? ` and ${p.newProducts.length - 30} more` : ''));
    if (adds.length) blocks.push(h('div', { class: 'mb-2' }, h('div', { class: 'small text-muted' }, 'Will be added:'), h('ul', { class: 'small mb-0' }, adds)));
    if (p.invoices.length) blocks.push(h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle' },
      h('thead', null, h('tr', null, h('th', null, 'Supplier'), h('th', null, 'Invoice'), h('th', null, 'Date'), h('th', { class: 'text-end' }, 'Lines'), h('th', { class: 'text-end' }, 'Units'), h('th', { class: 'text-end' }, 'Total'))),
      h('tbody', null, p.invoices.map(v => h('tr', null, h('td', null, v.supplierName, v.supplierNew ? h('span', { class: 'badge rounded-pill text-bg-info ms-1' }, 'New') : null), h('td', null, v.invoiceNumber), h('td', null, fmtDate(v.purchaseDate)),
        h('td', { class: 'text-end' }, num(v.lines)), h('td', { class: 'text-end' }, num(v.units)), h('td', { class: 'text-end tabular' }, money(v.totalAmount))))))));
    const later = [];
    if (p.linesWithoutCost) later.push(h('li', null, `${num(p.linesWithoutCost)} line(s) have no unit cost. Enter it later on the purchase (Enter costs); those items can be received into stock once their cost is in.`));
    if (p.productsWithoutPrice) later.push(h('li', null, `${num(p.productsWithoutPrice)} new product(s) have no selling price. They cannot be sold until the CEO sets a price on Pricing → Needs a price.`));
    if (later.length) blocks.push(alertBox(h('div', null, h('strong', null, 'To finish later'), h('ul', { class: 'mb-0 mt-1 small' }, later)), 'info'));
    if (p.warnings.length) blocks.push(alertBox(h('div', null, h('strong', null, 'Please note'), h('ul', { class: 'mb-0 mt-1 small' }, p.warnings.map(w => h('li', null, `Line ${w.row}: ${w.message}`)))), 'warning'));
    if (!p.errorCount) blocks.push(h('p', { class: 'small text-muted mb-0' }, p.willReceive
      ? (p.linesWithoutCost ? 'Import will record the invoices and put every line that has a cost into stock now.' : 'Import will record the invoices and put all units into stock now.')
      : 'Import will record the invoices as waiting for delivery. Receive each delivery when the goods arrive.'));
    mount(result, blocks);
    importBtn.disabled = !!p.errorCount;
  }

  fileInput.addEventListener('change', async () => {
    rows = null; importBtn.disabled = true;
    const f = fileInput.files[0];
    if (!f) { mount(result, null); return; }
    fileName = f.name;
    mount(result, spinner('Reading the file…'));
    try {
      rows = await readFile(f);
      if (!rows.length) { rows = null; mount(result, alertBox('The file has no lines under the headings.')); return; }
      if (rows.length > 1000) { rows = null; mount(result, alertBox('The file has more than 1,000 lines. Split it into smaller files.')); return; }
    } catch (e) { rows = null; mount(result, alertBox(e.message || 'The file could not be read.')); return; }
    preview();
  });
  if (receiveCheck) receiveCheck.addEventListener('change', () => { receiveOpts.hidden = !receiveCheck.checked; preview(); });
  receiveOpts.addEventListener('change', preview);

  importBtn.addEventListener('click', async () => {
    const res = await submit(importBtn, 'purchases.import', options(), {
      onError: e => {
        const errs = e.data && e.data.errors;
        mount(result, alertBox(errs ? h('div', null, h('strong', null, e.message), h('ul', { class: 'mb-0 mt-1 small' }, errs.map(x => h('li', null, `Line ${x.row}: ${x.message}`)))) : errorText(e)));
        importBtn.disabled = true;
      }
    });
    if (!res) return;
    m.close();
    const nums = res.purchases.map(p => p.purchaseNumber).join(', ');
    const later = [res.linesWithoutCost ? `${res.linesWithoutCost} line(s) still need a cost` : '', res.productsWithoutPrice ? `${res.productsWithoutPrice} product(s) still need a price` : ''].filter(Boolean).join('; ');
    onDone(`Imported ${res.purchases.length} invoice(s) (${nums}). Added ${res.newSuppliers} supplier(s), ${res.newCategories} categor${res.newCategories === 1 ? 'y' : 'ies'} and ${res.newProducts} product(s).${later ? ' ' + later + '.' : ''}`);
  });
}
