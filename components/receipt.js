// Sales receipt (screen preview and 80 mm till print) and the A4 sales invoice with the logo.
import { h, mount } from '../js/ui.js';
import { money, fmtDateTime, METHOD_LABEL } from '../js/utilities.js';

export function receiptNode(r) {
  const row = (a, b, cls = '') => h('div', { class: 'r-row ' + cls }, h('span', null, a), h('span', null, b));
  return h('div', { class: 'receipt' },
    h('h3', null, r.business?.name || 'Barcelona LED'),
    r.business?.address ? h('div', { class: 'center small' }, r.business.address) : null,
    r.business?.phone ? h('div', { class: 'center small' }, 'Tel ' + r.business.phone) : null,
    h('hr'),
    row('Invoice', r.invoiceNumber), row('Date', fmtDateTime(r.date)), row('Served by', r.soldBy || ''),
    r.customerName ? row('Customer', r.customerName) : null, r.customerPhone ? row('Phone', r.customerPhone) : null,
    h('hr'),
    r.lines.map(l => h('div', null,
      h('div', null, l.productName),
      row(`  ${l.quantity} x ${money(l.unitPrice)}`, money(l.quantity * l.unitPrice)),
      l.discount ? row('  Discount', '-' + money(l.discount)) : null,
      l.warranty ? h('div', { class: 'small' }, '  Warranty: ' + l.warranty) : null)),
    h('hr'),
    row('Subtotal', money(r.subtotal)), r.discount ? row('Discount', '-' + money(r.discount)) : null, r.tax ? row('Tax', money(r.tax)) : null,
    row('TOTAL', money(r.total), 'fw-bold fs-6'),
    h('hr'),
    r.payments.map(p => h('div', null, row(METHOD_LABEL[p.method] || p.method, money(p.amount)),
      p.method === 'CASH' && p.tendered ? row('  Cash received', money(p.tendered)) : null,
      p.method === 'CASH' && p.change ? row('  Change', money(p.change)) : null,
      p.reference ? row('  Ref', p.reference) : null,
      row('  Receipt no.', p.receiptNumber))),
    h('hr'),
    h('div', { class: 'center' }, 'Thank you for shopping with us.'),
    h('div', { class: 'center small' }, 'Keep this receipt for returns and warranty.'));
}

