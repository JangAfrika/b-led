// v1.7 Monthly reports. Sales Manager and Inventory Officer generate last month's report (sales, profit, stock left)
// and submit it. Submitting records the closing stock, which next month's report opens from. The CEO approves it or
// sends it back, with a comment.
import { boot } from '../layout.js';
import { h, icon, mount, card, alertBox, errorText, spinner, submit, modal, badge, emptyState, stat, toast } from '../ui.js';
import { call } from '../api.js';
import { money, num, fmtDate, fmtDateTime } from '../utilities.js';
import { onDataChange } from '../live.js';
import { brandHeader, downloadExcel } from '../brand.js';
import { printDocument } from '../../components/receipt.js';
import { EMBEDDED } from '../config.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (p) => p ? `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}` : '';
const thisMonth = () => new Date().toISOString().slice(0, 7);

boot({ page: 'monthly-reports', title: 'Monthly reports', any: ['cash.operate', 'finance.view'] }, async (main) => {
  const top = h('div');
  const listBox = h('div', null, spinner());
  const work = h('div');
  mount(main, top, work, listBox);
  let info;

  async function load(quiet) {
    try { info = await call('monthlyReports.list', {}); }
    catch (e) { if (!quiet) mount(listBox, alertBox(errorText(e))); return; }
    renderTop();
    renderList();
  }

  function renderTop() {
    const parts = [];
    if (info.mustSubmit) {
      parts.push(info.dueNow
        ? alertBox(h('span', null, h('strong', null, `Your report for ${monthName(info.lastPeriod)} is due. `), 'Sales are stopped until you submit it. Generate it, check it and submit it for the CEO to review.'), 'danger')
        : alertBox(`Your report for ${monthName(info.lastPeriod)} is in. Thank you.`, 'success'));
      parts.push(generator());
    }
    if (info.canReview) {
      parts.push(h('div', { class: 'row g-3 mb-3' },
        h('div', { class: 'col-sm-6 col-lg-4' }, stat('Waiting for your review', num(info.waiting), { iconName: 'hourglass-split', tone: info.waiting ? 'warning' : 'success' })),
        h('div', { class: 'col-sm-6 col-lg-8' }, info.missing.length
          ? alertBox(h('span', null, h('strong', null, `Not yet submitted for ${monthName(info.lastPeriod)}: `), info.missing.map(m => m.name).join(', ')), 'warning')
          : alertBox(`Everyone has submitted for ${monthName(info.lastPeriod)}.`, 'success'))));
    }
    mount(top, parts);
  }

  function generator() {
    const month = h('input', { class: 'form-control', type: 'month', id: 'mrp', value: info.dueNow ? info.lastPeriod : thisMonth(), max: thisMonth() });
    const go = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('play-fill', 'me-1'), 'Generate report');
    const form = h('form', { class: 'row g-3 align-items-end', onsubmit: (e) => { e.preventDefault(); preview(month.value, go); } },
      h('div', { class: 'col-sm-6 col-md-4' }, h('label', { class: 'form-label', for: 'mrp' }, 'Month'), month),
      h('div', { class: 'col-sm-6 col-md-4' }, go));
    return card('Make your monthly report', form, { cls: 'mb-3' });
  }

  async function preview(period, go) {
    if (!period) return;
    go.disabled = true;
    mount(work, spinner('Preparing your report…'));
    let r;
    try { r = await call('monthlyReports.generate', { period }); }
    catch (e) { mount(work, alertBox(errorText(e))); return; }
    finally { go.disabled = false; }
    const note = h('textarea', { class: 'form-control', id: 'mrn', rows: 3, maxlength: 1000, placeholder: 'Anything the CEO should know: broken items, slow products, customer requests…' });
    const send = h('button', { class: 'btn btn-success' }, icon('send', 'me-1'), 'Submit for review');
    send.addEventListener('click', async () => {
      const ok = await submit(send, 'monthlyReports.submit', { period, note: note.value.trim() }, { success: `Report for ${monthName(period)} submitted. The closing stock is recorded.` });
      if (ok) { mount(work); load(); }
    });
    mount(work, card(`Report for ${monthName(period)}`, h('div', null,
      !r.complete ? alertBox(`This month is not over yet. Figures are up to ${fmtDate(r.to)}, and the closing stock is the stock right now.`, 'info') : null,
      reportBody({ salesCount: r.sales.count, netSales: r.sales.netSales, mySalesCount: r.sales.mySalesCount, myNetSales: r.sales.myNetSales, grossProfit: r.profit ? r.profit.grossProfit : null, operatingExpenses: r.profit ? r.profit.operatingExpenses : null, operatingProfit: r.profit ? r.profit.operatingProfit : null, stockUnits: r.stock.units, stockValue: r.stock.value, outOfStock: r.stock.outOfStock, lowStock: r.stock.lowStock, lines: r.stock.lines, openingFrom: r.openingFrom }),
      h('label', { class: 'form-label mt-3', for: 'mrn' }, 'Your note ', h('span', { class: 'text-muted small' }, '(optional)')), note,
      h('div', { class: 'd-flex gap-2 mt-3 flex-wrap' }, send, h('button', { class: 'btn btn-outline-secondary', onclick: () => mount(work) }, 'Cancel'))), { cls: 'mb-3' }));
    work.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderList() {
    if (!info.items.length) { mount(listBox, card('Submitted reports', emptyState('No monthly reports yet', info.mustSubmit ? 'Generate your first report above.' : 'Reports from the Sales Manager and the Store & Inventory Manager appear here.'))); return; }
    mount(listBox, card(info.canReview ? 'All monthly reports' : 'Your monthly reports', h('ul', { class: 'list-group list-group-flush' }, info.items.map(i =>
      h('li', { class: 'list-group-item list-group-item-action d-flex flex-wrap justify-content-between gap-2 align-items-center', role: 'button', tabindex: '0', onclick: () => open(i.id), onkeydown: (e) => { if (e.key === 'Enter') open(i.id); } },
        h('div', { class: 'min-w-0' },
          h('div', { class: 'fw-semibold' }, monthName(i.period), info.canReview ? h('span', { class: 'text-muted fw-normal' }, ' · ' + i.submittedBy) : null),
          h('div', { class: 'small text-muted' }, `Submitted ${fmtDateTime(i.submittedAt)} · ${num(i.salesCount)} sale(s) · ${money(i.netSales)} net sales · ${num(i.stockUnits)} unit(s) left`),
          i.comment ? h('div', { class: 'small mt-1' }, icon('chat-left-quote', 'me-1'), h('strong', null, 'CEO: '), i.comment) : null),
        h('div', { class: 'd-flex align-items-center gap-2' }, badge(i.status), icon('chevron-right', 'text-muted')))))));
  }

  async function open(id) {
    let r;
    try { r = await call('monthlyReports.get', { reportId: id }); } catch (e) { modal({ title: 'Monthly report', body: alertBox(errorText(e)) }); return; }
    const comment = h('textarea', { class: 'form-control', id: 'mrc', rows: 3, maxlength: 1000, placeholder: 'Your comment for ' + r.submittedBy });
    const approve = h('button', { class: 'btn btn-success' }, icon('check-lg', 'me-1'), 'Approve');
    const back = h('button', { class: 'btn btn-outline-danger' }, icon('arrow-return-left', 'me-1'), 'Send back');
    const m = modal({
      title: `${monthName(r.period)} · ${r.submittedBy}`, size: 'modal-xl',
      body: h('div', null,
        h('div', { class: 'd-flex flex-wrap gap-2 align-items-center mb-3' }, badge(r.status), h('span', { class: 'small text-muted' }, `Submitted ${fmtDateTime(r.submittedAt)} · figures up to ${fmtDate(r.asOf)}`),
          !EMBEDDED ? h('span', { class: 'ms-auto d-flex gap-2' },
            h('button', { class: 'btn btn-outline-secondary btn-sm', onclick: () => printReport(r) }, icon('printer', 'me-1'), 'Print or save as PDF'),
            h('button', { class: 'btn btn-outline-success btn-sm', onclick: () => excelReport(r) }, icon('file-earmark-spreadsheet', 'me-1'), 'Download Excel')) : null),
        r.note ? alertBox(h('span', null, h('strong', null, 'Note from ' + r.submittedBy + ': '), r.note), 'info') : null,
        r.comment ? alertBox(h('span', null, h('strong', null, `CEO comment${r.reviewedAt ? ' (' + fmtDateTime(r.reviewedAt) + ')' : ''}: `), r.comment), r.status === 'Returned' ? 'danger' : 'success') : null,
        reportBody(r),
        r.canReview ? h('div', { class: 'mt-3' }, h('label', { class: 'form-label', for: 'mrc' }, 'Comment ', h('span', { class: 'text-muted small' }, '(needed to send back)')), comment) : null),
      footer: r.canReview ? [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Close'), back, approve] : [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Close')]
    });
    const decide = async (btn, decision) => {
      if (decision === 'return' && !comment.value.trim()) { comment.classList.add('is-invalid'); comment.focus(); return; }
      if (await submit(btn, 'monthlyReports.review', { reportId: id, decision, comment: comment.value.trim() }, { success: decision === 'approve' ? 'Report approved.' : 'Report sent back with your comment.' })) { m.close(); load(); }
    };
    approve.addEventListener('click', () => decide(approve, 'approve'));
    back.addEventListener('click', () => decide(back, 'return'));
  }

  load();
  onDataChange(() => { if (!document.querySelector('.modal.show')) load(true); });
});

