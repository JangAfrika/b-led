import { boot } from '../layout.js';
import { h, icon, mount, card, stat, spinner, alertBox, errorText, emptyState, badge, loadChart, chartColors, modal } from '../ui.js';
import { call } from '../api.js';
import { onDataChange } from '../live.js';
import { money, num, pct, fmtDate, fmtDateTime, todayKey, monthStartKey, daysAgoKey } from '../utilities.js';
import { can } from '../permissions.js';
import { receiptNode } from '../../components/receipt.js';

const LIVE_DASHBOARD_MS = 60000;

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
    if (d.ceo) parts.push(ceoView(d.ceo, periodSel));
    if (d.staff) parts.push(staffView(d.staff, me, !!d.ceo));
    mount(body, h('div', { class: 'stack' }, parts));
    if (d.ceo) drawMonths(d.ceo.months);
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
function trendChip(ch, goodWhenUp = true) {
  if (ch === null) return h('span', { class: 'trend-chip neutral' }, 'no earlier figures');
  const up = ch >= 0, good = up === goodWhenUp;
  return h('span', { class: `trend-chip ${ch === 0 ? 'neutral' : good ? 'good' : 'bad'}` }, icon(ch === 0 ? 'dash' : up ? 'arrow-up-right' : 'arrow-down-right'), ` ${Math.abs(ch)}% vs previous period`);
}
function kpi(label, value, sub, extra, tone) {
  return h('div', { class: `card kpi-card shadow-sm ${tone ? 'kpi-' + tone : ''}` }, h('div', { class: 'card-body' },
    h('div', { class: 'stat-label' }, label), h('div', { class: 'kpi-value' }, value), sub ? h('div', { class: 'stat-hint' }, sub) : null, extra || null));
}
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

