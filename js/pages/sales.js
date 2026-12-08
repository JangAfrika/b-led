import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, combobox, dataTable, dateFilter, selectFilter, field, readForm, submit, toast, modal, spinner, alertBox, errorText, badge, confirmDialog, emptyState } from '../ui.js';
import { call, ApiError } from '../api.js';
import { money, parseMoney, moneyInputValue, num, fmtDateTime, METHOD_LABEL, debounce, uuid, codeKey } from '../utilities.js';
import { can } from '../permissions.js';
import { EMBEDDED } from '../config.js';
import { receiptNode, printReceipt, invoiceNode, printInvoice } from '../../components/receipt.js';
import { startCamera, cameraError, repeatGuard, beep, switchButton } from '../../components/scanner.js';
import { onDataChange } from '../live.js';

boot({ page: 'sales', title: 'Sell', any: ['sales.create', 'sales.view'] }, async (main, me) => {
  const defs = [];
  if (can(me, 'sales.create')) defs.push({ id: 'pos', label: 'New sale', icon: 'cart3', render: () => pos(me) });
  if (can(me, 'sales.view')) defs.push({ id: 'history', label: 'Sales & receipts', icon: 'receipt', render: () => history(me) });
  const due = h('div');
  mount(main, due, tabs(defs));
  // v1.7.2 (owner's rule): sales stop until last month's report is submitted.
  if (can(me, 'sales.create') && can(me, 'cash.operate')) {
    call('monthlyReports.list', {}).then(r => {
      if (!r.dueNow) return;
      const [y, m] = r.lastPeriod.split('-');
      const month = new Date(Date.UTC(+y, +m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      mount(due, h('div', { class: 'alert alert-danger d-flex flex-wrap align-items-center gap-2', role: 'alert' },
        h('div', null, h('strong', null, `Sales are stopped until you submit your monthly report for ${month}.`), ' It takes a minute.'),
        h('a', { class: 'btn btn-sm btn-danger ms-auto', href: 'monthly-reports.html' }, icon('calendar-check', 'me-1'), 'Submit the report')));
    }).catch(() => {});
  }
});

/** Stock count in colour: red when none is left, green when there is stock. */
function stockLeft(qty, word) {
  const n = Number(qty) || 0;
  return h('span', { class: 'stock-left ' + (n > 0 ? 'in' : 'out') }, `${num(n)} ${word}`);
}

/* ============================================================ POS */
function pos(me) {
  const s = me.settings;
  const cart = []; // { product, quantity }
  let quote = null, quoteErr = null;
  let payMethod = s.paymentMethods.includes('CASH') ? 'CASH' : s.paymentMethods[0];
  let split = false;
  let cash = { open: !s.requireCashSession };
  const holder = {}; // keeps one request ID per sale attempt

  const root = h('div', { class: 'pos' });
  const left = h('div', { class: 'stack' });
  const right = h('div', { class: 'sticky-panel' });
  root.append(left, right);

  // ---- product search
  const search = combobox({
    placeholder: 'Scan barcode or type product name / SKU…',
    search: async (q) => q ? (await call('products.list', { q, status: 'Active', pageSize: 12 })).items : [],
    render: (p) => h('div', { class: 'd-flex justify-content-between gap-2' }, h('span', null, h('span', { class: 'fw-semibold' }, p.ProductName), h('div', { class: 'small text-muted' }, `${p.SKU}${p.Barcode ? ' · ' + p.Barcode : ''} · `, stockLeft(p.OnHand, 'in stock'))), h('span', { class: 'fw-semibold tabular' }, p.SellingPrice > 0 ? money(p.SellingPrice) : 'No price yet')),
    onPick: (p, input) => { add(p); input.value = ''; input.focus(); }
  });
  search.classList.add('pos-search', 'mb-0');
  // A scanner types the barcode and presses Enter: add the exact match straight away.
  search.input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const code = search.input.value.trim();
    if (code.length < 3) return;   // exact barcode / QR / item code first; otherwise the search list opens to pick from
    e.preventDefault(); e.stopImmediatePropagation();
    const r = await call('products.list', { code, status: 'Active', pageSize: 1 });
    if (r.items.length) { add(r.items[0]); search.input.value = ''; }
    else search.input.dispatchEvent(new Event('focus'));
  }, true);
  const quick = h('div', { class: 'quick-grid' }, spinner());

  // ---- camera scanning (phone or tablet): each barcode or QR code read adds one unit to the cart
  const camBtn = h('button', { type: 'button', class: 'btn btn-primary pos-cam-btn' }, icon('camera', 'me-2'), 'Scan with camera');
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const lightBtn = h('button', { type: 'button', class: 'btn btn-sm btn-light', hidden: true }, icon('lightbulb', 'me-1'), 'Light');
  const stopBtn = h('button', { type: 'button', class: 'btn btn-sm btn-light' }, icon('x-lg', 'me-1'), 'Stop');
  const camStatus = h('div', { class: 'pos-cam-status', role: 'status', 'aria-live': 'polite' });
  const camBox = h('div', { class: 'pos-cam', hidden: true },
    h('div', { class: 'scan-camera' }, video, h('div', { class: 'scan-frame', 'aria-hidden': 'true' }), h('div', { class: 'pos-cam-tools' }, lightBtn, stopBtn)),
    camStatus,
    h('button', { type: 'button', class: 'btn btn-success w-100 mt-2 pos-cam-done', onclick: () => { camOff(); right.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }, icon('check2-circle', 'me-2'), 'Done scanning: go to payment'));
  let cam = null, codes = null;
  const fresh = repeatGuard();
  const sayCam = (text, kind) => { camStatus.className = 'pos-cam-status ' + (kind || ''); camStatus.textContent = text; };
  /** Product lookup by barcode or item code: one list download when the camera starts, so each scan is instant. */
  async function loadCodes() {
    const m = new Map();
    for (let page = 1; page <= 20; page++) {
      const r = await call('products.list', { status: 'Active', pageSize: 500, page });
      r.items.forEach(p => { if (p.SKU) m.set(codeKey(p.SKU), p); if (p.Barcode) m.set(codeKey(p.Barcode), p); });
      if (page * r.pageSize >= r.total) break;
    }
    codes = m;
  }
  async function onScan(raw) {
    const code = String(raw || '').trim();
    if (!code || !fresh(code)) return;
    let p = codes && codes.get(codeKey(code));
    if (!p || !(p.OnHand > 0)) { try { p = (await call('products.list', { code, status: 'Active', pageSize: 1 })).items[0]; } catch { p = null; } }
    if (!p) { beep(false); sayCam(`Code ${code} is not linked to any product. Search by name instead.`, 'bad'); return; }
    if (!(p.SellingPrice > 0)) { beep(false); sayCam(`${p.ProductName} has no selling price yet. It cannot be sold.`, 'bad'); return; }
    const before = cart.reduce((n, c) => n + c.quantity, 0);
    add(p);
    if (cart.reduce((n, c) => n + c.quantity, 0) === before) { beep(false); sayCam(`${p.ProductName} is out of stock.`, 'bad'); return; }
    const line = cart.find(c => c.product.ProductID === p.ProductID);
    beep(true);
    const items = cart.reduce((n, c) => n + c.quantity, 0);
    sayCam(`Added ${p.ProductName} (${line.quantity} in sale). ${items} ${items === 1 ? 'item' : 'items'} so far.`, 'ok');
  }
  async function camOn() {
    camBox.hidden = false; camBtn.hidden = true; sayCam('Starting the camera…');
    try {
      const [c] = await Promise.all([startCamera(video, onScan), codes ? null : loadCodes().catch(() => { codes = new Map(); })]);
      cam = c;
      lightBtn.hidden = !cam.torch;
      if (cam.switchCamera && !camBox.querySelector('.scan-switch')) (camBox.querySelector('.pos-cam-tools') || camBox).appendChild(switchButton(cam, null));
      sayCam('Hold each item\'s barcode or QR code inside the box. Each item adds 1; show the next item to continue.');
      camBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (e) { camOff(); sayCam(cameraError(e), 'bad'); camBox.hidden = false; video.parentElement.hidden = true; camBox.querySelector('.pos-cam-done').hidden = true; }
  }
  function camOff() {
    if (cam) { try { cam.stop(); } catch { /* already stopped */ } cam = null; }
    camBox.querySelectorAll('.scan-switch').forEach(b => b.remove());
    video.parentElement.hidden = false; camBox.hidden = true; camBox.querySelector('.pos-cam-done').hidden = false; camBtn.hidden = false; lightBtn.hidden = true;
  }
  camBtn.addEventListener('click', camOn);
  stopBtn.addEventListener('click', camOff);
  lightBtn.addEventListener('click', async () => { try { const lit = await cam.torch(); lightBtn.classList.toggle('btn-warning', lit); } catch { lightBtn.hidden = true; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && cam) camOff(); });
  window.addEventListener('pagehide', camOff);
  const camWatch = setInterval(() => { if (!root.isConnected && root.dataset.shown) { camOff(); clearInterval(camWatch); } else if (root.isConnected) root.dataset.shown = '1'; }, 1000);

  left.append(card(null, h('div', { class: 'stack' }, search, camBtn, camBox, h('div', { class: 'kbd-hint' }, 'Scan with the phone camera, a handheld scanner, or type a name. Each scan adds 1 to the sale.'))), card('Products', quick));
  // Product tiles with stock left. Reloaded after each sale and whenever stock changes elsewhere, so the counts are
  // always what is really on hand.
  const loadQuick = () => call('products.list', { status: 'Active', pageSize: 60 }).then(r => {
    mount(quick, r.items.length ? r.items.map(p => h('button', { class: 'quick-item' + (p.OnHand <= 0 ? ' out' : ''), type: 'button', onclick: () => add(p), disabled: p.OnHand <= 0 || null, title: p.OnHand <= 0 ? 'Out of stock' : 'Add to sale' },
      h('div', { class: 'small fw-semibold text-truncate' }, p.ProductName), h('div', { class: 'small text-muted' }, `${p.SKU} · `, stockLeft(p.OnHand, 'left')), h('div', { class: 'price mt-1' }, p.SellingPrice > 0 ? money(p.SellingPrice) : 'No price yet')))
      : emptyState('No products yet', 'Register products first.', h('a', { class: 'btn btn-primary btn-sm mt-2', href: 'products.html#new' }, 'Add product')));
  }).catch(e => mount(quick, alertBox(errorText(e))));
  loadQuick();
  let quickTimer = null;
  const refreshStock = () => {
    clearTimeout(quickTimer);
    quickTimer = setTimeout(() => { loadQuick(); if (cam) loadCodes().catch(() => {}); else codes = null; }, 400);
  };
  onDataChange(refreshStock);
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); search.input.focus(); } });

  // ---- cart panel
  const linesBox = h('div');
  const totalsBox = h('div');
  const discountIn = h('input', { class: 'form-control', id: 'discount', inputmode: 'decimal', placeholder: '0.00', 'aria-describedby': 'discHelp' });
  const custName = h('input', { class: 'form-control', id: 'custName', maxlength: 80, autocomplete: 'off' });
  const custPhone = h('input', { class: 'form-control', id: 'custPhone', maxlength: 30, inputmode: 'tel', autocomplete: 'off' });
  const tendered = h('input', { class: 'form-control form-control-lg', id: 'tendered', inputmode: 'decimal', placeholder: '0.00' });
  const reference = h('input', { class: 'form-control', id: 'ref', maxlength: 60, autocomplete: 'off', placeholder: 'Transaction ID' });
  const split2Method = h('select', { class: 'form-select', id: 'm2' }, s.paymentMethods.filter(m => m !== 'CASH').map(m => h('option', { value: m }, METHOD_LABEL[m])));
  const split2Amount = h('input', { class: 'form-control', id: 'a2', inputmode: 'decimal', placeholder: '0.00' });
  const split2Ref = h('input', { class: 'form-control', id: 'r2', maxlength: 60, placeholder: 'Transaction ID' });
  const methodBtns = h('div', { class: 'btn-group w-100', role: 'group', 'aria-label': 'Payment method' });
  const payBox = h('div');
  const cashBox = h('div');
  const errBox = h('div', { 'aria-live': 'polite' });
  const payBtn = h('button', { class: 'btn btn-primary btn-lg w-100', type: 'button', onclick: review }, icon('check2-circle', 'me-2'), 'Review and take payment');
  const clearBtn = h('button', { class: 'btn btn-link text-danger btn-sm', type: 'button', onclick: async () => { if (!cart.length || await confirmDialog({ title: 'Clear this sale?', body: 'All items will be removed from the cart.', confirmText: 'Clear sale', danger: true })) reset(); } }, 'Clear sale');

  const refreshQuote = debounce(async () => {
    quoteErr = null;
    if (!cart.length) { quote = null; renderTotals(); return; }
    const disc = parseMoney(discountIn.value) || 0;
    try { quote = await call('sales.quote', { items: cart.map(c => ({ productId: c.product.ProductID, quantity: c.quantity })), discount: disc }); }
    catch (e) { quote = null; quoteErr = errorText(e); }
    renderLines(); renderTotals();
  }, 250);
  discountIn.addEventListener('input', refreshQuote);
  tendered.addEventListener('input', renderChange);
  split2Amount.addEventListener('input', renderChange);

  function add(p) {
    if (p.OnHand <= 0) { toast(`${p.ProductName} is out of stock.`, 'warning'); return; }
    const line = cart.find(c => c.product.ProductID === p.ProductID);
    if (line) line.quantity += 1; else cart.push({ product: p, quantity: 1 });
    holder._requestId = null; // the cart changed: this is a new sale attempt
    renderLines(); refreshQuote();
  }
  function setQty(line, q) {
    q = Math.max(0, Math.floor(Number(q) || 0));
    if (q === 0) cart.splice(cart.indexOf(line), 1); else line.quantity = q;
    holder._requestId = null;
    renderLines(); refreshQuote();
  }
  function renderLines() {
    if (!cart.length) { mount(linesBox, h('div', { class: 'text-center text-muted py-4' }, icon('cart', 'fs-2 d-block mb-1'), 'Scan or pick a product to start.')); return; }
    mount(linesBox, cart.map(line => {
      const q = quote && quote.lines.find(l => l.productId === line.product.ProductID);
      const over = q && q.quantity > q.available;
      const qty = h('input', { class: 'form-control form-control-sm', type: 'number', min: 0, value: line.quantity, 'aria-label': 'Quantity for ' + line.product.ProductName, onchange: (e) => setQty(line, e.target.value) });
      return h('div', { class: 'cart-line' },
        h('div', { class: 'min-w-0' }, h('div', { class: 'fw-semibold text-truncate' }, line.product.ProductName), h('div', { class: 'small ' + (over ? 'text-danger fw-semibold' : 'text-muted') }, over ? `Only ${q.available} in stock` : `${money(line.product.SellingPrice)} each`)),
        h('div', { class: 'qty-group' }, h('button', { class: 'btn btn-outline-secondary btn-sm', type: 'button', 'aria-label': 'One less', onclick: () => setQty(line, line.quantity - 1) }, icon('dash')), qty, h('button', { class: 'btn btn-outline-secondary btn-sm', type: 'button', 'aria-label': 'One more', onclick: () => setQty(line, line.quantity + 1) }, icon('plus'))),
        h('div', { class: 'line-total fw-semibold tabular' }, money(q ? q.lineTotal : line.quantity * line.product.SellingPrice)));
    }));
  }
  function renderTotals() {
    if (!quote) { mount(totalsBox, quoteErr ? alertBox(quoteErr, 'warning') : null); renderChange(); return; }
    mount(totalsBox, h('div', { class: 'small' },
      h('div', { class: 'd-flex justify-content-between' }, h('span', null, 'Subtotal'), h('span', { class: 'tabular' }, money(quote.subtotal))),
      quote.discount ? h('div', { class: 'd-flex justify-content-between' }, h('span', null, 'Discount'), h('span', { class: 'tabular' }, '-' + money(quote.discount))) : null,
      quote.tax ? h('div', { class: 'd-flex justify-content-between' }, h('span', null, `Tax (${quote.taxRate}%)`), h('span', { class: 'tabular' }, money(quote.tax))) : null),
      h('div', { class: 'd-flex justify-content-between align-items-end mt-1' }, h('span', { class: 'fw-semibold' }, 'Total'), h('span', { class: 'cart-total' }, money(quote.total))));
    renderChange();
  }
  function renderMethods() {
    mount(methodBtns, s.paymentMethods.map(m => h('button', { type: 'button', class: 'btn ' + (payMethod === m ? 'btn-primary' : 'btn-outline-primary'), 'aria-pressed': payMethod === m, onclick: () => { payMethod = m; split = false; renderMethods(); renderPay(); } }, icon({ CASH: 'cash', BANK: 'bank', MOBILE_MONEY: 'phone' }[m], 'me-1'), METHOD_LABEL[m])));
  }
  function renderPay() {
    const parts = [];
    if (payMethod === 'CASH') {
      parts.push(h('div', { class: 'mb-2' }, h('label', { class: 'form-label', for: 'tendered' }, split ? 'Cash part received' : 'Cash received from customer', h('span', { class: 'text-danger ms-1', 'aria-hidden': 'true' }, '*')), h('div', { class: 'input-group input-group-lg' }, h('span', { class: 'input-group-text' }, 'D'), tendered)));
      if (s.paymentMethods.length > 1) parts.push(h('button', { type: 'button', class: 'btn btn-link btn-sm px-0', onclick: () => { split = !split; renderPay(); } }, split ? 'Remove second payment' : 'Customer pays part by bank / mobile money'));
      if (split) parts.push(h('div', { class: 'row g-2 mb-2' }, h('div', { class: 'col-5' }, h('label', { class: 'form-label small', for: 'm2' }, 'Method'), split2Method), h('div', { class: 'col-7' }, h('label', { class: 'form-label small', for: 'a2' }, 'Amount'), split2Amount), h('div', { class: 'col-12' }, h('label', { class: 'form-label small', for: 'r2' }, 'Reference'), split2Ref)));
    } else {
      parts.push(h('div', { class: 'mb-2' }, h('label', { class: 'form-label', for: 'ref' }, METHOD_LABEL[payMethod] + ' reference', h('span', { class: 'text-danger ms-1' }, '*')), reference));
    }
    parts.push(cashBox);
    mount(payBox, parts);
    renderChange();
  }
  function payments() {
    if (!quote) return null;
    if (payMethod !== 'CASH') return [{ method: payMethod, amount: quote.total, reference: reference.value.trim() }];
    if (split) {
      const other = parseMoney(split2Amount.value) || 0;
      const cashPart = quote.total - other;
      const t = parseMoney(tendered.value);
      return [{ method: 'CASH', amount: cashPart, tendered: t }, { method: split2Method.value, amount: other, reference: split2Ref.value.trim() }].filter(p => p.amount > 0);
    }
    const t = parseMoney(tendered.value);
    return [{ method: 'CASH', amount: quote.total, tendered: t }];
  }
  function renderChange() {
    const parts = [];
    const pays = payments();
    const cashPay = pays && pays.find(p => p.method === 'CASH');
    if (cashPay) {
      const change = cashPay.tendered - cashPay.amount;
      parts.push(h('div', { class: 'd-flex justify-content-between align-items-center p-2 rounded ' + (change < 0 ? 'bg-danger-subtle' : 'bg-success-subtle') }, h('span', { class: 'fw-semibold' }, change < 0 ? 'Still to pay' : 'Change to give'), h('span', { class: 'fs-4 fw-semibold tabular' }, money(Math.abs(change)))));
      if (!cash.open && s.requireCashSession) parts.push(alertBox(h('span', null, 'Your cash drawer is closed. ', h('button', { class: 'btn btn-sm btn-warning ms-1', type: 'button', onclick: openDrawer }, 'Open cash drawer')), 'warning'));
    }
    mount(cashBox, parts);
  }
  async function openDrawer() {
    const f = h('form', null, field({ label: 'Cash in drawer now', name: 'openingBalance', money: true, required: true, help: 'Count the notes and coins before you start.' }));
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Open drawer');
    const m = modal({ title: 'Open cash drawer', body: f, footer: [btn] });
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      const { values, ok } = readForm(f, { openingBalance: { money: true } });
      if (!ok) return;
      if (await submit(btn, 'cash.open', values, { success: 'Cash drawer opened.' })) { cash = { open: true }; m.close(); renderChange(); }
    });
  }
  call('cash.current', {}).then(c => { cash = c; renderChange(); }).catch(() => {});

  async function review() {
    mount(errBox, null);
    if (!cart.length) { mount(errBox, alertBox('Add at least one product.', 'warning')); return; }
    if (!quote) { mount(errBox, alertBox(quoteErr || 'Prices are still loading. Try again in a moment.', 'warning')); return; }
    const over = quote.lines.find(l => l.quantity > l.available);
    if (over) { mount(errBox, alertBox(`Only ${over.available} ${over.productName} in stock. Lower the quantity.`, 'warning')); return; }
    const pays = payments();
    const cashPay = pays.find(p => p.method === 'CASH');
    const name = custName.value.trim(), phone = custPhone.value.trim();
    if (!name || !phone) { mount(errBox, alertBox('Enter the customer\'s name and phone number.', 'warning')); (name ? custPhone : custName).focus(); return; }
    if (!/^[+0-9 ()-]{5,30}$/.test(phone)) { mount(errBox, alertBox('Enter a valid phone number for the customer.', 'warning')); custPhone.focus(); return; }
    if (cashPay && (cashPay.tendered === null || cashPay.tendered === undefined)) { mount(errBox, alertBox('Enter the cash received from the customer.', 'warning')); tendered.focus(); return; }
    if (cashPay && cashPay.tendered < cashPay.amount) { mount(errBox, alertBox('The cash received is less than the amount due.', 'warning')); return; }
    const missingRef = pays.find(p => p.method !== 'CASH' && !p.reference);
    if (missingRef) { mount(errBox, alertBox(`Enter the ${METHOD_LABEL[missingRef.method].toLowerCase()} reference.`, 'warning')); return; }
    const body = h('div', null,
      h('table', { class: 'table table-sm review-table' }, h('tbody', null,
        quote.lines.map(l => h('tr', null, h('td', null, `${l.quantity} × ${l.productName}`), h('td', { class: 'tabular' }, money(l.lineTotal)))),
        quote.discount ? h('tr', null, h('td', null, 'Discount'), h('td', { class: 'tabular' }, '-' + money(quote.discount))) : null,
        quote.tax ? h('tr', null, h('td', null, 'Tax'), h('td', { class: 'tabular' }, money(quote.tax))) : null,
        h('tr', { class: 'fw-bold' }, h('td', null, 'Total'), h('td', { class: 'tabular' }, money(quote.total))),
        pays.map(p => h('tr', null, h('td', null, `Paid by ${METHOD_LABEL[p.method].toLowerCase()}${p.reference ? ' (' + p.reference + ')' : ''}`), h('td', { class: 'tabular' }, money(p.amount)))),
        cashPay && cashPay.tendered > cashPay.amount ? h('tr', { class: 'table-success' }, h('td', null, 'Change to give'), h('td', { class: 'tabular fw-bold' }, money(cashPay.tendered - cashPay.amount))) : null)),
      h('p', { class: 'small text-muted mb-0' }, `Customer: ${name}, ${phone}`));
    const go = h('button', { class: 'btn btn-primary btn-lg' }, icon('check2-circle', 'me-2'), 'Complete sale');
    const m = modal({ title: 'Check the sale before posting', body, footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Back to cart'), go] });
    go.addEventListener('click', async () => {
      const data = { items: cart.map(c => ({ productId: c.product.ProductID, quantity: c.quantity })), discount: quote.discount, payments: pays, customerName: custName.value.trim(), customerPhone: custPhone.value.trim() };
      const res = await submit(go, 'sales.create', data, { holder, onError: (e) => {
        m.close();
        if (e instanceof ApiError && e.code === 'CASH_SESSION_REQUIRED') { cash = { open: false }; renderChange(); }
        mount(errBox, alertBox(errorText(e), e.code === 'UNCONFIRMED' ? 'warning' : 'danger'));
        refreshQuote();
      } });
      if (res) { m.close(); done(res.receipt); }
    });
  }
  function done(receipt) {
    const body = h('div', null, h('div', { class: 'alert alert-success d-flex gap-2 align-items-center' }, icon('check-circle-fill'), h('span', null, `Sale ${receipt.invoiceNumber} saved.`)), receiptNode(receipt));
    const printBtns = EMBEDDED ? null : [h('button', { class: 'btn btn-outline-secondary', onclick: () => printReceipt(receipt) }, icon('receipt', 'me-1'), 'Till receipt'),
      h('button', { class: 'btn btn-outline-primary', onclick: () => printInvoice(receipt) }, icon('printer', 'me-1'), 'Print invoice')];
    modal({ title: 'Sale complete', body, footer: [printBtns, h('button', { class: 'btn btn-primary', 'data-bs-dismiss': 'modal' }, icon('plus', 'me-1'), 'Next sale')], onClose: () => search.input.focus() });
    reset();
    refreshStock();
    call('cash.current', {}).then(c => { cash = c; }).catch(() => {});
  }
  function reset() {
    cart.length = 0; quote = null; holder._requestId = null;
    discountIn.value = ''; tendered.value = ''; reference.value = ''; custName.value = ''; custPhone.value = ''; split2Amount.value = ''; split2Ref.value = ''; split = false;
    mount(errBox, null);
    renderLines(); renderTotals(); renderPay();
  }

  const req = h('span', { class: 'text-danger ms-1', 'aria-hidden': 'true' }, '*');
  custName.required = true; custPhone.required = true; tendered.required = true;
  const details = h('div', { class: 'mb-2' }, h('div', { class: 'form-label mb-1' }, 'Customer'),
    h('div', { class: 'row g-2' }, h('div', { class: 'col-6' }, h('label', { class: 'form-label small', for: 'custName' }, 'Name', req.cloneNode(true)), custName), h('div', { class: 'col-6' }, h('label', { class: 'form-label small', for: 'custPhone' }, 'Phone', req.cloneNode(true)), custPhone)));
  right.append(card('Current sale', h('div', { class: 'stack' },
    linesBox,
    h('div', null, h('label', { class: 'form-label small', for: 'discount' }, 'Discount (D)'), h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, 'D'), discountIn), h('div', { class: 'form-text', id: 'discHelp' }, `Up to ${s.maxDiscountPercent}% of the subtotal.`)),
    details, totalsBox,
    h('div', null, h('div', { class: 'form-label' }, 'Payment'), methodBtns),
    payBox, errBox, payBtn), { actions: clearBtn }));
  renderLines(); renderMethods(); renderPay(); renderTotals();
  setTimeout(() => search.input.focus(), 50);
  return root;
}