function reportBody(r) {
  const figure = (label, value, hint) => h('div', { class: 'col-6 col-md-3' }, h('div', { class: 'border rounded p-2 h-100' }, h('div', { class: 'small text-muted' }, label), h('div', { class: 'fs-5 fw-semibold tabular' }, value), hint ? h('div', { class: 'small text-muted' }, hint) : null));
  const lines = r.lines || [];
  const showValue = lines.some(l => l.closingValue !== null && l.closingValue !== undefined);
  return h('div', null,
    h('h3', { class: 'h6 mt-2' }, icon('cart3', 'me-1'), 'Sales'),
    h('div', { class: 'row g-2 mb-3' },
      figure('Sales', num(r.salesCount)), figure('Net sales', money(r.netSales)),
      figure('Your sales', num(r.mySalesCount)), figure('Your net sales', money(r.myNetSales))),
    hasProfit(r) ? h('h3', { class: 'h6' }, icon('graph-up-arrow', 'me-1'), 'Profit') : null,
    hasProfit(r) ? h('div', { class: 'row g-2 mb-3' },
      figure('Gross profit', money(r.grossProfit), 'Net sales minus cost of goods sold'), figure('Expenses', money(r.operatingExpenses)),
      figure('Profit after expenses', money(r.operatingProfit))) : null,
    h('h3', { class: 'h6' }, icon('boxes', 'me-1'), 'Stock left at the end of the month'),
    h('div', { class: 'row g-2 mb-2' },
      figure('Units left', num(r.stockUnits)), r.stockValue !== null && r.stockValue !== undefined ? figure('Stock value at cost', money(r.stockValue)) : null,
      figure('Out of stock', num(r.outOfStock), 'products'), r.lowStock !== undefined ? figure('Low stock', num(r.lowStock), 'products') : null),
    r.openingFrom ? h('p', { class: 'small text-muted mb-2' }, `Opening stock comes from ${r.openingFrom}.`) : null,
    lines.length ? h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-striped align-middle mb-0' },
      h('thead', null, h('tr', null, h('th', null, 'Product'), h('th', { class: 'text-end' }, 'Opening'), h('th', { class: 'text-end' }, 'Received'), h('th', { class: 'text-end' }, 'Sold'), h('th', { class: 'text-end' }, 'Returned'), h('th', { class: 'text-end' }, 'Other'), h('th', { class: 'text-end' }, 'Closing'), showValue ? h('th', { class: 'text-end' }, 'Value') : null)),
      h('tbody', null, lines.map(l => h('tr', null,
        h('td', null, l.productName, h('div', { class: 'small text-muted' }, l.sku || '')),
        h('td', { class: 'text-end tabular' }, num(l.opening)), h('td', { class: 'text-end tabular' }, num(l.received)), h('td', { class: 'text-end tabular' }, num(l.sold)),
        h('td', { class: 'text-end tabular' }, num(l.returned)), h('td', { class: 'text-end tabular', title: 'Write-offs, adjustments, count differences and returns to suppliers' }, num(l.other)),
        h('td', { class: 'text-end tabular fw-semibold' }, h('span', { class: 'stock-left ' + (l.closing > 0 ? 'in' : 'out') }, num(l.closing))),
        showValue ? h('td', { class: 'text-end tabular' }, money(l.closingValue)) : null))))) : alertBox('No products to show.', 'info'));
}

