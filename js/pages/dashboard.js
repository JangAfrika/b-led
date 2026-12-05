import { boot } from '../layout.js';
import { h, icon, mount, card, stat, spinner, alertBox, errorText, emptyState, badge, loadChart, chartColors, modal, field, readForm, submit, confirmDialog } from '../ui.js';
import { call } from '../api.js';
import { onDataChange } from '../live.js';
import { money, parseMoney, num, pct, fmtDate, fmtDateTime, todayKey, monthStartKey, daysAgoKey } from '../utilities.js';
import { can } from '../permissions.js';
import { receiptNode } from '../../components/receipt.js';

const LIVE_DASHBOARD_MS = 3000;

boot({ page: 'dashboard', title: 'Dashboard', any: ['sales.view', 'finance.view'] }, async (main, me) => {
  const periodSel = h('select', { class: 'form-select form-select-sm w-auto', 'aria-label': 'Period' },
    h('option', { value: 'month' }, 'This month'), h('option', { value: 'today' }, 'Today'), h('option', { value: '30' }, 'Last 30 days'), h('option', { value: '90' }, 'Last 90 days'));
  const body = h('div');
  mount(main, body);
  const range = () => { const v = periodSel.value; const to = todayKey(); return v === 'month' ? { from: monthStartKey(), to } : v === 'today' ? { from: to, to } : { from: daysAgoKey(Number(v) - 1), to }; };
  // One request at a time: the newest answer wins, and changes made elsewhere refresh the figures at most once a
  // minute, so a busy shop does not keep the server recalculating the whole dashboard.
  let seq = 0, running = false, pending = false, lastAt = 0, timer = null;
  periodSel.addEventListener('change', () => load());
  async function load(quiet) {
    const mine = ++seq;
    if (quiet !== true) mount(body, spinner());
    running = true;
    let d;
    try { d = await call('analytics.dashboard', range()); } catch (e) { if (mine === seq && quiet !== true) mount(body, alertBox(errorText(e))); return; }
    finally { running = false; lastAt = Date.now(); if (pending) { pending = false; refreshLater(); } }
    if (mine !== seq) return;
    const parts = [];
    if (d.ceo) parts.push(ceoView(d.ceo, periodSel, me));
    if (d.staff) parts.push(staffView(d.staff, me, !!d.ceo, () => load(true)));
    mount(body, h('div', { class: 'stack' }, parts));
    if (d.ceo) { drawMonths(d.ceo.months); drawTrend(d.ceo.periodTrend || []); drawDonut(d.ceo.stockCounts); }
  }
  function refreshLater() {
    if (running) { pending = true; return; }
    if (timer) return;
    timer = setTimeout(() => { timer = null; if (document.querySelector('.modal.show')) { setTimeout(refreshLater, 5000); return; } load(true); }, Math.max(0, lastAt + LIVE_DASHBOARD_MS - Date.now()));
  }
  load();
  onDataChange(refreshLater);
});

/** Percentage change, or null when there is nothing to compare with. */
function change(now, before) { return before ? Math.round((now - before) / Math.abs(before) * 1000) / 10 : null; }
function factRow(label, value, note, tone) {
  return h('div', { class: 'fact-row' }, h('div', null, h('div', null, label), note ? h('div', { class: 'small text-muted' }, note) : null), h('div', { class: 'fact-value ' + (tone ? 'text-' + tone : '') }, value));
}

