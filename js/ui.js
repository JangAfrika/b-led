// UI building blocks. All dynamic text goes through textContent (never innerHTML) to prevent DOM XSS.
import { money, fmtDate, fmtDateTime, num, pct, words, uuid, debounce, parseMoney, moneyInputValue } from './utilities.js';
import { onDataChange } from './live.js';
import { call, ApiError, NETWORK_CODES } from './api.js';

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const icon = (name, cls = '') => h('i', { class: `bi bi-${name} ${cls}`, 'aria-hidden': 'true' });
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function mount(el, ...children) { clear(el); append(el, children); return el; }

/* ------------------------------------------------------------------ feedback */
let toastHost;
export function toast(message, type = 'success') {
  if (!toastHost) { toastHost = h('div', { class: 'toast-container position-fixed bottom-0 end-0 p-3', 'aria-live': 'polite' }); document.body.appendChild(toastHost); }
  const ic = { success: 'check-circle-fill', danger: 'exclamation-octagon-fill', warning: 'exclamation-triangle-fill', info: 'info-circle-fill' }[type];
  const t = h('div', { class: `toast align-items-center text-bg-${type} border-0`, role: type === 'danger' ? 'alert' : 'status' },
    h('div', { class: 'd-flex' }, h('div', { class: 'toast-body' }, icon(ic, 'me-2'), message),
      h('button', { type: 'button', class: 'btn-close btn-close-white me-2 m-auto', 'data-bs-dismiss': 'toast', 'aria-label': 'Close' })));
  toastHost.appendChild(t);
  const bt = new bootstrap.Toast(t, { delay: type === 'danger' ? 8000 : 4000 });
  t.addEventListener('hidden.bs.toast', () => t.remove());
  bt.show();
}

export function alertBox(message, type = 'danger', extra) {
  return h('div', { class: `alert alert-${type} d-flex gap-2 align-items-start`, role: 'alert' },
    icon({ danger: 'exclamation-octagon', warning: 'exclamation-triangle', info: 'info-circle', success: 'check-circle' }[type] || 'info-circle', 'mt-1'),
    h('div', null, message, extra || null));
}
export const spinner = (label = 'Loading…') => h('div', { class: 'state-box', role: 'status' }, h('div', { class: 'spinner-border text-primary', 'aria-hidden': 'true' }), h('div', { class: 'mt-2 text-muted' }, label));
export const emptyState = (title, hint, action) => h('div', { class: 'state-box' }, icon('inbox', 'fs-1 text-muted'), h('div', { class: 'fw-semibold mt-2' }, title), hint ? h('div', { class: 'text-muted small' }, hint) : null, action || null);

export function errorText(e) {
  if (e instanceof ApiError) return e.message;
  return 'Something went wrong. Please try again.';
}

/* ------------------------------------------------------------------ modal & confirm */
export function modal({ title, body, footer, size = '', onClose, static: isStatic }) {
  const m = h('div', { class: 'modal fade', tabindex: '-1', 'aria-labelledby': 'mTitle', 'aria-modal': 'true', role: 'dialog', 'data-bs-backdrop': isStatic ? 'static' : null },
    h('div', { class: `modal-dialog modal-dialog-scrollable ${size}` },
      h('div', { class: 'modal-content' },
        h('div', { class: 'modal-header' }, h('h2', { class: 'modal-title fs-5', id: 'mTitle' }, title), h('button', { type: 'button', class: 'btn-close', 'data-bs-dismiss': 'modal', 'aria-label': 'Close' })),
        h('div', { class: 'modal-body' }, body),
        footer ? h('div', { class: 'modal-footer' }, footer) : null)));
  document.body.appendChild(m);
  const bm = new bootstrap.Modal(m);
  m.addEventListener('hidden.bs.modal', () => { m.remove(); onClose && onClose(); });
  bm.show();
  return { el: m, close: () => bm.hide() };
}

export function confirmDialog({ title, body, confirmText = 'Confirm', danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const ok = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => { done = true; resolve(true); m.close(); } }, confirmText);
    const m = modal({ title, body, footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Go back'), ok], onClose: () => { if (!done) resolve(false); } });
    setTimeout(() => ok.focus(), 300);
  });
}

