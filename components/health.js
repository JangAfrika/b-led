// Health check list shared by the admin console and the system health page.
import { h, icon } from '../js/ui.js';

const LOOK = { OK: ['check-circle-fill', 'success', 'Healthy'], WARN: ['exclamation-triangle-fill', 'warning', 'Needs attention'], FAIL: ['x-octagon-fill', 'danger', 'Not working'] };

export function healthList(checks) {
  return h('ul', { class: 'list-group list-group-flush' }, checks.map(c => {
    const [ic, tone, label] = LOOK[c.status] || LOOK.WARN;
    return h('li', { class: 'list-group-item d-flex gap-3 align-items-start px-0' },
      icon(ic, `text-${tone} fs-5`),
      h('div', { class: 'flex-grow-1' }, h('div', { class: 'fw-semibold' }, c.name), h('div', { class: 'small text-muted' }, c.detail)),
      h('span', { class: `badge text-bg-${tone}` }, label));
  }));
}