/** Short plain-language sentences at the top of the CEO dashboard. */
function headlines(c) {
  const pl = c.profitLoss, prev = c.previous, o = c.outlook, sh = c.stockHealth;
  const out = [];
  const salesCh = change(pl.netSales, prev.netSales);
  out.push(pl.salesCount
    ? ['cash-stack', `You sold ${money(pl.netSales)} in this period (${num(pl.salesCount)} sales)${salesCh === null ? '' : `, ${salesCh >= 0 ? 'up' : 'down'} ${Math.abs(salesCh)}% on the period before`}.`, salesCh === null || salesCh >= 0 ? 'good' : 'bad']
    : ['cash-stack', 'No sales in this period yet.', 'neutral']);
  out.push(pl.operatingProfit >= 0
    ? ['graph-up-arrow', `After cost of goods and expenses you made a profit of ${money(pl.operatingProfit)}. Every D 100 sold left D ${(pl.grossMarginPercent || 0).toFixed(0)} before expenses.`, 'good']
    : ['graph-down-arrow', `After cost of goods and expenses you made a loss of ${money(-pl.operatingProfit)}. Check expenses and prices.`, 'bad']);
  if (o.basisDays) out.push(['calendar-check', `At the current pace this month should end near ${money(o.monthProjectedSales)} in sales, and the next 30 days should bring about ${money(o.next30Sales)}${o.reliable ? '' : ' (based on only ' + o.basisDays + ' day(s) of sales, so treat it as a rough guide)'}.`, 'neutral']);
  out.push(o.productsToOrder
    ? ['truck', `${num(o.productsToOrder)} product(s) should be ordered soon${o.productsAtRisk ? `; ${num(o.productsAtRisk)} may run out before a new delivery could arrive` : ''}.`, o.productsAtRisk ? 'bad' : 'warn']
    : ['truck', 'No products need ordering right now.', 'good']);
  if (sh.unpricedProducts) out.push(['tag', `${num(sh.unpricedProducts)} product(s) have no selling price and cannot be sold yet.`, 'warn']);
  return out;
}

