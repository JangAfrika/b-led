import { boot } from '../layout.js';
import { h, icon, mount, card, alertBox, errorText, spinner, cell, toast } from '../ui.js';
import { call } from '../api.js';
import { monthStartKey, todayKey, fmtDateTime, fmtDate } from '../utilities.js';
import { DEMO, EMBEDDED } from '../config.js';
import { brandHeader, downloadExcel } from '../brand.js';

boot({ page: 'reports', title: 'Reports', any: ['reports.operational', 'reports.financial', 'analytics.view'] }, async (main) => {
  const list = await call('reports.list');
  const sel = h('select', { class: 'form-select', id: 'rt' }, list.map(r => h('option', { value: r.id }, r.title + (r.financial ? ' (financial)' : ''))));
  const from = h('input', { class: 'form-control', type: 'date', id: 'rf', value: monthStartKey() });
  const to = h('input', { class: 'form-control', type: 'date', id: 'rto', value: todayKey() });
  const save = h('input', { class: 'form-check-input', type: 'checkbox', id: 'rs' });
  const go = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('play-fill', 'me-1'), 'Generate');
  const out = h('div');
  const form = h('form', { class: 'row g-3 align-items-end', onsubmit: e => { e.preventDefault(); run(); } },
    h('div', { class: 'col-md-4' }, h('label', { class: 'form-label', for: 'rt' }, 'Report'), sel),
    h('div', { class: 'col-6 col-md-2' }, h('label', { class: 'form-label', for: 'rf' }, 'From'), from),
    h('div', { class: 'col-6 col-md-2' }, h('label', { class: 'form-label', for: 'rto' }, 'To'), to),
    !DEMO ? h('div', { class: 'col-md-2' }, h('div', { class: 'form-check' }, save, h('label', { class: 'form-check-label', for: 'rs' }, 'Save the file'))) : null,
    h('div', { class: 'col-md-2' }, go));

  async function run() {
    if (from.value && to.value && from.value > to.value) { mount(out, alertBox('The start date must be before the end date.', 'warning')); return; }
    go.disabled = true;
    mount(out, spinner('Preparing report…'));
    try {
      const r = await call('reports.generate', { type: sel.value, from: from.value, to: to.value, saveToDrive: save.checked });
      mount(out, render(r));
      if (r.savedFile) toast(`File saved as "${r.savedFile.name}" in the Reports folder.`);
    } catch (e) { mount(out, alertBox(errorText(e))); }
    finally { go.disabled = false; }
  }

  mount(main, card(null, form, { cls: 'mb-3 no-print' }), out);
});

function render(r) {
  const actions = h('div', { class: 'd-flex gap-2 no-print' });
  if (!EMBEDDED) {
    actions.append(
      h('button', { class: 'btn btn-outline-secondary btn-sm', onclick: () => window.print() }, icon('printer', 'me-1'), 'Print or save as PDF'),
      h('button', { class: 'btn btn-outline-success btn-sm', onclick: () => exportXlsx(r) }, icon('file-earmark-spreadsheet', 'me-1'), 'Download Excel'));
  } else actions.append(h('span', { class: 'small text-muted' }, 'Open the app in its own tab to print or download.'));
  const period = r.from || r.to ? `${r.from ? fmtDate(r.from) : 'start'} to ${r.to ? fmtDate(r.to) : 'today'}` : 'All dates';
  const head = brandHeader(r.title, period, `Generated ${fmtDateTime(r.generatedAt)} by ${r.generatedBy} · ${r.rows.length} row${r.rows.length === 1 ? '' : 's'}`);
  const summary = r.summary && r.summary.length ? h('div', { class: 'd-flex flex-wrap gap-4 mb-3' }, r.summary.map(s => h('div', null, h('div', { class: 'small text-muted' }, s.label), h('div', { class: 'fs-5 fw-semibold tabular' }, cell(s.type, s.value))))) : null;
  const table = r.rows.length ? h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-striped align-middle' },
    h('thead', null, h('tr', null, r.columns.map(c => h('th', { class: isNum(c) ? 'text-end' : '' }, c.label)))),
    h('tbody', null, r.rows.map(row => h('tr', null, r.columns.map(c => h('td', { class: isNum(c) ? 'text-end tabular' : '' }, cellText(c, row[c.key])))))))) : alertBox('No records for this period.', 'info');
  return card(null, h('div', null, h('div', { class: 'd-flex justify-content-end mb-2' }, actions), head, summary, table));
}

const isNum = c => c.type === 'money' || c.type === 'number' || c.type === 'pct';
function cellText(c, v) { const x = cell(c.type === 'text' ? '' : c.type, v); return typeof x === 'string' ? x : x; }

async function exportXlsx(r) {
  try {
    const period = r.from || r.to ? `${r.from ? fmtDate(r.from) : 'start'} to ${r.to ? fmtDate(r.to) : 'today'}` : 'All dates';
    const summary = (r.summary || []).map(s => `${s.label}: ${typeof cell(s.type, s.value) === 'string' ? cell(s.type, s.value) : s.value}`).join('   ');
    await downloadExcel(`B-LED ${r.title} ${r.from || 'start'} to ${r.to || todayKey()}.xlsx`, [{
      name: r.title, title: r.title, details: [period, `Generated ${fmtDateTime(r.generatedAt)} by ${r.generatedBy}`, summary || null].filter(Boolean),
      headers: r.columns.map(c => c.label + (c.type === 'money' ? ' (D)' : '')),
      money: r.columns.map((c, i) => c.type === 'money' ? i : -1).filter(i => i >= 0),
      rows: r.rows.map(row => r.columns.map(c => {
        const v = row[c.key];
        if (c.type === 'money') return (Number(v) || 0) / 100;
        if (c.type === 'datetime') return fmtDateTime(v);
        if (c.type === 'date') return fmtDate(v);
        return v === null || v === undefined ? '' : v;
      }))
    }]);
  } catch (e) { console.error(e); toast('The Excel file could not be created. Try Print instead.', 'danger'); }
}
