import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, spinner, alertBox, errorText, stat, emptyState, loadChart, chartColors } from '../ui.js';
import { call } from '../api.js';
import { money, num, pct, fmtDate, daysAgoKey, todayKey, words } from '../utilities.js';

const FLAG_LABEL = { INSUFFICIENT_HISTORY: ['Not enough history', 'secondary'], OUT_OF_STOCK_DEMAND_MAY_BE_HIGHER: ['Out of stock: real demand may be higher', 'danger'], SLOW_MOVER: ['Slow mover', 'warning'], STOCKOUT_RISK: ['May run out before delivery', 'danger'] };

boot({ page: 'analytics', title: 'Analytics', any: ['analytics.view'] }, async (main, me) => {
  const box = h('div', null, spinner());
  mount(main, box);
  let fc, kpi, dash;
  try { [fc, kpi, dash] = await Promise.all([call('analytics.forecast', {}), call('analytics.kpis', { from: daysAgoKey(89), to: todayKey() }), call('analytics.dashboard', { from: daysAgoKey(89), to: todayKey() })]); }
  catch (e) { mount(box, alertBox(errorText(e))); return; }
  const flagChips = (r) => r.Flags.map(f => h('span', { class: `badge text-bg-${(FLAG_LABEL[f] || ['', 'secondary'])[1]} me-1 mb-1` }, (FLAG_LABEL[f] || [words(f)])[0]));
  const ranking = (rows, field, fmt) => rows.length ? h('ol', { class: 'list-group list-group-numbered list-group-flush' }, rows.map(r => h('li', { class: 'list-group-item d-flex justify-content-between' }, h('span', { class: 'ms-2 me-auto' }, r.ProductName), h('span', { class: 'tabular fw-semibold' }, fmt(r[field]))))) : emptyState('No sales in the last 90 days');
  mount(box, h('div', { class: 'stack' },
    h('p', { class: 'text-muted mb-0' }, 'Last 90 days. Forecasts use observed sales only.'),
    h('div', { class: 'stat-grid' },
      stat('Gross margin', pct(kpi.grossMarginPercent), { iconName: 'percent' }), stat('Average sale', money(kpi.averageTransactionValue), { iconName: 'receipt', tone: 'info' }),
      stat('Stock turnover', kpi.stockTurnover === null ? '–' : `${kpi.stockTurnover}×`, { iconName: 'arrow-repeat', tone: 'success', hint: 'Cost of sales ÷ stock value' }),
      stat('Count accuracy', pct(kpi.countAccuracyPercent), { iconName: 'clipboard-check', tone: 'primary', hint: 'Counted lines that matched' }),
      stat('Out of stock rate', pct(kpi.stockoutRatePercent), { iconName: 'exclamation-octagon', tone: 'danger' }), stat('Return rate', pct(kpi.returnRatePercent), { iconName: 'arrow-counterclockwise', tone: 'warning' })),
    card('Demand trend (net sales per day)', h('div', { style: { height: '240px' } }, h('canvas', { id: 'demand', role: 'img', 'aria-label': 'Net sales per day for the last 30 days' }))),
    tabs([
      { id: 'best', label: 'Best sellers', icon: 'trophy', render: () => h('div', { class: 'grid-2' }, card('By units', ranking(fc.bestByUnits, 'Units90', num)), card('By revenue', ranking(fc.bestByRevenue, 'Revenue90', money)), card('By gross profit', ranking(fc.bestByProfit, 'GrossProfit90', money)), card('Slow movers (no sales in 60 days)', fc.slowMovers.length ? h('ul', { class: 'list-group list-group-flush' }, fc.slowMovers.map(s => h('li', { class: 'list-group-item d-flex justify-content-between' }, s.ProductName, h('span', { class: 'text-muted' }, `${num(s.OnHand)} on hand`)))) : emptyState('No slow movers'))) },
      { id: 'forecast', label: 'Forecast and reorder', icon: 'calendar-week', render: () => card(null, h('div', null, h('p', { class: 'small text-muted' }, fc.method),
        h('div', { class: 'table-responsive' }, h('table', { class: 'table align-middle' },
          h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'On hand'), h('th', { class: 'text-end' }, 'On order'), h('th', { class: 'text-end' }, '30 / 60 / 90 days'), h('th', { class: 'text-end' }, 'Per day'), h('th', { class: 'text-end' }, 'Days of cover'), h('th', { class: 'text-end' }, 'Reorder point'), h('th', { class: 'text-end' }, 'Suggested order'), h('th', null, 'Notes'))),
          h('tbody', null, fc.items.map(r => h('tr', null, h('td', null, r.ProductName, h('div', { class: 'small text-muted' }, `Lead time ${r.LeadTimeDays} days`)), h('td', { class: 'text-end' }, num(r.OnHand)), h('td', { class: 'text-end' }, num(r.Inbound)), h('td', { class: 'text-end tabular' }, `${r.Units30} / ${r.Units60} / ${r.Units90}`), h('td', { class: 'text-end tabular' }, r.AvgDailyDemand), h('td', { class: 'text-end' }, r.DaysOfCover === null ? '–' : num(r.DaysOfCover)), h('td', { class: 'text-end' }, num(r.ReorderPoint)), h('td', { class: 'text-end fw-semibold' }, r.SuggestedOrder ? num(r.SuggestedOrder) : '–'), h('td', { style: { minWidth: '180px' } }, flagChips(r))))))))) }
    ])));
  if (dash.ceo) {
    try {
      const Chart = await loadChart(); const c = chartColors();
      new Chart(document.getElementById('demand'), { type: 'line', data: { labels: dash.ceo.trend.map(t => fmtDate(t.date).slice(0, 5)), datasets: [{ label: 'Net sales', data: dash.ceo.trend.map(t => t.revenue / 100), borderColor: c.primary, backgroundColor: 'rgba(30,111,255,.12)', fill: true, tension: .3, pointRadius: 0 }, { label: 'Units', data: dash.ceo.trend.map(t => t.units), borderColor: c.accent, yAxisID: 'u', tension: .3, pointRadius: 0 }] },
        options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { labels: { color: c.text } } }, scales: { x: { ticks: { color: c.text, maxTicksLimit: 10 }, grid: { display: false } }, y: { ticks: { color: c.text, callback: v => 'D ' + Number(v).toLocaleString('en-GB') }, grid: { color: c.grid } }, u: { position: 'right', ticks: { color: c.text }, grid: { display: false } } } } });
    } catch { /* chart optional */ }
  }
});
