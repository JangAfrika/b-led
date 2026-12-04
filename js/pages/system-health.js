import { boot, pageHeader } from '../layout.js';
import { h, icon, mount, card, alertBox, errorText, spinner } from '../ui.js';
import { call } from '../api.js';
import { fmtDateTime } from '../utilities.js';
import { healthList } from '../../components/health.js';

boot({ page: 'system-health', title: 'System health', any: ['system.health'] }, async (main) => {
  const box = h('div', null, spinner('Running checks…'));
  const again = h('button', { class: 'btn btn-outline-primary', onclick: () => load() }, icon('arrow-clockwise', 'me-1'), 'Check again');
  async function load() {
    mount(box, spinner('Running checks…'));
    try {
      const [r, versions] = await Promise.all([call('admin.system.health'), call('admin.versions.list')]);
      const bad = r.checks.filter(c => c.status !== 'OK').length;
      mount(box,
        bad ? alertBox(`${bad} check${bad === 1 ? '' : 's'} need${bad === 1 ? 's' : ''} attention. The details say what to do.`, 'warning') : alertBox('Everything is working.', 'success'),
        h('div', { class: 'row g-3' },
          h('div', { class: 'col-lg-7' }, card(`Checks · ${fmtDateTime(r.checkedAt)}`, healthList(r.checks))),
          h('div', { class: 'col-lg-5' }, card('Versions', versions.length ? h('ul', { class: 'list-unstyled mb-0 small' }, versions.slice(0, 8).map(v => h('li', { class: 'mb-2' },
            h('strong', null, v.VersionNumber), v.Status === 'Current' ? h('span', { class: 'badge text-bg-success ms-2' }, 'Current') : null,
            h('div', { class: 'text-muted' }, `${fmtDateTime(v.ReleaseDate)} · ${v.Description || ''}`)))) : h('p', { class: 'small text-muted mb-0' }, `Running ${r.version}. Record each deployment with recordVersion() from the editor.`)))));
    } catch (e) { mount(box, alertBox(errorText(e))); }
  }
  mount(main, pageHeader('Technical checks only. No sales or financial data is shown here.', again), box);
  load();
});