function ceoView(c, periodSel) {
  const pl = c.profitLoss, prev = c.previous, o = c.outlook, sh = c.stockHealth;
  const pend = c.pendingApprovals;
  const pendTotal = Object.values(pend).reduce((a, b) => a + b, 0);
  const attention = [
    pendTotal ? ['check2-square', `${num(pendTotal)} request(s) waiting for your approval`, 'approvals.html'] : null,
    c.outOfStock ? ['x-octagon', `${num(c.outOfStock)} product(s) out of stock`, 'inventory.html'] : null,
    c.marginAlerts.length ? ['exclamation-triangle', `${num(c.marginAlerts.length)} product(s) with a low or negative margin`, 'pricing.html'] : null,
    sh.unpricedProducts ? ['tag', `${num(sh.unpricedProducts)} product(s) need a selling price`, 'pricing.html'] : null,
    c.cashVariance ? ['cash-coin', `Cash drawers differ by ${money(c.cashVariance, { signed: true })}`, 'finance.html#cash'] : null,
    c.supplierBalances ? ['building', `${money(c.supplierBalances)} owed to suppliers`, 'supplies.html#all'] : null
  ].filter(Boolean);
  return h('div', { class: 'stack' },
    h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2' },
      h('p', { class: 'text-muted mb-0' }, `Results for ${fmtDate(c.period.from)} to ${fmtDate(c.period.to)}, compared with ${fmtDate(prev.from)} to ${fmtDate(prev.to)}. Money in Dalasi.`), periodSel),
    card('In short', h('ul', { class: 'headline-list' }, headlines(c).map(([ic, text, tone]) => h('li', { class: 'tone-line ' + tone }, icon(ic), h('span', null, text))))),
    h('div', { class: 'kpi-grid' },
      kpi('Sales', money(pl.netSales), `${num(pl.salesCount)} sales · average ${money(pl.averageTransactionValue)}`, trendChip(change(pl.netSales, prev.netSales))),
      kpi('Profit after expenses', money(pl.operatingProfit), `Gross profit ${money(pl.grossProfit)} − expenses ${money(pl.operatingExpenses)}`, trendChip(change(pl.operatingProfit, prev.operatingProfit)), pl.operatingProfit >= 0 ? 'good' : 'bad'),
      kpi('Margin', pct(pl.grossMarginPercent), 'Share of sales left after the cost of the goods', (prev.netSales ? h('span', { class: `trend-chip ${pl.grossMarginPercent >= prev.grossMarginPercent ? 'good' : 'bad'}` }, `${pl.grossMarginPercent >= prev.grossMarginPercent ? 'up' : 'down'} ${Math.abs(Math.round((pl.grossMarginPercent - prev.grossMarginPercent) * 10) / 10)} points`) : trendChip(null))),
      kpi('Expected next 30 days', money(o.next30Sales), `About ${money(o.next30GrossProfit)} gross profit`, h('span', { class: 'trend-chip neutral' }, o.reliable ? `based on the last ${o.basisDays} days` : `rough guide: ${o.basisDays} day(s) of history`))),
    h('div', { class: 'grid-2' },
      card('Sales and profit by month', h('div', { style: { height: '270px' } }, h('canvas', { id: 'months', role: 'img', 'aria-label': 'Net sales, gross profit and profit after expenses for the last six months' }))),
      card('Forecast', h('div', null,
        factRow('This month so far', money(o.monthToDateSales), `Profit after expenses ${money(o.monthToDateProfit)}`),
        factRow('Expected by month end', money(o.monthProjectedSales), `${num(o.daysLeftInMonth)} day(s) left · about ${money(o.averageDailySales)} a day`),
        factRow('Next 30 days', money(o.next30Sales), `Gross profit about ${money(o.next30GrossProfit)}`),
        h('div', { class: 'small text-muted mt-2' }, 'Forecasts repeat the average of the last 30 days of real sales. They become more accurate as more sales are recorded.')),
        { actions: h('a', { href: 'analytics.html#forecast', class: 'btn btn-sm btn-outline-primary' }, 'Details') })),
    h('div', { class: 'grid-2' },
      card('Stock', h('div', null,
        factRow('Stock value at cost', money(sh.costValue), `${num(sh.units)} units on hand`),
        factRow('Stock value at selling price', money(sh.sellingValue), sh.unpricedUnits ? `${num(sh.unpricedUnits)} unpriced unit(s) not included` : null),
        factRow('Profit waiting in stock', money(sh.potentialProfit), 'If everything sells at today’s prices', sh.potentialProfit >= 0 ? 'success' : 'danger'),
        factRow('Stock lasts about', sh.daysOfCover === null ? 'No sales yet' : `${num(sh.daysOfCover)} days`, 'At the last 30 days’ rate of sale'),
        factRow('Low / out of stock', `${num(c.lowStock)} / ${num(c.outOfStock)}`, null, c.outOfStock ? 'danger' : null),
        sh.slowMovingValue ? factRow('Not selling (60 days)', money(sh.slowMovingValue), 'Money tied up in slow stock', 'warning') : null),
        { actions: h('a', { href: 'inventory.html', class: 'btn btn-sm btn-outline-primary' }, 'Stock') }),
      card('Order soon', o.orderSoon.length ? h('ul', { class: 'list-group list-group-flush' }, o.orderSoon.map(r => h('li', { class: 'list-group-item d-flex justify-content-between gap-2' },
        h('span', null, r.ProductName, h('div', { class: 'small text-muted' }, `${num(r.OnHand)} left${r.DaysOfCover !== null ? ` · lasts about ${num(r.DaysOfCover)} day(s)` : ''}`)), h('span', { class: 'fw-semibold text-nowrap' }, `Order ${num(r.SuggestedOrder)}`))))
        : emptyState('Nothing needs ordering'), { actions: h('a', { href: 'analytics.html#forecast', class: 'btn btn-sm btn-outline-primary' }, 'All') })),
    h('div', { class: 'grid-2' },
      card('Needs your attention', attention.length ? h('div', { class: 'list-group list-group-flush' }, attention.map(([ic, text, href]) => h('a', { class: 'list-group-item list-group-item-action d-flex gap-2 align-items-center', href }, icon(ic), h('span', null, text), icon('chevron-right', 'ms-auto text-muted')))) : emptyState('All clear')),
      card('Best sellers (90 days)', c.bestSellers.length ? h('table', { class: 'table table-sm mb-0' }, h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Units'), h('th', { class: 'text-end' }, 'Sales'), h('th', { class: 'text-end' }, 'Profit'))),
        h('tbody', null, c.bestSellers.map(b => h('tr', null, h('td', null, b.ProductName), h('td', { class: 'text-end tabular' }, num(b.Units90)), h('td', { class: 'text-end tabular' }, money(b.Revenue90)), h('td', { class: 'text-end tabular' }, money(b.GrossProfit90)))))) : emptyState('No sales yet'),
        { actions: h('a', { href: 'analytics.html', class: 'btn btn-sm btn-outline-primary' }, 'Analytics') })));
}