/* ------------------------------------------------------------------ forms */
let fieldSeq = 0;
/** field({ label, name, type, required, help, options, value, money, min, max, placeholder, autocomplete }) */
export function field(o) {
  const id = 'f' + (++fieldSeq);
  let input;
  const common = { id, name: o.name, required: o.required || null, 'aria-describedby': o.help ? id + 'h' : null, disabled: o.disabled || null, autocomplete: o.autocomplete || 'off' };
  if (o.type === 'select') {
    input = h('select', Object.assign({ class: 'form-select' }, common), o.placeholder !== false ? h('option', { value: '' }, o.placeholder || 'Choose…') : null,
      (o.options || []).map(op => h('option', { value: op.value, selected: String(op.value) === String(o.value ?? '') || null }, op.label)));
  } else if (o.type === 'textarea') {
    input = h('textarea', Object.assign({ class: 'form-control', rows: o.rows || 2, maxlength: o.max || 200 }, common), o.value || '');
  } else if (o.type === 'checkbox') {
    input = h('input', Object.assign({ class: 'form-check-input', type: 'checkbox', checked: o.value ? true : null }, common));
    return h('div', { class: 'form-check mb-3 ' + (o.col || '') }, input, h('label', { class: 'form-check-label', for: id }, o.label), o.help ? h('div', { class: 'form-text', id: id + 'h' }, o.help) : null);
  } else {
    const isMoney = o.money;
    input = h('input', Object.assign({ class: 'form-control', type: isMoney ? 'text' : (o.type || 'text'), inputmode: isMoney ? 'decimal' : (o.type === 'number' ? 'numeric' : null), min: o.min, max: o.maxValue, step: o.step, maxlength: o.type === 'number' || o.type === 'date' ? null : (o.max || 120), placeholder: o.placeholder, value: isMoney ? moneyInputValue(o.value) : (o.value ?? '') }, common));
    if (isMoney) input = h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, 'D'), input);
  }
  return h('div', { class: 'mb-3 ' + (o.col || '') },
    h('label', { class: 'form-label', for: id }, o.label, o.required ? h('span', { class: 'text-danger ms-1', 'aria-hidden': 'true' }, '*') : h('span', { class: 'text-muted small ms-1' }, '(optional)')),
    input, o.help ? h('div', { class: 'form-text', id: id + 'h' }, o.help) : null, h('div', { class: 'invalid-feedback' }));
}

/** Read form values. Money fields (data-money) become integer minor units. Returns { values, errors }. */
export function readForm(form, spec = {}) {
  const values = {}, errors = [];
  for (const el of form.querySelectorAll('input[name], select[name], textarea[name]')) {
    el.classList.remove('is-invalid');
    let v = el.type === 'checkbox' ? el.checked : el.value.trim();
    const s = spec[el.name] || {};
    if (s.money) {
      if (v === '') v = null;
      else { const m = parseMoney(v); if (m === null || m < 0) { errors.push([el, 'Enter an amount like 1250 or 1250.50']); continue; } v = m; }
    } else if (el.type === 'number' && v !== '') v = Number(v);
    if (el.required && (v === '' || v === null)) { errors.push([el, 'This field is required.']); continue; }
    values[el.name] = v;
  }
  errors.forEach(([el, msg]) => { el.classList.add('is-invalid'); const fb = el.closest('.mb-3')?.querySelector('.invalid-feedback'); if (fb) fb.textContent = msg; });
  if (errors.length) errors[0][0].focus();
  return { values, ok: errors.length === 0 };
}

/**
 * Submit a write safely: disables the button, shows progress, keeps one request ID per submission
 * so a retry after a timeout can never post twice, and keeps the form data on recoverable errors.
 */
export async function submit(button, action, data, { success, onError, holder } = {}) {
  const key = holder || button;
  if (key._busy) return null;
  key._busy = true;
  key._requestId = key._requestId || uuid();
  const original = button.innerHTML;
  button.disabled = true;
  button.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm me-2', 'aria-hidden': 'true' }), 'Saving…');
  try {
    const res = await call(action, data, { requestId: key._requestId });
    key._requestId = null;
    if (success) toast(success);
    return res;
  } catch (e) {
    if (!(e instanceof ApiError) || !NETWORK_CODES.includes(e.code)) key._requestId = null; // a validation error means nothing was saved
    if (onError) onError(e); else toast(errorText(e), 'danger');
    return null;
  } finally {
    key._busy = false;
    button.disabled = false;
    button.innerHTML = original;
    if (key._requestId) button.textContent = 'Try again';
  }
}

