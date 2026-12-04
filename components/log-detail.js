// Read-only detail view for audit and log entries. Values are shown as text, never as HTML.
import { h, modal } from '../js/ui.js';
import { fmtDateTime, words } from '../js/utilities.js';

function pretty(v) {
  if (v === null || v === undefined || v === '') return '–';
  try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return String(v); }
}

export function showLogDetail(row, title = 'Entry details') {
  const skip = { PreviousValue: 1, NewValue: 1 };
  const dl = h('dl', { class: 'row small mb-3' }, Object.keys(row).filter(k => !skip[k] && !k.startsWith('_') && row[k] !== '' && row[k] !== null).map(k => [
    h('dt', { class: 'col-sm-4 text-muted fw-normal' }, words(k.replace(/([a-z])([A-Z])/g, '$1_$2'))),
    h('dd', { class: 'col-sm-8 text-break' }, /At$|Timestamp|Date/.test(k) ? fmtDateTime(row[k]) : String(row[k]))]));
  const body = h('div', null, dl,
    'PreviousValue' in row ? h('div', { class: 'row g-2' },
      h('div', { class: 'col-md-6' }, h('div', { class: 'small text-muted mb-1' }, 'Before'), h('pre', { class: 'log-pre' }, pretty(row.PreviousValue))),
      h('div', { class: 'col-md-6' }, h('div', { class: 'small text-muted mb-1' }, 'After'), h('pre', { class: 'log-pre' }, pretty(row.NewValue)))) : null);
  modal({ title, body, size: 'modal-lg' });
}