// Profit is shown whenever the server sends it (staff reports include it, JOBE v1.11.1).
const hasProfit = (r) => r.grossProfit !== null && r.grossProfit !== undefined;
const reportTitle = (r) => `Monthly report: ${monthName(r.period)}`;
const reportDetails = (r) => [`Submitted by ${r.submittedBy} on ${fmtDateTime(r.submittedAt)}`, `Status: ${({ Submitted: 'Waiting for CEO', Returned: 'Sent back' })[r.status] || r.status}${r.reviewedBy ? ' by ' + r.reviewedBy : ''}`];

function printReport(r) {
  printDocument(h('div', null, brandHeader(reportTitle(r), ...reportDetails(r)),
    r.note ? h('p', null, h('strong', null, 'Note: '), r.note) : null,
    r.comment ? h('p', null, h('strong', null, 'CEO comment: '), r.comment) : null,
    reportBody(r)));
}

async function excelReport(r) {
  const showValue = r.lines.some(l => l.closingValue !== null && l.closingValue !== undefined);
  const figures = [['Sales', r.salesCount], ['Net sales (D)', r.netSales / 100], [`Sales by ${r.submittedBy}`, r.mySalesCount], [`Net sales by ${r.submittedBy} (D)`, r.myNetSales / 100],
    ...(hasProfit(r) ? [['Gross profit (D)', r.grossProfit / 100], ['Expenses (D)', r.operatingExpenses / 100], ['Profit after expenses (D)', r.operatingProfit / 100]] : []),
    ['Units left', r.stockUnits], r.stockValue !== null && r.stockValue !== undefined ? ['Stock value at cost (D)', r.stockValue / 100] : null, ['Products out of stock', r.outOfStock]].filter(Boolean);
  try {
    await downloadExcel(`B-LED monthly report ${r.period} ${r.submittedBy}.xlsx`, [
      { name: 'Summary', title: reportTitle(r), details: [...reportDetails(r), r.note ? 'Note: ' + r.note : null, r.comment ? 'CEO comment: ' + r.comment : null].filter(Boolean), headers: ['Figure', 'Value'], rows: figures },
      { name: 'Stock', title: reportTitle(r) + ': stock', details: [`Figures up to ${fmtDate(r.asOf)}`],
        headers: ['Item code', 'Product', 'Opening', 'Received', 'Sold', 'Returned', 'Other', 'Closing'].concat(showValue ? ['Value (D)'] : []),
        money: showValue ? [8] : [],
        rows: r.lines.map(l => [l.sku || '', l.productName, l.opening, l.received, l.sold, l.returned, l.other, l.closing].concat(showValue ? [(l.closingValue || 0) / 100] : [])) }
    ]);
  } catch (e) { console.error(e); toast('The Excel file could not be created. Try Print instead.', 'danger'); }
}