function staffView(s, me, compact) {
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
    !compact && quick.length ? h('div', { class: 'quick-grid' }, quick.map(([href, ic, label]) => h('a', { class: 'quick-item text-decoration-none d-flex align-items-center gap-2', href }, h('span', { class: 'stat-icon tone-primary' }, icon(ic)), h('span', { class: 'fw-semibold' }, label)))) : null,
    h('div', { class: 'stat-grid' },
      stat("Today's sales", money(s.todaySalesAmount), { iconName: 'receipt', hint: `${num(s.todaySalesCount)} sale(s)`, href: 'sales.html#history' }),
      !compact ? stat('My sales today', money(s.mySalesAmount), { iconName: 'person-check', tone: 'success', hint: `${num(s.mySalesCount)} sale(s)` }) : null,
      stat('Units in stock', num(s.unitsOnHand), { iconName: 'boxes', tone: 'info', href: 'inventory.html' }),
      stat('Low / out of stock', `${num(s.lowStock)} / ${num(s.outOfStock)}`, { iconName: 'exclamation-triangle', tone: s.outOfStock ? 'danger' : 'warning', href: 'inventory.html' }),
      cash ? stat('My cash drawer', cash.open ? money(cash.expected) : 'Closed', { iconName: 'cash-coin', tone: cash.open ? 'success' : 'warning', hint: cash.open ? 'Expected cash in drawer' : 'Open it before taking cash', href: 'payments.html#cash' }) : null,
      s.tasks.refundsToPay ? stat('Refunds to pay', num(s.tasks.refundsToPay), { iconName: 'arrow-counterclockwise', tone: 'warning', href: 'returns.html#requests' }) : null),
    h('div', { class: 'grid-2' },
      card('Stock alerts', s.stockAlerts.length ? h('ul', { class: 'list-group list-group-flush' }, s.stockAlerts.map(a => h('li', { class: 'list-group-item d-flex justify-content-between align-items-center gap-2' }, h('span', null, a.ProductName, h('div', { class: 'small text-muted' }, `${a.SKU}${a.LocationName ? ' · ' + a.LocationName : ''}`)), h('span', { class: 'd-flex gap-2 align-items-center' }, h('span', { class: 'tabular fw-semibold' }, num(a.QuantityOnHand)), badge(a.StockStatus)))))
        : emptyState('Stock levels are fine'), { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'inventory.html' }, 'All stock') }),
      card('Recent receipts', s.recentSales.length ? h('ul', { class: 'list-group list-group-flush' }, s.recentSales.map(r => h('li', { class: 'list-group-item list-group-item-action d-flex justify-content-between', role: 'button', tabindex: '0', onclick: () => showReceipt(r.SaleID), onkeydown: (e) => { if (e.key === 'Enter') showReceipt(r.SaleID); } }, h('span', null, r.InvoiceNumber, h('div', { class: 'small text-muted' }, fmtDateTime(r.SaleDate))), h('span', { class: 'tabular fw-semibold' }, money(r.TotalAmount)))))
        : emptyState('No sales yet today'), { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'sales.html#history' }, 'All sales') })),
    s.pendingReceiving.length && can(me, 'supplies.receive') ? card('Deliveries waiting to be received', h('ul', { class: 'list-group list-group-flush' }, s.pendingReceiving.map(p => h('li', { class: 'list-group-item d-flex justify-content-between align-items-center gap-2' }, h('span', null, p.SupplierName, h('div', { class: 'small text-muted' }, `${p.PurchaseNumber} · invoice ${p.InvoiceNumber} · ${fmtDate(p.PurchaseDate)}`)), badge(p.Status)))),
      { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'supplies.html#open' }, 'Receive') }) : null);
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