/* ------------------------------------------------------------------ combobox (searchable dropdown) */
export function combobox({ label, required, placeholder = 'Type to search…', search, render, onPick, help, value }) {
  const id = 'cb' + (++fieldSeq);
  const input = h('input', { class: 'form-control', id, type: 'search', placeholder, autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': id + 'l', value: value || '' });
  const list = h('div', { class: 'list-group combo-list shadow-sm', id: id + 'l', role: 'listbox', hidden: true });
  let items = [], active = -1;
  // The list floats over the page (position: fixed), so a table or dialog that scrolls cannot cut it off.
  // It opens below the box, or above it when there is more room there.
  const place = () => {
    if (list.hidden) return;
    const r = input.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
    const up = below < 220 && above > below;
    const room = Math.max(120, Math.min(320, up ? above : below));
    Object.assign(list.style, { left: r.left + 'px', width: r.width + 'px', maxHeight: room + 'px', top: up ? '' : (r.bottom + 2) + 'px', bottom: up ? (window.innerHeight - r.top + 2) + 'px' : '' });
  };
  const onMove = () => { if (!input.isConnected) { close(); return; } place(); };
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); window.removeEventListener('scroll', onMove, true); window.removeEventListener('resize', onMove); };
  const show = async () => {
    const q = input.value.trim();
    items = await search(q);
    mount(list, items.length ? items.map((it, i) => h('button', { type: 'button', class: 'list-group-item list-group-item-action', role: 'option', onmousedown: e => { e.preventDefault(); pick(i); } }, render(it)))
      : h('div', { class: 'list-group-item text-muted small' }, q ? 'No matches' : 'Start typing'));
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); active = -1;
    place();
    window.addEventListener('scroll', onMove, true); window.addEventListener('resize', onMove);
  };
  const pick = i => { const it = items[i]; if (!it) return; onPick(it, input); close(); };
  input.addEventListener('input', debounce(show, 200));
  input.addEventListener('focus', show);
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', e => {
    const btns = [...list.querySelectorAll('button')];
    if (e.key === 'ArrowDown') { active = Math.min(active + 1, btns.length - 1); btns[active]?.focus(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(active >= 0 ? active : 0); }
    else if (e.key === 'Escape') close();
  });
  list.addEventListener('keydown', e => {
    const btns = [...list.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { btns[Math.min(i + 1, btns.length - 1)]?.focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { (i <= 0 ? input : btns[i - 1]).focus(); e.preventDefault(); }
    if (e.key === 'Escape') { close(); input.focus(); }
  });
  const wrap = h('div', { class: 'mb-3 position-relative' },
    label ? h('label', { class: 'form-label', for: id }, label, required ? h('span', { class: 'text-danger ms-1' }, '*') : null) : null,
    input, list, help ? h('div', { class: 'form-text' }, help) : null);
  wrap.input = input;
  return wrap;
}

/* ------------------------------------------------------------------ badges & cells */
const BADGE = {
  OK: 'success', Completed: 'success', Approved: 'success', Received: 'success', Active: 'success', Posted: 'success', Matched: 'success', Reviewed: 'success', Refunded: 'success', COMMITTED: 'success', Closed: 'secondary', Open: 'primary',
  LOW: 'warning', Pending: 'warning', Submitted: 'warning', Returned: 'danger', Replaced: 'secondary', PartiallyReceived: 'warning', AwaitingApproval: 'warning', Ordered: 'info', PartPaid: 'warning', WARN: 'warning',
  OUT: 'danger', Rejected: 'danger', Suspended: 'danger', Disabled: 'danger', FAIL: 'danger', Revoked: 'secondary', Expired: 'secondary', Cancelled: 'secondary', Inactive: 'secondary'
};
const BADGE_LABEL = { Submitted: 'Waiting for CEO', Returned: 'Sent back', OK: 'In stock', LOW: 'Low stock', OUT: 'Out of stock', PartiallyReceived: 'Part received', AwaitingApproval: 'Awaiting approval', PartPaid: 'Part paid' };
export function badge(status) {
  return h('span', { class: `badge rounded-pill text-bg-${BADGE[status] || 'secondary'}` }, BADGE_LABEL[status] || words(status));
}

export function cell(type, v, row) {
  switch (type) {
    case 'money': return money(v);
    case 'date': return fmtDate(v);
    case 'datetime': return fmtDateTime(v);
    case 'number': return num(v);
    case 'pct': return pct(v);
    case 'badge': return badge(v);
    case 'method': return { CASH: 'Cash', BANK: 'Bank', MOBILE_MONEY: 'Mobile money' }[v] || words(v);
    default: return v === null || v === undefined ? '' : String(v);
  }
}

/* ------------------------------------------------------------------ data table */
/**
 * dataTable({ columns:[{key,label,type,render,sortable,align,hideSm}], load: async(params)=>({items,total}),
 *             filters:[field nodes], search: true, pageSize, empty:{title,hint}, rowActions:(row)=>nodes, onRow })
 */
export function dataTable(o) {
  const state = { page: 1, pageSize: o.pageSize || 25, q: '', sort: null, dir: 1, extra: {} };
  const wrap = h('div', { class: 'data-table' });
  const tools = h('div', { class: 'd-flex flex-wrap gap-2 align-items-end mb-3 table-tools' });
  const body = h('div');
  if (o.search !== false) {
    const s = h('input', { class: 'form-control', type: 'search', placeholder: o.searchPlaceholder || 'Search…', 'aria-label': 'Search' });
    s.addEventListener('input', debounce(() => { state.q = s.value.trim(); state.page = 1; refresh(); }, 300));
    tools.appendChild(h('div', { class: 'flex-grow-1 search-box' }, h('div', { class: 'input-group' }, h('span', { class: 'input-group-text' }, icon('search')), s)));
  }
  (o.filters || []).forEach(f => {
    tools.appendChild(f.node);
    f.node.addEventListener('change', () => { state.extra[f.name] = f.get(); state.page = 1; refresh(); });
    state.extra[f.name] = f.get();
  });
  if (o.toolbar) tools.appendChild(o.toolbar);
  wrap.append(tools, body);
  let lastRows = [];

  async function refresh(quiet) {
    if (quiet !== true) mount(body, spinner());
    let res;
    try { res = await o.load(Object.assign({ page: state.page, pageSize: state.pageSize, q: state.q }, state.extra)); }
    catch (e) { if (quiet === true) return; mount(body, alertBox(errorText(e), 'danger', h('div', null, h('button', { class: 'btn btn-sm btn-outline-danger mt-2', onclick: refresh }, 'Try again')))); return; }
    let rows = (res.items || []).slice();
    if (state.sort) rows.sort((a, b) => { const x = a[state.sort], y = b[state.sort]; return (x > y ? 1 : x < y ? -1 : 0) * state.dir; });
    lastRows = rows;
    if (!rows.length) { mount(body, emptyState(o.empty?.title || 'Nothing to show', o.empty?.hint, o.empty?.action)); return; }
    const head = h('tr', null, o.columns.map(c => {
      const th = h('th', { scope: 'col', class: [c.align === 'end' ? 'text-end' : '', c.hideSm ? 'd-none d-md-table-cell' : ''].join(' ') });
      if (c.sortable !== false && c.key) {
        th.appendChild(h('button', { class: 'btn btn-link p-0 sort-btn', onclick: () => { state.dir = state.sort === c.key ? -state.dir : 1; state.sort = c.key; refresh(); }, 'aria-label': 'Sort by ' + c.label },
          c.label, state.sort === c.key ? icon(state.dir > 0 ? 'caret-up-fill' : 'caret-down-fill', 'ms-1') : null));
      } else th.textContent = c.label || '';
      return th;
    }), o.rowActions ? h('th', { class: 'text-end' }, h('span', { class: 'visually-hidden' }, 'Actions')) : null);
    const tbody = h('tbody', null, rows.map(r => h('tr', { class: o.onRow ? 'clickable' : null, onclick: o.onRow ? (e) => { if (!e.target.closest('button,a,input')) o.onRow(r); } : null, tabindex: o.onRow ? '0' : null, onkeydown: o.onRow ? (e) => { if (e.key === 'Enter') o.onRow(r); } : null },
      o.columns.map(c => h('td', { class: [c.align === 'end' ? 'text-end' : '', c.hideSm ? 'd-none d-md-table-cell' : '', c.type === 'money' || c.type === 'number' ? 'tabular' : ''].join(' '), 'data-label': c.label }, c.render ? c.render(r) : cell(c.type, r[c.key], r))),
      o.rowActions ? h('td', { class: 'text-end text-nowrap' }, o.rowActions(r)) : null)));
    const pages = Math.max(1, Math.ceil((res.total || rows.length) / state.pageSize));
    mount(body,
      h('div', { class: 'table-responsive' }, h('table', { class: 'table table-hover align-middle mb-2' }, h('thead', null, head), tbody)),
      h('div', { class: 'd-flex justify-content-between align-items-center small text-muted flex-wrap gap-2' },
        h('span', null, `${num(res.total ?? rows.length)} result${(res.total ?? rows.length) === 1 ? '' : 's'}`),
        pages > 1 ? h('nav', { 'aria-label': 'Pages' }, h('ul', { class: 'pagination pagination-sm mb-0' },
          h('li', { class: 'page-item' + (state.page <= 1 ? ' disabled' : '') }, h('button', { class: 'page-link', onclick: () => { state.page--; refresh(); } }, 'Previous')),
          h('li', { class: 'page-item disabled' }, h('span', { class: 'page-link' }, `Page ${state.page} of ${pages}`)),
          h('li', { class: 'page-item' + (state.page >= pages ? ' disabled' : '') }, h('button', { class: 'page-link', onclick: () => { state.page++; refresh(); } }, 'Next')))) : null),
      o.footer ? o.footer(res) : null);
  }
  wrap.refresh = refresh;
  wrap.rows = () => lastRows;
  refresh();
  // Live update: reload quietly when data changes elsewhere, while this table is on screen.
  if (o.live !== false) {
    const off = onDataChange(() => {
      if (!wrap.isConnected) { off(); return; }
      if (!document.querySelector('.modal.show')) refresh(true);
    });
  }
  return wrap;
}

/** Filter helpers for dataTable */
export function selectFilter(name, label, options, value = '') {
  const sel = h('select', { class: 'form-select', 'aria-label': label }, options.map(o => h('option', { value: o.value, selected: o.value === value || null }, o.label)));
  return { name, node: h('div', { class: 'filter' }, h('label', { class: 'form-label small text-muted mb-1' }, label), sel), get: () => sel.value };
}
export function dateFilter(name, label, value = '') {
  const inp = h('input', { class: 'form-control', type: 'date', value, 'aria-label': label });
  return { name, node: h('div', { class: 'filter' }, h('label', { class: 'form-label small text-muted mb-1' }, label), inp), get: () => inp.value };
}

/* ------------------------------------------------------------------ misc */
export function card(title, body, { actions, cls = '' } = {}) {
  return h('section', { class: 'card shadow-sm ' + cls },
    title ? h('div', { class: 'card-header d-flex justify-content-between align-items-center gap-2 flex-wrap' }, h('h2', { class: 'h6 mb-0' }, title), actions || null) : null,
    h('div', { class: 'card-body' }, body));
}
export function stat(label, value, { iconName, tone = 'primary', hint, href } = {}) {
  const inner = h('div', { class: 'd-flex gap-3 align-items-center' },
    iconName ? h('div', { class: `stat-icon tone-${tone}` }, icon(iconName)) : null,
    h('div', null, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), hint ? h('div', { class: 'stat-hint' }, hint) : null));
  return href ? h('a', { class: 'card stat-card shadow-sm text-decoration-none', href }, h('div', { class: 'card-body' }, inner))
    : h('div', { class: 'card stat-card shadow-sm' }, h('div', { class: 'card-body' }, inner));
}
export function tabs(defs, initial) {
  const nav = h('ul', { class: 'nav nav-tabs mb-3', role: 'tablist' });
  const panel = h('div');
  const show = (id) => {
    nav.querySelectorAll('button').forEach(b => { const on = b.dataset.id === id; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    const d = defs.find(x => x.id === id) || defs[0];
    mount(panel, d.render());
    if (history.replaceState) history.replaceState(null, '', '#' + d.id);
  };
  defs.forEach(d => nav.appendChild(h('li', { class: 'nav-item', role: 'presentation' }, h('button', { class: 'nav-link', role: 'tab', 'data-id': d.id, onclick: () => show(d.id) }, d.icon ? icon(d.icon, 'me-1') : null, d.label, d.count ? h('span', { class: 'badge text-bg-warning ms-2' }, d.count) : null))));
  const start = (location.hash || '').slice(1);
  show(defs.some(d => d.id === start) ? start : (initial || defs[0].id));
  return h('div', null, nav, panel);
}

let chartLoading;
export function loadChart() {
  if (window.Chart) return Promise.resolve(window.Chart);
  chartLoading = chartLoading || new Promise((res, rej) => {
    const s = h('script', { src: new URL('../vendor/chart.umd.min.js', import.meta.url).href });
    s.onload = () => res(window.Chart); s.onerror = () => rej(new Error('chart')); document.head.appendChild(s);
  });
  return chartLoading;
}
export function chartColors() {
  const cs = getComputedStyle(document.documentElement);
  return { primary: cs.getPropertyValue('--bled-blue').trim() || '#1e6fff', accent: cs.getPropertyValue('--bled-cyan').trim() || '#11b5e4', grid: cs.getPropertyValue('--bled-border').trim() || '#e3e8ef', text: cs.getPropertyValue('--bled-muted').trim() || '#5b6b82', good: '#1a9e5b', bad: '#d64545' };
}
