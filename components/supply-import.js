// Import supplier invoices from a CSV or Excel file. The file is read in the browser, checked by the
// server (preview, nothing saved), then imported in one step. New suppliers, categories and
// products in the file are added automatically.
// v1.9: costs may be in euro or US dollars. The currency is found from the file, today's rate to dalasi is fetched
// (and can be overwritten), group lines are split to a unit cost, and the shipment and customs paid for the supply are
// shared across its items by value, so every item gets its landed cost in dalasi automatically.
import { h, icon, mount, field, modal, spinner, alertBox, errorText, submit } from '../js/ui.js';
import { call } from '../js/api.js';
import { money, num, fmtDate, todayKey } from '../js/utilities.js';
import { can } from '../js/permissions.js';

export const TEMPLATE_COLUMNS = ['Supplier', 'Invoice Number', 'Invoice Date', 'SKU', 'Barcode', 'Product Name', 'Category', 'Quantity', 'Pack Size', 'Unit Cost (EUR)', 'Line Total (EUR)', 'Selling Price', 'Brand', 'Model', 'Wattage', 'Voltage', 'Colour Temperature', 'Supplier Phone'];
const TEMPLATE_ROWS = [
  ['Barcelona LED iluminacion, S.L', 'INV/2026/220300', '15/11/2026', 'BSL-PANEL-40W', '', 'Solar panel 40W', 'Solar lights', '20', '', '', '90.00', '', '', '', '40W', '', '', '+34 614 30 77 25'],
  ['Barcelona LED iluminacion, S.L', 'INV/2026/220300', '15/11/2026', 'BS1-A60E27-ECO-BN', '', 'LED Bulb E27 BS1-A60E27-ECO-BN', 'Bulbs', '100', '', '0.85', '', '', '', '', '9W', '220-240V', '3000K', ''],
  ['Barcelona LED iluminacion, S.L', 'INV/2026/220300', '15/11/2026', 'DY-100W-24-CF', '', 'Slim power supply 100W', 'Power supplies', '2', '5', '42.50', '', '', '', '', '100W', '24V', '', ''],
  ['Barcelona LED iluminacion, S.L', 'INV/2026/220300', '15/11/2026', 'LN-3002-N', '', 'Decorative lamp LN-3002-N', 'Decorative lamps', '1', '', '', '', '', '', '', '', '', '', '']
];
const CUR_SIGN = { EUR: '€', USD: '$', GMD: 'D' };
const fmtFx = (n, cur) => n === null || n === undefined || n === '' ? '–' : `${CUR_SIGN[cur] || cur} ${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const parseDec = (t) => {
  let s = String(t || '').trim().replace(/[€$D\s]/gi, '');
  if (!s) return undefined;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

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
  let rows = null, fileName = '', lastFx = null, invoiceKey = '', rateTyped = false;
  const extra = {};   // invoice number (lower case) → { shipment, customs }
  const canReceive = can(ctx.me, 'supplies.receive');
  const fileInput = h('input', { class: 'form-control', type: 'file', accept: '.csv,.xlsx,.xls,text/csv', id: 'impFile' });
  const receiveBox = canReceive ? field({ label: 'The goods have arrived: put everything into stock now', name: 'receiveAll', type: 'checkbox', help: 'Leave unticked to receive the delivery later by scanning or counting each item.' }) : null;
  const receiveCheck = receiveBox && receiveBox.querySelector('input');
  const receiveOpts = h('div', { class: 'row', hidden: true },
    field({ label: 'Put stock in', name: 'locationId', type: 'select', required: true, placeholder: false, col: 'col-sm-6', options: ctx.locations.map(l => ({ value: l.LocationID, label: l.LocationName })) }),
    field({ label: 'Received on', name: 'receivedDate', type: 'date', required: true, col: 'col-sm-6', value: todayKey() }));
  // ---- currency and exchange rate
  const curSel = h('select', { class: 'form-select', id: 'impCur' },
    h('option', { value: 'AUTO' }, 'Find it from the file'), h('option', { value: 'EUR' }, 'Euro (€)'), h('option', { value: 'USD' }, 'US dollar ($)'), h('option', { value: 'GMD' }, 'Dalasi (D)'));
  const rateInp = h('input', { class: 'form-control', id: 'impRate', inputmode: 'decimal', placeholder: 'Fetching…', readonly: true });   // v1.9.1: fetched online; typed only if every source fails
  const rateCur = h('span', { class: 'input-group-text' }, '1 € =');
  const rateNote = h('div', { class: 'form-text' });
  const liveBtn = h('button', { type: 'button', class: 'btn btn-outline-secondary', title: "Fetch today's rate again" }, icon('arrow-repeat'), h('span', { class: 'd-none d-sm-inline ms-1' }, "Today's rate"));
  const fxBox = h('div', { class: 'fx-box mb-3', hidden: true },
    h('div', { class: 'row g-2 align-items-end' },
      h('div', { class: 'col-sm-5' }, h('label', { class: 'form-label', for: 'impCur' }, 'Costs on the list are in'), curSel),
      h('div', { class: 'col-sm-7', 'data-rate': '1' }, h('label', { class: 'form-label', for: 'impRate' }, 'Exchange rate to dalasi (live)'),
        h('div', { class: 'input-group' }, rateCur, rateInp, h('span', { class: 'input-group-text' }, 'D'), liveBtn))),
    rateNote);
  const extraBox = h('div');
  const result = h('div', { 'aria-live': 'polite' });
  const importBtn = h('button', { class: 'btn btn-primary', disabled: true }, icon('cloud-upload', 'me-1'), 'Import');
  const options = () => {
    const o = { rows, currency: curSel.value, extraCosts: {}, shipmentCurrency: extraBox.querySelector('[name=shipCur]')?.value || 'GMD' };
    if (rateTyped && rateInp.value.trim()) o.exchangeRate = rateInp.value.trim();
    Object.keys(extra).forEach(k => { const e = extra[k]; if (e.shipment || e.customs) o.extraCosts[k] = { shipment: e.shipment || '', customs: e.customs || '' }; });
    if (receiveCheck && receiveCheck.checked) {
      o.receiveAll = true;
      o.locationId = receiveOpts.querySelector('[name=locationId]').value;
      o.receivedDate = receiveOpts.querySelector('[name=receivedDate]').value;
    }
    return o;
  };
  const rateSourceText = (fx) => fx.source === 'Entered' ? 'Rate typed by you, because no online rate could be fetched. It is saved on the supply.' : `Live rate from ${fx.source}${fx.asOf ? ' (' + String(fx.asOf).replace(/ \+0000$/, '').slice(0, 25) + ')' : ''}. It is saved on the supply.`;

  const body = h('div', null,
    h('p', null, 'Upload the delivery list (CSV or Excel), one line per item. Costs can be in euro, US dollars or dalasi: B-LED finds the currency, converts every cost to dalasi at the exchange rate, and adds the shipment and customs to each item, so the cost price of every item is recorded automatically.'),
    h('ul', { class: 'small mb-2' },
      h('li', null, h('strong', null, 'Needed on every line: '), 'Supplier, Invoice Number, Product Name or SKU, Quantity.'),
      h('li', null, h('strong', null, 'Cost: '), 'Unit Cost (price of one), or Line Total (price of the whole line). ', h('em', null, '20 solar panels for 90 €'), ' = Quantity 20 and Line Total 90, giving 4.50 € each. A line with ', h('strong', null, 'Pack Size'), ' 10 and Quantity 2 is 20 units.'),
      h('li', null, h('strong', null, 'No cost on the list? '), 'Leave it empty and type it later on the supply (Enter costs).'),
      h('li', null, 'Put the currency in the cost heading, e.g. ', h('code', null, 'Unit Cost (EUR)'), ' or ', h('code', null, 'Line Total (USD)'), ', or € / $ in the amounts.')),
    h('p', { class: 'small' }, h('button', { type: 'button', class: 'btn btn-link p-0 align-baseline', onclick: downloadTemplate }, icon('download', 'me-1'), 'Download the template')),
    h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'impFile' }, 'File'), fileInput),
    fxBox, extraBox, receiveBox, receiveOpts, result);
  const m = modal({ title: 'Import supplies from a file', size: 'modal-xl', body, footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), importBtn] });

  let seq = 0;
  async function preview() {
    importBtn.disabled = true;
    if (!rows) return;
    const my = ++seq;
    mount(result, spinner('Checking the file and converting the costs…'));
    try {
      const p = await call('purchases.importPreview', options());
      if (my !== seq) return;
      showFx(p.fx);
      showExtra(p);
      showPreview(p);
    } catch (e) {
      if (my !== seq) return;
      if (e.code === 'FX_UNAVAILABLE') {
        fxBox.hidden = false; rateTyped = true; rateInp.readOnly = false; rateInp.placeholder = 'e.g. 80.50'; rateInp.classList.add('is-invalid');
        mount(rateNote, h('span', { class: 'text-danger' }, e.message));
        mount(result, null); rateInp.focus(); return;
      }
      mount(result, alertBox(errorText(e)));
    }
  }

  function showFx(fx) {
    lastFx = fx;
    fxBox.hidden = false;
    rateInp.classList.remove('is-invalid');
    const foreign = fx.currency !== 'GMD';
    fxBox.querySelector('[data-rate]').hidden = !foreign;
    if (curSel.value === 'AUTO' && fx.detected) curSel.options[0].textContent = `Find it from the file (found: ${fx.detected})`;
    rateCur.textContent = `1 ${CUR_SIGN[fx.currency] || fx.currency} =`;
    if (foreign && !rateTyped) { rateInp.value = String(fx.rate); rateInp.readOnly = true; }
    mount(rateNote, foreign ? rateSourceText(fx) : (fx.detected ? null : 'No euro or dollar sign was found, so the costs are read as dalasi. Choose the currency if that is wrong.'));
  }

  function showExtra(p) {
    const key = p.invoices.map(v => v.invoiceNumber).join('|') + '|' + (p.fx && p.fx.currency);
    if (key === invoiceKey || !p.invoices.length) return;
    invoiceKey = key;
    const cur = p.fx.currency;
    const shipCur = h('select', { class: 'form-select form-select-sm d-inline-block w-auto ms-1', name: 'shipCur', 'aria-label': 'Shipment currency' },
      cur !== 'GMD' ? h('option', { value: cur }, cur) : null, h('option', { value: 'GMD' }, 'GMD'));
    shipCur.addEventListener('change', debouncedPreview);
    mount(extraBox, h('div', { class: 'card card-body bg-body-tertiary mb-3 py-2' },
      h('div', { class: 'fw-semibold mb-1' }, 'Shipment and customs for this supply'),
      h('div', { class: 'small text-muted mb-2' }, 'Type the totals you paid. They are shared across the items by value (an item worth 10% of the invoice carries 10% of the shipment and customs) and added to each item\'s cost price.'),
      h('table', { class: 'table table-sm align-middle mb-0' },
        h('thead', null, h('tr', null, h('th', null, 'Invoice'), h('th', null, 'Shipment', shipCur), h('th', null, 'Customs duties (D)'))),
        h('tbody', null, p.invoices.map(v => {
          const k = v.invoiceNumber.toLowerCase();
          extra[k] = extra[k] || { shipment: v.freightCost ? (v.freightCost / 100).toFixed(2) : '', customs: v.otherCosts ? (v.otherCosts / 100).toFixed(2) : '' };
          if (v.freightCost && cur !== 'GMD') shipCur.value = 'GMD';   // a shipment amount from the file is already converted
          const inp = (f, label) => { const i = h('input', { class: 'form-control form-control-sm', inputmode: 'decimal', placeholder: '0.00', value: extra[k][f], 'aria-label': label + ' ' + v.invoiceNumber }); i.addEventListener('input', () => { extra[k][f] = i.value.trim(); debouncedPreview(); }); return i; };
          return h('tr', null, h('td', null, v.invoiceNumber, h('div', { class: 'small text-muted' }, v.supplierName)), h('td', { style: { width: '200px' } }, inp('shipment', 'Shipment')), h('td', { style: { width: '200px' } }, inp('customs', 'Customs')));
        })))));
  }

  function showPreview(p) {
    const cur = p.fx.currency, foreign = cur !== 'GMD';
    const blocks = [];
    blocks.push(h('h3', { class: 'h6 mt-2' }, `${fileName}: ${num(p.rowCount)} line(s), ${num(p.invoices.length)} invoice(s)` + (foreign ? ` · costs in ${cur} at 1 ${CUR_SIGN[cur]} = D ${p.fx.rate}` : '')));
    if (p.errorCount) {
      blocks.push(alertBox(h('div', null, h('strong', null, `${num(p.errorCount)} problem(s) to fix. Nothing will be imported until the file is corrected.`),
        h('ul', { class: 'mb-0 mt-1 small' }, p.errors.map(e => h('li', null, `Line ${e.row}: ${e.message}`)))), 'danger'));
    }
    const adds = [];
    if (p.newSuppliers.length) adds.push(h('li', null, h('strong', null, `${p.newSuppliers.length} new supplier(s): `), p.newSuppliers.join(', ')));
    if (p.newCategories.length) adds.push(h('li', null, h('strong', null, `${p.newCategories.length} new categor${p.newCategories.length === 1 ? 'y' : 'ies'}: `), p.newCategories.join(', ')));
    if (p.newProducts.length) adds.push(h('li', null, h('strong', null, `${p.newProducts.length} new product(s)`), ' (marked New below).'));
    if (adds.length) blocks.push(h('div', { class: 'mb-2' }, h('div', { class: 'small text-muted' }, 'Will be added:'), h('ul', { class: 'small mb-0' }, adds)));
    p.invoices.forEach(v => {
      blocks.push(h('div', { class: 'd-flex flex-wrap gap-3 small mt-3 mb-1' },
        h('strong', null, `${v.supplierName} · ${v.invoiceNumber}`), h('span', null, fmtDate(v.purchaseDate)),
        foreign ? h('span', null, 'Goods ', h('strong', null, fmtFx(v.foreignSubtotal, cur)), ' = ', money(v.subtotal)) : h('span', null, 'Goods ', h('strong', null, money(v.subtotal))),
        h('span', null, 'Shipment ', h('strong', null, money(v.freightCost))), h('span', null, 'Customs ', h('strong', null, money(v.otherCosts))),
        h('span', null, 'Total ', h('strong', null, money(v.totalAmount)))));
      blocks.push(h('div', { class: 'table-responsive import-lines' }, h('table', { class: 'table table-sm align-middle mb-1' },
        h('thead', null, h('tr', null, h('th', null, 'Item'), h('th', { class: 'text-end' }, 'Units'),
          foreign ? h('th', { class: 'text-end' }, `Line (${cur})`) : null, foreign ? h('th', { class: 'text-end' }, `Each (${cur})`) : null,
          h('th', { class: 'text-end' }, 'Each (D)'), h('th', { class: 'text-end' }, '+ Shipment & customs'), h('th', { class: 'text-end' }, 'Cost price each'))),
        h('tbody', null, v.items.map(i => h('tr', { class: i.unitCost ? '' : 'table-warning' },
          h('td', null, i.productName, i.isNew ? h('span', { class: 'badge rounded-pill text-bg-info ms-1' }, 'New') : null, h('div', { class: 'small text-muted' }, i.sku + (i.packs ? ` · ${i.packs} per pack` : ''))),
          h('td', { class: 'text-end' }, num(i.units)),
          foreign ? h('td', { class: 'text-end tabular' }, i.unitCost ? fmtFx(i.foreignTotal, cur) : '–') : null,
          foreign ? h('td', { class: 'text-end tabular' }, i.unitCost ? fmtFx(i.foreignUnit, cur) : '–') : null,
          h('td', { class: 'text-end tabular' }, i.unitCost ? money(i.unitCost) : h('span', { class: 'text-warning-emphasis' }, 'No cost: enter later')),
          h('td', { class: 'text-end tabular text-muted' }, i.unitCost ? money(Math.round(i.allocated / i.units)) : '–'),
          h('td', { class: 'text-end tabular fw-semibold' }, i.unitCost ? money(i.landedUnit) : '–'))))))); 
    });
    const later = [];
    if (p.linesWithoutCost) later.push(h('li', null, `${num(p.linesWithoutCost)} item(s) have no cost on the list (yellow). Type it later on the supply with "Enter costs" (in ${cur}); they can be received into stock once their cost is in.`));
    if (p.productsWithoutPrice) later.push(h('li', null, `${num(p.productsWithoutPrice)} new product(s) have no selling price. They cannot be sold until the CEO sets a price on Pricing → Needs a price.`));
    if (later.length) blocks.push(alertBox(h('div', null, h('strong', null, 'To finish later'), h('ul', { class: 'mb-0 mt-1 small' }, later)), 'info'));
    if (p.warnings.length) blocks.push(alertBox(h('div', null, h('strong', null, 'Please note'), h('ul', { class: 'mb-0 mt-1 small' }, p.warnings.map(w => h('li', null, `Line ${w.row}: ${w.message}`)))), 'warning'));
    if (!p.errorCount) blocks.push(h('p', { class: 'small text-muted mb-0' }, p.willReceive
      ? (p.linesWithoutCost ? 'Import will record the supply and put every item that has a cost into stock now.' : 'Import will record the supply and put all units into stock now.')
      : 'Import will record the supply as waiting for delivery. When the goods arrive, open it and press Receive a delivery.'));
    mount(result, blocks);
    importBtn.disabled = !!p.errorCount;
  }
  let t;
  function debouncedPreview() { clearTimeout(t); importBtn.disabled = true; t = setTimeout(preview, 600); }

  fileInput.addEventListener('change', async () => {
    rows = null; importBtn.disabled = true; invoiceKey = ''; Object.keys(extra).forEach(k => delete extra[k]); mount(extraBox, null);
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
  curSel.addEventListener('change', () => { rateTyped = false; rateInp.value = ''; rateInp.readOnly = true; lastFx = null; invoiceKey = ''; preview(); });
  rateInp.addEventListener('input', () => {
    const v = parseDec(rateInp.value);
    rateTyped = true;
    rateInp.classList.toggle('is-invalid', !(v > 0));
    if (v > 0) debouncedPreview(); else importBtn.disabled = true;
  });
  liveBtn.addEventListener('click', () => { rateTyped = false; rateInp.value = ''; rateInp.readOnly = true; lastFx = null; preview(); });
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
    const later = [res.linesWithoutCost ? `${res.linesWithoutCost} item(s) still need a cost` : '', res.productsWithoutPrice ? `${res.productsWithoutPrice} product(s) still need a price` : ''].filter(Boolean).join('; ');
    onDone(`Imported ${res.purchases.length} supply invoice(s) (${nums})${res.currency !== 'GMD' ? ` in ${res.currency} at D ${res.exchangeRate}` : ''}. Added ${res.newSuppliers} supplier(s), ${res.newCategories} categor${res.newCategories === 1 ? 'y' : 'ies'} and ${res.newProducts} product(s).${later ? ' ' + later + '.' : ''}`);
  });
}