function greeting() { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'; }

/** v1.8: a coloured headline tile with a round icon, the figure and its change on the last period. */
function tile(label, value, ic, tone, foot, href) {
  const inner = h('div', { class: 'd-flex gap-3 align-items-center' },
    h('div', { class: 'tile-icon' }, icon(ic)),
    h('div', { class: 'min-w-0' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value), foot ? h('div', { class: 'tile-foot' }, foot) : null));
  return href ? h('a', { class: `ceo-tile tile-${tone} text-decoration-none`, href }, inner) : h('div', { class: `ceo-tile tile-${tone}` }, inner);
}
function changeFoot(ch, goodWhenUp = true, unit = '%') {
  if (ch === null) return h('span', { class: 'text-muted' }, 'No earlier figures to compare');
  const up = ch >= 0, good = up === goodWhenUp;
  return h('span', null, h('span', { class: ch === 0 ? 'text-muted fw-semibold' : good ? 'up fw-semibold' : 'down fw-semibold' }, icon(ch === 0 ? 'dash' : up ? 'arrow-up' : 'arrow-down'), ` ${up && ch ? '+' : ch < 0 ? '−' : ''}${Math.abs(ch)}${unit}`), ' vs last period');
}

function ceoView(c, periodSel, me) {
  const pl = c.profitLoss, prev = c.previous, o = c.outlook, sh = c.stockHealth, sc = c.stockCounts || { total: 0, ok: 0, low: c.lowStock, out: c.outOfStock };
  const pend = c.pendingApprovals;
  const pendTotal = Object.values(pend).reduce((a, b) => a + b, 0);
  const marginPts = prev.netSales ? Math.round((pl.grossMarginPercent - prev.grossMarginPercent) * 10) / 10 : null;
  const attention = [
    pendTotal ? ['check2-square', `${num(pendTotal)} request(s) waiting for your approval`, 'approvals.html'] : null,
    c.outOfStock ? ['x-octagon', `${num(c.outOfStock)} product(s) out of stock`, 'inventory.html'] : null,
    c.marginAlerts.length ? ['exclamation-triangle', `${num(c.marginAlerts.length)} product(s) with a low or negative margin`, 'pricing.html'] : null,
    sh.unpricedProducts ? ['tag', `${num(sh.unpricedProducts)} product(s) need a selling price`, 'pricing.html'] : null,
    c.cashVariance ? ['cash-coin', `Cash drawers differ by ${money(c.cashVariance, { signed: true })}`, 'finance.html#cash'] : null,
    c.supplierBalances ? ['building', `${money(c.supplierBalances)} owed to suppliers`, 'supplies.html#all'] : null
  ].filter(Boolean);
  const share = (n) => sc.total ? ` (${(n / sc.total * 100).toFixed(1)}%)` : '';
  const legendRow = (cls, label, n) => h('div', { class: 'donut-row' }, h('span', { class: 'dot ' + cls }), h('span', null, label), h('span', { class: 'ms-auto tabular fw-semibold' }, `${num(n)}${share(n)}`));
  const quick = [
    ['sales.html', 'cart-plus', 'New sale', 'q-blue'],
    ['supplies.html#open', 'truck', 'Receive supply', 'q-green'],
    ['products.html#new', 'plus-lg', 'Add product', 'q-purple'],
    ['approvals.html', 'check2-square', pendTotal ? `Approvals (${num(pendTotal)})` : 'Approvals', 'q-amber'],
    ['reports.html', 'bar-chart', 'View reports', 'q-grey'],
    ['analytics.html', 'graph-up', 'Analytics', 'q-cyan']
  ];
  const firstName = String(me.fullName || '').split(' ')[0];
  return h('div', { class: 'stack ceo-dash' },
    h('div', { class: 'd-flex justify-content-between align-items-start flex-wrap gap-2' },
      h('div', null,
        h('h2', { class: 'ceo-greet mb-1' }, `${greeting()}${firstName ? ', ' + firstName : ''}`),
        h('div', { class: 'text-muted' }, `Business overview for ${fmtDate(c.period.from)} to ${fmtDate(c.period.to)}, compared with ${fmtDate(prev.from)} to ${fmtDate(prev.to)}. Money in Dalasi.`)),
      h('div', { class: 'd-flex align-items-center gap-2' }, icon('calendar3', 'text-muted'), periodSel)),
    h('div', { class: 'ceo-tiles' },
      tile('Total sales', money(pl.netSales), 'cart3', 'blue', changeFoot(change(pl.netSales, prev.netSales)), 'sales.html#history'),
      tile('Profit after expenses', money(pl.operatingProfit), 'layers', pl.operatingProfit >= 0 ? 'green' : 'red', changeFoot(change(pl.operatingProfit, prev.operatingProfit)), 'finance.html'),
      tile('Profit margin', pct(pl.grossMarginPercent), 'bar-chart-fill', 'purple', changeFoot(marginPts, true, ' pts'), 'pricing.html'),
      tile('Units in stock', num(c.unitsOnHand), 'box-seam', 'amber', h('span', null, h('span', { class: 'text-warning-emphasis fw-semibold' }, num(c.lowStock)), ' low · ', h('span', { class: 'down fw-semibold' }, num(c.outOfStock)), ' out of stock'), 'inventory.html')),
    h('div', { class: 'ceo-row-2' },
      card(h('span', null, icon('graph-up-arrow', 'me-2 text-primary'), 'Sales and profit trend'), h('div', { style: { height: '280px' } }, h('canvas', { id: 'trend', role: 'img', 'aria-label': 'Sales and profit for each day of the period' }))),
      card(h('span', null, icon('bullseye', 'me-2 text-primary'), 'Business summary'), h('ul', { class: 'headline-list' }, headlines(c).map(([ic, text, tone]) => h('li', { class: 'tone-line ' + tone }, icon(tone === 'good' ? 'check-circle-fill' : tone === 'bad' ? 'x-circle-fill' : tone === 'warn' ? 'exclamation-triangle-fill' : ic), h('span', null, text)))))),
    h('div', { class: 'ceo-row-3' },
      card(h('span', null, icon('box', 'me-2 text-primary'), 'Inventory status'), h('div', { class: 'donut-wrap' },
        h('div', { class: 'donut-box' }, h('canvas', { id: 'stockDonut', role: 'img', 'aria-label': 'Products in stock, low and out of stock' }), h('div', { class: 'donut-center' }, h('strong', null, num(sc.total)), h('span', null, 'products'))),
        h('div', { class: 'donut-legend' }, legendRow('ok', 'In stock', sc.ok), legendRow('low', 'Low stock', sc.low), legendRow('out', 'Out of stock', sc.out))),
        { actions: h('a', { href: 'inventory.html', class: 'btn btn-sm btn-outline-primary' }, 'Stock') }),
      card(h('span', null, icon('lightning-charge', 'me-2 text-primary'), 'Quick actions'), h('div', { class: 'ceo-quick' }, quick.map(([href, ic, label, cls]) => h('a', { class: 'ceo-q ' + cls, href }, icon(ic), h('span', null, label))))),
      card(h('span', null, icon('graph-up', 'me-2 text-primary'), 'Forecast'), h('div', null,
        o.reliable ? null : h('div', { class: 'forecast-note' }, icon('info-circle'), h('div', null, h('strong', null, 'Not enough sales history yet'), h('div', { class: 'small' }, `This is based on ${num(o.basisDays)} day(s) of sales. A reliable forecast needs at least 14 days.`))),
        factRow('This month so far', money(o.monthToDateSales), `Profit after expenses ${money(o.monthToDateProfit)}`),
        factRow('Expected by month end', money(o.monthProjectedSales), `${num(o.daysLeftInMonth)} day(s) left · about ${money(o.averageDailySales)} a day`),
        factRow('Next 30 days', money(o.next30Sales), `Gross profit about ${money(o.next30GrossProfit)}`)),
        { actions: h('a', { href: 'analytics.html#forecast', class: 'btn btn-sm btn-outline-primary' }, 'Details') })),
    h('div', { class: 'grid-2' },
      card('Needs your attention', attention.length ? h('div', { class: 'list-group list-group-flush' }, attention.map(([ic, text, href]) => h('a', { class: 'list-group-item list-group-item-action d-flex gap-2 align-items-center', href }, icon(ic), h('span', null, text), icon('chevron-right', 'ms-auto text-muted')))) : emptyState('All clear')),
      card('Money in stock', h('div', null,
        factRow('Stock value at cost', money(sh.costValue), `${num(sh.units)} units on hand`),
        factRow('Stock value at selling price', money(sh.sellingValue), sh.unpricedUnits ? `${num(sh.unpricedUnits)} unpriced unit(s) not included` : null),
        factRow('Profit waiting in stock', money(sh.potentialProfit), 'If everything sells at today’s prices', sh.potentialProfit >= 0 ? 'success' : 'danger'),
        factRow('Stock lasts about', sh.daysOfCover === null ? 'No sales yet' : `${num(sh.daysOfCover)} days`, 'At the last 30 days’ rate of sale'),
        sh.slowMovingValue ? factRow('Not selling (60 days)', money(sh.slowMovingValue), 'Money tied up in slow stock', 'warning') : null))),
    h('div', { class: 'grid-2' },
      card('Best sellers (90 days)', c.bestSellers.length ? h('table', { class: 'table table-sm mb-0' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Units'), h('th', { class: 'text-end' }, 'Sales'), h('th', { class: 'text-end' }, 'Profit'))),
        h('tbody', null, c.bestSellers.map(b => h('tr', null, h('td', null, b.ProductName), h('td', { class: 'text-end tabular' }, num(b.Units90)), h('td', { class: 'text-end tabular' }, money(b.Revenue90)), h('td', { class: 'text-end tabular' }, money(b.GrossProfit90)))))) : emptyState('No sales yet'),
        { actions: h('a', { href: 'analytics.html', class: 'btn btn-sm btn-outline-primary' }, 'Analytics') }),
      card('Order soon', o.orderSoon.length ? h('ul', { class: 'list-group list-group-flush' }, o.orderSoon.map(r => h('li', { class: 'list-group-item d-flex justify-content-between gap-2' },
        h('span', null, r.ProductName, h('div', { class: 'small text-muted' }, `${num(r.OnHand)} left${r.DaysOfCover !== null ? ` · lasts about ${num(r.DaysOfCover)} day(s)` : ''}`)), h('span', { class: 'fw-semibold text-nowrap' }, `Order ${num(r.SuggestedOrder)}`))))
        : emptyState('Nothing needs ordering'), { actions: h('a', { href: 'analytics.html#forecast', class: 'btn btn-sm btn-outline-primary' }, 'All') })),
    card('Sales and profit by month', h('div', { style: { height: '270px' } }, h('canvas', { id: 'months', role: 'img', 'aria-label': 'Net sales, gross profit and profit after expenses for the last six months' }))));
}

function staffView(s, me, compact, reload) {
  const quick = [
    can(me, 'sales.create') && ['sales.html', 'cart-plus', 'New sale'],
    can(me, 'supplies.receive') && ['supplies.html#open', 'truck', 'Receive delivery'],
    can(me, 'inventory.view') && ['inventory.html', 'search', 'Find stock'],
    can(me, 'stockcount.submit') && ['stock-count.html', 'clipboard-check', 'Count stock'],
    can(me, 'returns.request') && ['returns.html', 'arrow-counterclockwise', 'Customer return'],
    can(me, 'products.manage') && ['products.html#new', 'plus-square', 'Add product'],
  ].filter(Boolean);
  const cash = s.cash;
  return h('div', { class: 'stack' },
    compact ? h('h2', { class: 'h5 mt-2 mb-0' }, 'Shop floor today') : null,
    !compact ? monthlyReportAlert(s.monthlyReport) : null,
    !compact && quick.length ? h('div', { class: 'quick-grid' }, quick.map(([href, ic, label]) => h('a', { class: 'quick-item text-decoration-none d-flex align-items-center gap-2', href }, h('span', { class: 'stat-icon tone-primary' }, icon(ic)), h('span', { class: 'fw-semibold' }, label)))) : null,
    h('div', { class: 'stat-grid' },
      stat("Today's sales", money(s.todaySalesAmount), { iconName: 'receipt', hint: `${num(s.todaySalesCount)} sale(s)`, href: 'sales.html#history' }),
      !compact ? stat('My sales today', money(s.mySalesAmount), { iconName: 'person-check', tone: 'success', hint: `${num(s.mySalesCount)} sale(s)` }) : null,
      stat('Units in stock', num(s.unitsOnHand), { iconName: 'boxes', tone: 'info', href: 'inventory.html' }),
      stat('Low / out of stock', `${num(s.lowStock)} / ${num(s.outOfStock)}`, { iconName: 'exclamation-triangle', tone: s.outOfStock ? 'danger' : 'warning', href: 'inventory.html' }),
      cash ? stat('My cash drawer', cash.open ? money(cash.expected) : 'Closed', { iconName: 'cash-coin', tone: cash.open ? 'success' : 'warning', hint: cash.open ? 'Expected cash in drawer' : 'Open it before taking cash', href: 'payments.html#cash' }) : null,
      s.tasks.refundsToPay ? stat('Refunds to pay', num(s.tasks.refundsToPay), { iconName: 'arrow-counterclockwise', tone: 'warning', href: 'returns.html#requests' }) : null),
    cash && !compact ? cashDrawerCard(cash, reload) : null,
    h('div', { class: 'grid-2' },
      card('Stock alerts', s.stockAlerts.length ? h('ul', { class: 'list-group list-group-flush' }, s.stockAlerts.map(a => h('li', { class: 'list-group-item d-flex justify-content-between align-items-center gap-2' }, h('span', null, a.ProductName, h('div', { class: 'small text-muted' }, `${a.SKU}${a.LocationName ? ' · ' + a.LocationName : ''}`)), h('span', { class: 'd-flex gap-2 align-items-center' }, h('span', { class: 'tabular fw-semibold' }, num(a.QuantityOnHand)), badge(a.StockStatus)))))
        : emptyState('Stock levels are fine'), { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'inventory.html' }, 'All stock') }),
      card('Recent receipts', s.recentSales.length ? h('ul', { class: 'list-group list-group-flush' }, s.recentSales.map(r => h('li', { class: 'list-group-item list-group-item-action d-flex justify-content-between', role: 'button', tabindex: '0', onclick: () => showReceipt(r.SaleID), onkeydown: (e) => { if (e.key === 'Enter') showReceipt(r.SaleID); } }, h('span', null, r.InvoiceNumber, h('div', { class: 'small text-muted' }, fmtDateTime(r.SaleDate))), h('span', { class: 'tabular fw-semibold' }, money(r.TotalAmount)))))
        : emptyState('No sales yet today'), { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'sales.html#history' }, 'All sales') })),
    s.pendingReceiving.length && can(me, 'supplies.receive') ? card('Deliveries waiting to be received', h('ul', { class: 'list-group list-group-flush' }, s.pendingReceiving.map(p => h('li', { class: 'list-group-item d-flex justify-content-between align-items-center gap-2' }, h('span', null, p.SupplierName, h('div', { class: 'small text-muted' }, `${p.PurchaseNumber} · invoice ${p.InvoiceNumber} · ${fmtDate(p.PurchaseDate)}`)), badge(p.Status)))),
      { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'supplies.html#open' }, 'Receive') }) : null);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (p) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
