import { boot } from '../layout.js';
import { h, icon, mount, card, alertBox, errorText, spinner, submit, toast } from '../ui.js';
import { call } from '../api.js';
import { fmtDateTime, words, METHOD_LABEL } from '../utilities.js';

const GROUPS = [
  ['BUSINESS', 'Business and financial policy', 'Owned by the CEO. Administrators may propose changes for CEO approval.'],
  ['TECHNICAL', 'Technical settings', 'Owned by the System Administrator.'],
  ['LOCKED', 'Fixed settings', 'These protect historical records and cannot be changed in the app.']
];
const LABELS = { SESSION_IDLE_MINUTES: 'Idle sign-out (minutes)', TAX_RATE_PERCENT: 'Sales tax rate (%)', MAX_STAFF_DISCOUNT_PERCENT: 'Largest staff discount (%)', TARGET_GROSS_MARGIN_PERCENT: 'Target gross margin (%)', LOW_MARGIN_ALERT_PERCENT: 'Low margin alert (%)', SAFETY_STOCK_DAYS: 'Safety stock (days)' };

boot({ page: 'settings', title: 'Settings', any: ['settings.technical', 'settings.business'] }, async (main) => {
  const box = h('div', null, spinner());
  mount(main, box);
  async function load() {
    let list;
    try { list = await call('settings.get'); } catch (e) { mount(box, alertBox(errorText(e))); return; }
    mount(box, GROUPS.map(([owner, title, hint]) => {
      const items = list.filter(s => s.owner === owner);
      if (!items.length) return null;
      return card(title, h('div', null, h('p', { class: 'small text-muted' }, hint), h('div', { class: 'settings-list' }, items.map(row))), { cls: 'mb-3' });
    }));
  }

  function input(s) {
    const r = s.rule || {}, id = 'set-' + s.key;
    if (!s.editable) return h('div', { class: 'form-control-plaintext fw-semibold', id }, display(s));
    if (r.type === 'bool') return h('select', { class: 'form-select', id }, h('option', { value: 'true', selected: s.value === 'true' || null }, 'Yes'), h('option', { value: 'false', selected: s.value !== 'true' || null }, 'No'));
    if (r.type === 'enum') return h('select', { class: 'form-select', id }, r.values.map(v => h('option', { value: v, selected: v === s.value || null }, words(v))));
    if (r.type === 'list') {
      const on = new Set(String(s.value).split(','));
      const wrap = h('div', { id, class: 'd-flex flex-wrap gap-3 pt-1' }, r.values.map(v => h('label', { class: 'form-check' }, h('input', { class: 'form-check-input', type: 'checkbox', value: v, checked: on.has(v) || null }), h('span', { class: 'form-check-label' }, METHOD_LABEL[v] || words(v)))));
      wrap.getValue = () => [...wrap.querySelectorAll('input:checked')].map(i => i.value).join(',');
      return wrap;
    }
    if (r.type === 'int' || r.type === 'number') return h('input', { class: 'form-control', id, type: 'number', min: r.min, max: r.max, step: r.type === 'int' ? 1 : 'any', value: s.value });
    return h('input', { class: 'form-control', id, type: 'text', maxlength: r.max || 100, value: s.value });
  }

  function display(s) {
    if (s.value === 'true') return 'Yes';
    if (s.value === 'false') return 'No';
    if (s.key === 'PAYMENT_METHODS') return String(s.value).split(',').map(v => METHOD_LABEL[v] || v).join(', ');
    return s.value === '' ? '–' : s.value;
  }

  function row(s) {
    const inp = input(s);
    const btn = s.editable ? h('button', { class: 'btn btn-outline-primary', type: 'button' }, s.needsApproval ? 'Propose' : 'Save') : null;
    if (btn) btn.addEventListener('click', async () => {
      const value = inp.getValue ? inp.getValue() : inp.value;
      if (String(value) === String(s.value)) { toast('No change to save.', 'info'); return; }
      const res = await submit(btn, 'settings.update', { key: s.key, value }, { onError: e => toast(errorText(e), 'danger') });
      if (res) { toast(res.message || 'Setting saved.', res.status === 'Pending' ? 'warning' : 'success'); load(); }
    });
    return h('div', { class: 'row g-2 align-items-start py-2 border-bottom' },
      h('div', { class: 'col-md-5' }, h('label', { class: 'form-label mb-0 fw-semibold', for: 'set-' + s.key }, LABELS[s.key] || words(s.key)), h('div', { class: 'small text-muted' }, s.description),
        s.pendingValue !== undefined ? h('div', { class: 'small mt-1' }, h('span', { class: 'badge text-bg-warning' }, 'Waiting for CEO'), ` proposed: ${s.pendingValue}`) : null),
      h('div', { class: 'col-md-5' }, inp, s.updatedAt ? h('div', { class: 'small text-muted mt-1' }, `Changed ${fmtDateTime(s.updatedAt)}`) : null),
      h('div', { class: 'col-md-2 text-md-end' }, btn || (s.owner === 'LOCKED' ? h('span', { class: 'small text-muted' }, icon('lock', 'me-1'), 'Fixed') : null)));
  }
  load();
});