/* ============================================================ history */
function history(me) {
  const table = dataTable({
    searchPlaceholder: 'Invoice number, customer name or phone',
    filters: [dateFilter('from', 'From'), dateFilter('to', 'To'), selectFilter('mine', 'Sold by', [{ value: '', label: 'Everyone' }, { value: '1', label: 'Me' }])],
    load: (p) => call('sales.list', Object.assign({}, p, { mine: p.mine === '1' })),
    columns: [
      { key: 'InvoiceNumber', label: 'Invoice' }, { key: 'SaleDate', label: 'Date', type: 'datetime' },
      { key: 'CustomerNameOptional', label: 'Customer', hideSm: true }, { key: 'SoldByName', label: 'Sold by', hideSm: true },
      { key: 'TotalAmount', label: 'Total', type: 'money', align: 'end' }, { key: 'Status', label: 'Status', type: 'badge' }
    ],
    onRow: (r) => openSale(r.SaleID, me),
    empty: { title: 'No sales found', hint: 'Try another date range or search.' },
    footer: (res) => res.totals ? h('div', { class: 'text-end fw-semibold mt-2' }, `Total of ${num(res.totals.count)} sale(s): ${money(res.totals.amount)}`) : null
  });
  return card(null, table);
}

async function openSale(id, me) {
  const box = h('div', null, spinner());
  const footer = h('div', { class: 'd-flex gap-2' });
  modal({ title: 'Invoice', body: box, footer, size: 'modal-xl' });
  try {
    const r = await call('sales.get', { saleId: id });
    mount(box, h('div', { class: 'invoice-preview' }, invoiceNode(r)), r.costOfGoodsSold !== undefined ? h('p', { class: 'small text-muted mt-2 mb-0 text-center' }, `Cost of goods: ${money(r.costOfGoodsSold)} · Gross profit: ${money(r.subtotal - r.discount - r.costOfGoodsSold)}`) : null);
    mount(footer, can(me, 'returns.request') ? h('a', { class: 'btn btn-outline-secondary', href: 'returns.html?invoice=' + encodeURIComponent(r.invoiceNumber) }, icon('arrow-counterclockwise', 'me-1'), 'Start a return') : null,
      EMBEDDED ? null : h('button', { class: 'btn btn-outline-secondary', onclick: () => printReceipt(r) }, icon('receipt', 'me-1'), 'Till receipt'),
      EMBEDDED ? null : h('button', { class: 'btn btn-primary', onclick: () => printInvoice(r) }, icon('printer', 'me-1'), 'Print invoice'));
  } catch (e) { mount(box, alertBox(errorText(e))); }
}
