import { boot, pageHeader } from '../layout.js';
import { h, icon, mount, card, field, readForm, submit, modal, alertBox, errorText, spinner } from '../ui.js';
import { call } from '../api.js';
import { onDataChange } from '../live.js';

boot({ page: 'roles', title: 'Roles', any: ['roles.manage'] }, async (main) => {
  const box = h('div', null, spinner());
  async function load() {
    try {
      const { roles } = await call('admin.roles.list');
      mount(box, h('div', { class: 'row g-3' }, roles.map(r => h('div', { class: 'col-md-6 col-xl-4' }, card(null, h('div', null,
        h('div', { class: 'd-flex justify-content-between align-items-start gap-2' },
          h('div', null, h('h2', { class: 'h6 mb-1' }, r.RoleName), h('code', { class: 'small' }, r.RoleID)),
          h('span', { class: `badge ${r.Domain === 'ADMIN' ? 'text-bg-dark' : 'text-bg-primary'}` }, r.Domain === 'ADMIN' ? 'Technical' : 'Business')),
        h('p', { class: 'small text-muted my-2' }, r.Description || 'No description'),
        h('div', { class: 'd-flex justify-content-between align-items-center small' },
          h('span', null, icon('people', 'me-1'), `${r.userCount} active user${r.userCount === 1 ? '' : 's'} · ${r.permissions.length} permission${r.permissions.length === 1 ? '' : 's'}`),
          h('div', { class: 'd-flex gap-1' },
            h('a', { class: 'btn btn-sm btn-outline-secondary', href: `permissions.html#${encodeURIComponent(r.RoleID)}` }, 'Permissions'),
            h('button', { class: 'btn btn-sm btn-outline-primary', onclick: () => editDialog(r) }, 'Edit'))),
        r.IsBuiltIn === 'true' ? h('div', { class: 'small text-muted mt-2' }, icon('lock', 'me-1'), 'Built-in role: the name is fixed.') : null))))));
    } catch (e) { mount(box, alertBox(errorText(e))); }
  }

  function dialog({ title, form, action, data, success }) {
    const err = h('div'), btn = h('button', { class: 'btn btn-primary' }, 'Save');
    const m = modal({ title, body: h('div', null, form, err), footer: [btn] });
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(form);
      if (!ok) return;
      if (await submit(btn, action, Object.assign({}, data, values), { success, onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); load(); }
    });
  }

  function editDialog(r) {
    const builtIn = r.IsBuiltIn === 'true';
    dialog({ title: `Edit ${r.RoleName}`, action: 'admin.roles.update', data: { roleId: r.RoleID }, success: 'Role updated.',
      form: h('form', null, builtIn ? null : field({ label: 'Role name', name: 'roleName', required: true, max: 60, value: r.RoleName }),
        field({ label: 'Description', name: 'description', type: 'textarea', max: 300, value: r.Description })) });
  }

  function createDialog() {
    dialog({ title: 'New business role', action: 'admin.roles.create', success: 'Role created. Add its permissions next.',
      form: h('form', null,
        field({ label: 'Role name', name: 'roleName', required: true, max: 60, placeholder: 'For example: Cashier' }),
        field({ label: 'Role code', name: 'roleId', required: true, max: 40, placeholder: 'CASHIER', help: 'Capital letters, numbers and _ only. It cannot be changed later.' }),
        field({ label: 'Description', name: 'description', type: 'textarea', max: 300 })) });
  }

  mount(main, pageHeader('Each user has one role. Technical and business roles are kept separate.', h('button', { class: 'btn btn-primary', onclick: createDialog }, icon('plus-lg', 'me-1'), 'New role')), box);
  load();
  onDataChange(() => { if (!document.querySelector('.modal.show')) load(); });
});