/** v1.7: reminder to submit last month's report, and any report the CEO sent back. */
function monthlyReportAlert(m) {
  if (!m || (!m.due && !m.returned.length)) return null;
  const go = h('a', { class: 'btn btn-sm btn-warning ms-auto', href: 'monthly-reports.html' }, icon('calendar-check', 'me-1'), m.due ? 'Make the report' : 'Open reports');
  return h('div', { class: 'alert ' + (m.due ? 'alert-danger' : 'alert-warning') + ' d-flex flex-wrap align-items-center gap-2 mb-0', role: 'alert' },
    h('div', null,
      m.due ? h('div', null, h('strong', null, `Your monthly report for ${monthName(m.period)} is due.`), m.blocksSales ? ' You cannot make sales until you submit it.' : ' Submit it for the CEO to review.') : null,
      m.returned.map(r => h('div', null, h('strong', null, `The CEO sent back your ${monthName(r.period)} report: `), r.comment))),
    go);
}

/** v1.7: the user's own cash drawer, with Open / Close right on the dashboard. */
function cashDrawerCard(c, reload) {
  const row = (label, value, strong) => h('div', { class: 'd-flex justify-content-between py-1' }, h('span', { class: 'text-muted' }, label), h('span', { class: 'tabular' + (strong ? ' fw-bold fs-5' : ' fw-semibold') }, value));
  if (!c.open) {
    const btn = h('button', { class: 'btn btn-success btn-lg w-100' }, icon('unlock', 'me-2'), 'Open cash drawer');
    btn.addEventListener('click', () => {
      const f = h('form', null, field({ label: 'Cash in the drawer now', name: 'openingBalance', money: true, required: true, help: 'Count the notes and coins before you start selling.' }));
      const go = h('button', { class: 'btn btn-success' }, 'Open drawer');
      const err = h('div');
      const m = modal({ title: 'Open your cash drawer', body: h('div', null, f, err), footer: [go] });
      const run = async (e) => { e && e.preventDefault(); const { values, ok } = readForm(f, { openingBalance: { money: true } }); if (!ok) return; if (await submit(go, 'cash.open', values, { success: 'Cash drawer opened.', onError: x => mount(err, alertBox(errorText(x))) })) { m.close(); reload(); } };
      go.addEventListener('click', run); f.addEventListener('submit', run);
    });
    return card('My cash drawer', h('div', { class: 'stack' }, h('div', { class: 'd-flex align-items-center gap-2' }, badge('Closed'), h('span', { class: 'text-muted' }, 'Open it before taking cash from customers.')), btn));
  }
  const s = c.session;
  const btn = h('button', { class: 'btn btn-outline-danger btn-lg w-100' }, icon('lock', 'me-2'), 'Close cash drawer');
  btn.addEventListener('click', () => {
    const f = h('form', null, field({ label: 'Cash you counted', name: 'actualClosingBalance', money: true, required: true, help: `Count everything in the drawer. The system expects ${money(c.expected)}.` }));
    const go = h('button', { class: 'btn btn-danger' }, 'Close drawer');
    const err = h('div');
    const m = modal({ title: 'Close your cash drawer', body: h('div', null, f, err), footer: [go] });
    const run = async (e) => {
      e && e.preventDefault();
      const { values, ok } = readForm(f, { actualClosingBalance: { money: true } });
      if (!ok) return;
      const diff = values.actualClosingBalance - c.expected;
      m.close();
      if (!await confirmDialog({ title: 'Close your cash drawer?', body: h('div', null, h('p', null, `Expected: ${money(c.expected)}. Counted: ${money(values.actualClosingBalance)}.`), h('p', { class: diff === 0 ? 'text-success fw-semibold' : 'text-danger fw-semibold' }, diff === 0 ? 'The drawer balances.' : `Difference: ${money(diff, { signed: true })}. It will be recorded for the CEO.`)), confirmText: 'Close drawer', danger: diff !== 0 })) return;
      if (await submit(h('button'), 'cash.close', values, { success: 'Cash drawer closed.' })) reload();
    };
    go.addEventListener('click', run); f.addEventListener('submit', run);
  });
  return card('My cash drawer', h('div', { class: 'stack' },
    h('div', { class: 'd-flex align-items-center gap-2' }, badge('Open'), h('span', { class: 'text-muted small' }, `Opened ${fmtDateTime(s.OpeningDateTime)}`)),
    h('div', null, row('Opening cash', money(s.OpeningBalance)), row('Cash taken', money(c.cashIn)), row('Cash paid out', money(c.cashOut)), row('Should be in the drawer', money(c.expected), true)),
    btn));
}

