import { boot } from '../layout.js';
import { h, icon, mount, card, tabs, spinner, alertBox, errorText, dataTable, dateFilter, stat, emptyState } from '../ui.js';
import { call } from '../api.js';
import { money, pct, num, fmtDate, monthStartKey, todayKey, METHOD_LABEL } from '../utilities.js';

boot({ page: 'finance', title: 'Finance', any: ['finance.view'] }, async (main) => {
  const from = h('input', { class: 'form-control', type: 'date', id: 'from', value: monthStartKey() });
  const to = h('input', { class: 'form-control', type: 'date', id: 'to', value: todayKey() });
  const bar = h('div', { class: 'd-flex flex-wrap gap-2 align-items-end mb-3' }, h('div', null, h('label', { class: 'form-label small text-muted', for: 'from' }, 'From'), from), h('div', null, h('label', { class: 'form-label small text-muted', for: 'to' }, 'To'), to),
    h('p', { class: 'small text-muted mb-1 ms-md-3' }, 'Operational accounting in Dalasi. Tax collected is not revenue.'));
  const view = h('div');
  const cashflowBox = h('div');
  mount(main, bar, tabs([
    { id: 'pl', label: 'Profit and loss', icon: 'graph-up', render: () => view },
    { id: 'cashflow', label: 'Cash flow', icon: 'cash-stack', render: () => cashflowBox },
    { id: 'cash', label: 'Cash reconciliation', icon: 'cash-coin', render: () => cashTab() }
  ]));
  async function load() {
    mount(view, spinner()); mount(cashflowBox, spinner());
    const range = { from: from.value, to: to.value };
    try {
      const [pl, cf] = await Promise.all([call('finance.profitLoss', range), call('finance.cashFlow', range)]);
      const line = (label, v, cls = '') => h('tr', { class: cls }, h('td', null, label), h('td', { class: 'text-end tabular' }, money(v)));
      mount(view, h('div', { class: 'stack' },
        h('div', { class: 'stat-grid' }, stat('Net sales', money(pl.netSales), { iconName: 'cash-stack', hint: `${num(pl.salesCount)} sales` }), stat('Gross profit', money(pl.grossProfit), { iconName: 'graph-up', tone: 'success', hint: `Margin ${pct(pl.grossMarginPercent)}` }), stat('Operating profit', money(pl.operatingProfit), { iconName: 'bullseye', tone: pl.operatingProfit >= 0 ? 'success' : 'danger' }), stat('Return rate', pct(pl.returnRatePercent), { iconName: 'arrow-counterclockwise', tone: 'warning' })),
        h('div', { class: 'grid-2' },
          card(`Profit and loss, ${fmtDate(pl.from) || 'start'} to ${fmtDate(pl.to) || 'today'}`, h('table', { class: 'table mb-0' }, h('tbody', null,
            line('Gross sales', pl.grossSales), line('Less discounts', -pl.discounts), line('Less returns', -pl.returns), line('Net sales', pl.netSales, 'fw-semibold'),
            line('Cost of goods sold', -pl.cogs), line('Gross profit', pl.grossProfit, 'fw-semibold table-light'),
            line('Operating expenses', -pl.operatingExpenses), line('Inventory losses (write-offs, count losses)', -pl.inventoryLosses),
            line('Operating profit / (loss)', pl.operatingProfit, 'fw-bold ' + (pl.operatingProfit < 0 ? 'text-danger' : 'text-success')),
            h('tr', { class: 'text-muted small' }, h('td', null, 'Tax collected (owed, not revenue)'), h('td', { class: 'text-end tabular' }, money(pl.taxCollected)))))),
          card('Expenses by category', Object.keys(pl.expensesByCategory).length ? h('table', { class: 'table mb-0' }, h('tbody', null, Object.entries(pl.expensesByCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => line(k, v)))) : emptyState('No approved expenses in this period'),
            { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'expenses.html' }, 'Expenses') }))));
      mount(cashflowBox, h('div', { class: 'stack' },
        card('Money in and out by method', h('div', { class: 'table-responsive' }, h('table', { class: 'table mb-0' },
          h('thead', null, h('tr', null, h('th', null, 'Method'), h('th', { class: 'text-end' }, 'Received from customers'), h('th', { class: 'text-end' }, 'Paid to suppliers'), h('th', { class: 'text-end' }, 'Refunds'), h('th', { class: 'text-end' }, 'Expenses'), h('th', { class: 'text-end' }, 'Net'))),
          h('tbody', null, Object.keys(METHOD_LABEL).map(m => h('tr', null, h('td', null, METHOD_LABEL[m]), ...[cf.receipts[m], cf.supplierPayments[m], cf.refunds[m], cf.expenses[m]].map(v => h('td', { class: 'text-end tabular' }, money(v))), h('td', { class: 'text-end tabular fw-semibold' }, money(cf.net[m]))))),
          h('tfoot', null, h('tr', { class: 'fw-semibold' }, h('td', null, 'Total'), h('td', { class: 'text-end tabular' }, money(cf.totalIn)), h('td', { colspan: 3, class: 'text-end tabular' }, 'Out: ' + money(cf.totalOut)), h('td', { class: 'text-end tabular' }, money(cf.totalIn - cf.totalOut))))))),
        card(`Unpaid supplier invoices · ${money(cf.supplierBalanceTotal)}`, cf.unpaidSupplierInvoices.length ? h('table', { class: 'table table-sm mb-0' }, h('thead', null, h('tr', null, h('th', null, 'Supplier'), h('th', null, 'Invoice'), h('th', { class: 'text-end' }, 'Total'), h('th', { class: 'text-end' }, 'Balance'))),
          h('tbody', null, cf.unpaidSupplierInvoices.map(u => h('tr', null, h('td', null, u.SupplierName), h('td', null, u.InvoiceNumber), h('td', { class: 'text-end tabular' }, money(u.TotalAmount)), h('td', { class: 'text-end tabular fw-semibold' }, money(u.Balance)))))) : emptyState('All supplier invoices are paid'),
          { actions: h('a', { class: 'btn btn-sm btn-outline-primary', href: 'payments.html#supplier' }, 'Pay suppliers') })));
    } catch (e) { mount(view, alertBox(errorText(e))); mount(cashflowBox, alertBox(errorText(e))); }
  }
  function cashTab() {
    return card('Cash drawer sessions', dataTable({
      search: false, filters: [dateFilter('from', 'From', monthStartKey()), dateFilter('to', 'To')], load: (p) => call('cash.sessions', p),
      columns: [{ key: 'UserName', label: 'Cashier' }, { key: 'OpeningDateTime', label: 'Opened', type: 'datetime' }, { key: 'ClosingDateTime', label: 'Closed', type: 'datetime', hideSm: true }, { key: 'OpeningBalance', label: 'Opening', type: 'money', align: 'end', hideSm: true }, { key: 'ExpectedClosingBalance', label: 'Expected', type: 'money', align: 'end' }, { key: 'ActualClosingBalance', label: 'Counted', type: 'money', align: 'end' },
        { key: 'Variance', label: 'Difference', align: 'end', render: r => r.Status === 'Closed' ? h('span', { class: r.Variance === 0 ? 'text-success' : 'text-danger fw-semibold' }, money(r.Variance, { signed: true })) : '–' }, { key: 'Status', label: 'Status', type: 'badge' }],
      empty: { title: 'No cash sessions in this period' }
    }));
  }
  from.addEventListener('change', load); to.addEventListener('change', load);
  load();
});