/** Item description without the code when the product name ends with its SKU (e.g. imported names). */
function describe(l) {
  const name = String(l.productName || '');
  return l.sku && name.toUpperCase().endsWith(' ' + String(l.sku).toUpperCase()) ? name.slice(0, -(l.sku.length + 1)) : name;
}

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function under1000(n) {
  const hdr = Math.floor(n / 100), rest = n % 100;
  const r = rest < 20 ? ONES[rest] : TENS[Math.floor(rest / 10)] + (rest % 10 ? '-' + ONES[rest % 10] : '');
  return [hdr ? ONES[hdr] + ' hundred' : '', r].filter(Boolean).join(' and ');
}
function intWords(n) {
  if (n === 0) return 'zero';
  const scales = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
  const parts = [];
  for (const [v, name] of scales) if (n >= v) { parts.push(under1000(Math.floor(n / v)) + ' ' + name); n %= v; }
  if (n) parts.push((parts.length && n < 100 ? 'and ' : '') + under1000(n));
  return parts.join(' ');
}
/** 1772550 bututs → "Seventeen thousand seven hundred and twenty-five dalasi and fifty bututs only". */
export function amountInWords(minor) {
  const neg = minor < 0; minor = Math.abs(Math.round(minor || 0));
  const d = Math.floor(minor / 100), b = minor % 100;
  let t = intWords(d) + (d === 1 ? ' dalasi' : ' dalasi') + (b ? ' and ' + intWords(b) + (b === 1 ? ' butut' : ' bututs') : '') + ' only';
  t = (neg ? 'minus ' : '') + t;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A4 sales invoice: logo, business details, customer, item table, totals and payments. */
export function invoiceNode(r) {
  const b = r.business || {};
  const logo = new URL('../assets/logo.svg', import.meta.url).href;
  const anyDiscount = r.lines.some(l => l.discount);
  const tr = (cells) => h('tr', null, cells);
  const totalRow = (label, value, cls = '') => h('tr', { class: cls }, h('th', { scope: 'row' }, label), h('td', null, value));
  return h('div', { class: 'invoice' },
    h('header', { class: 'inv-head' },
      h('div', { class: 'inv-brand' }, h('img', { src: logo, alt: '', class: 'inv-logo' }),
        h('div', null, h('div', { class: 'inv-business' }, b.name || 'Barcelona LED'),
          b.address ? h('div', null, b.address) : null,
          b.phone ? h('div', null, 'Tel ' + b.phone) : null,
          b.email ? h('div', null, b.email) : null,
          b.taxId ? h('div', null, 'TIN ' + b.taxId) : null)),
      h('div', { class: 'inv-title' }, h('div', { class: 'inv-word' }, r.status === 'Voided' ? 'VOIDED INVOICE' : 'INVOICE'),
        h('table', { class: 'inv-meta' }, h('tbody', null,
          tr([h('th', null, 'Invoice no.'), h('td', null, r.invoiceNumber)]),
          tr([h('th', null, 'Date'), h('td', null, fmtDateTime(r.date))]),
          tr([h('th', null, 'Served by'), h('td', null, r.soldBy || '')]))))),
    h('section', { class: 'inv-bill' }, h('div', { class: 'inv-label' }, 'Bill to'),
      h('div', { class: 'inv-customer' }, r.customerName || 'Walk-in customer'), r.customerPhone ? h('div', null, 'Tel ' + r.customerPhone) : null),
    h('table', { class: 'inv-items' },
      h('thead', null, tr([h('th', { class: 'num' }, '#'), h('th', null, 'Item code'), h('th', null, 'Description'), h('th', { class: 'num' }, 'Qty'),
        h('th', { class: 'num' }, 'Unit price'), anyDiscount ? h('th', { class: 'num' }, 'Discount') : null, h('th', { class: 'num' }, 'Amount')])),
      h('tbody', null, r.lines.map((l, i) => tr([
        h('td', { class: 'num' }, String(i + 1)), h('td', { class: 'code' }, l.sku || ''),
        h('td', null, describe(l), l.warranty ? h('div', { class: 'inv-note' }, 'Warranty: ' + l.warranty) : null),
        h('td', { class: 'num' }, String(l.quantity)), h('td', { class: 'num' }, money(l.unitPrice)),
        anyDiscount ? h('td', { class: 'num' }, l.discount ? '-' + money(l.discount) : '') : null,
        h('td', { class: 'num' }, money(l.lineTotal !== undefined ? l.lineTotal : l.quantity * l.unitPrice - (l.discount || 0)))])))),
    h('div', { class: 'inv-bottom' },
      h('div', { class: 'inv-pay' }, h('div', { class: 'inv-label' }, 'Payment'),
        h('table', null, h('tbody', null, r.payments.map(p => tr([h('td', null, (METHOD_LABEL[p.method] || p.method) + (p.reference ? ` (ref ${p.reference})` : '') + (p.receiptNumber ? ` · receipt ${p.receiptNumber}` : '')), h('td', { class: 'num' }, money(p.amount))])),
          r.payments.filter(p => p.method === 'CASH' && p.change).map(p => tr([h('td', null, 'Change given'), h('td', { class: 'num' }, money(p.change))]))))),
      h('table', { class: 'inv-totals' }, h('tbody', null,
        totalRow('Subtotal', money(r.subtotal)),
        r.discount ? totalRow('Discount', '-' + money(r.discount)) : null,
        totalRow('Tax', money(r.tax || 0)),
        totalRow('Total', money(r.total), 'inv-grand')))),
    h('div', { class: 'inv-words' }, h('span', { class: 'inv-label' }, 'Amount in words'), h('div', null, amountInWords(r.total))),
    h('footer', { class: 'inv-foot' }, h('div', null, 'Thank you for your business.'),
      h('div', null, 'Goods sold are covered by the stated warranty. Keep this invoice for returns and warranty claims.')));
}

function printNode(node, cls) {
  const area = document.getElementById('print-area');
  mount(area, node);
  area.hidden = false;
  document.body.classList.add('printing-receipt', cls);
  const done = () => { document.body.classList.remove('printing-receipt', cls); area.hidden = true; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  const imgs = [...area.querySelectorAll('img')].filter(i => !i.complete);
  Promise.all(imgs.map(i => new Promise(res => { i.onload = i.onerror = res; }))).then(() => { window.print(); setTimeout(done, 1500); });
}

export function printInvoice(r) { printNode(invoiceNode(r), 'printing-invoice'); }

export function printReceipt(r) {
  const area = document.getElementById('print-area');
  mount(area, receiptNode(r));
  area.hidden = false;
  document.body.classList.add('printing-receipt');
  const done = () => { document.body.classList.remove('printing-receipt'); area.hidden = true; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1500);
}