async function showReceipt(id) {
  const box = h('div', null, spinner());
  modal({ title: 'Receipt', body: box });
  try { mount(box, receiptNode(await call('sales.get', { saleId: id }))); } catch (e) { mount(box, alertBox(errorText(e))); }
}

async function drawMonths(months) {
  const el = document.getElementById('months');
  if (!el) return;
  try {
    const Chart = await loadChart();
    const c = chartColors();
    const label = m => new Date(m.month + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
    new Chart(el, {
      type: 'bar',
      data: {
        labels: months.map(label),
        datasets: [
          { type: 'bar', label: 'Sales', data: months.map(m => m.netSales / 100), backgroundColor: c.primary, borderRadius: 4, order: 2 },
          { type: 'bar', label: 'Gross profit', data: months.map(m => m.grossProfit / 100), backgroundColor: c.accent, borderRadius: 4, order: 2 },
          { type: 'line', label: 'Profit after expenses', data: months.map(m => m.operatingProfit / 100), borderColor: c.good, backgroundColor: c.good, tension: .3, pointRadius: 3, borderWidth: 2, order: 1 }
        ]
      },
      options: {
        maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: c.text, boxWidth: 12 } }, tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: D ${ctx.parsed.y.toLocaleString('en-GB', { minimumFractionDigits: 2 })}` } } },
        scales: { x: { ticks: { color: c.text }, grid: { display: false } }, y: { ticks: { color: c.text, callback: v => 'D ' + Number(v).toLocaleString('en-GB') }, grid: { color: c.grid } } }
      }
    });
  } catch { el.replaceWith(h('p', { class: 'text-muted' }, 'The chart could not be loaded.')); }
}

/** v1.8: daily sales (blue) and profit (green) lines with a soft fill. */
async function drawTrend(days) {
  const el = document.getElementById('trend');
  if (!el) return;
  try {
    const Chart = await loadChart();
    const c = chartColors();
    const fill = (rgb) => (ctx) => { const { chart } = ctx; const a = chart.chartArea; if (!a) return `rgba(${rgb},.12)`; const g = chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, `rgba(${rgb},.28)`); g.addColorStop(1, `rgba(${rgb},0)`); return g; };
    const label = d => new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    new Chart(el, {
      type: 'line',
      data: {
        labels: days.map(label),
        datasets: [
          { label: 'Sales', data: days.map(d => d.revenue / 100), borderColor: '#1e6fff', backgroundColor: fill('30,111,255'), fill: true, cubicInterpolationMode: 'monotone', pointRadius: days.length > 31 ? 0 : 3, pointBackgroundColor: '#fff', borderWidth: 2.5 },
          { label: 'Profit', data: days.map(d => d.profit / 100), borderColor: '#1a9e5b', backgroundColor: fill('26,158,91'), fill: true, cubicInterpolationMode: 'monotone', pointRadius: days.length > 31 ? 0 : 3, pointBackgroundColor: '#fff', borderWidth: 2.5 }
        ]
      },
      options: {
        maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top', align: 'end', labels: { color: c.text, boxWidth: 12, usePointStyle: true } }, tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: D ${ctx.parsed.y.toLocaleString('en-GB', { minimumFractionDigits: 2 })}` } } },
        scales: { x: { ticks: { color: c.text, maxTicksLimit: 10 }, grid: { display: false } }, y: { beginAtZero: true, ticks: { color: c.text, callback: v => 'D ' + Number(v).toLocaleString('en-GB') }, grid: { color: c.grid } } }
      }
    });
  } catch { el.replaceWith(h('p', { class: 'text-muted' }, 'The chart could not be loaded.')); }
}

/** v1.8: products in stock / low / out as a doughnut. */
async function drawDonut(sc) {
  const el = document.getElementById('stockDonut');
  if (!el || !sc) return;
  try {
    const Chart = await loadChart();
    const empty = !sc.total;
    new Chart(el, {
      type: 'doughnut',
      data: { labels: ['In stock', 'Low stock', 'Out of stock'], datasets: [{ data: empty ? [1] : [sc.ok, sc.low, sc.out], backgroundColor: empty ? ['#e3e8ef'] : ['#22b35e', '#f5b800', '#e5484d'], borderWidth: 0 }] },
      options: { cutout: '68%', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: !empty } } }
    });
  } catch { el.replaceWith(h('p', { class: 'text-muted' }, 'The chart could not be loaded.')); }
}
