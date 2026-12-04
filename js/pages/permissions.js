import { boot } from '../layout.js';
import { h, icon, mount, card, alertBox, errorText, spinner, toast, confirmDialog } from '../ui.js';
import { call } from '../api.js';
import { uuid } from '../utilities.js';

const PROTECTED = { SYSTEM_ADMIN: ['users.manage', 'roles.manage'] };

boot({ page: 'permissions', title: 'Permissions', any: ['roles.manage'] }, async (main, me) => {
  const box = h('div', null, spinner());
  let selected = decodeURIComponent((location.hash || '').slice(1));
  mount(main, h('p', { class: 'text-muted' }, 'Tick a permission to give it to the role. Sensitive business permissions (marked with a shield) only take effect after the CEO approves. Everyone with the role is signed out after a change so the new access applies at once.'), box);

  async function load() {
    let data;
    try { data = await call('admin.roles.list'); } catch (e) { mount(box, alertBox(errorText(e))); return; }
    const roles = data.roles;
    if (!roles.some(r => r.RoleID === selected)) selected = (roles.find(r => r.RoleID !== me.roleId) || roles[0]).RoleID;
    const role = roles.find(r => r.RoleID === selected);
    const pending = new Set(data.pendingGrants.filter(g => g.TargetID === role.RoleID).map(g => JSON.parse(g.Payload || '{}').permission));
    const own = role.RoleID === me.roleId;
    const picker = h('div', { class: 'nav nav-pills flex-wrap gap-1 mb-3' }, roles.map(r => h('button', { class: 'nav-link' + (r.RoleID === selected ? ' active' : ''), onclick: () => { selected = r.RoleID; history.replaceState(null, '', '#' + r.RoleID); load(); } }, r.RoleName)));
    const groups = { ADMIN: [], BUSINESS: [] };
    data.permissions.forEach(p => (groups[p.Domain] || (groups[p.Domain] = [])).push(p));
    const section = (domain, title) => {
      const perms = groups[domain] || [];
      const wrong = role.Domain !== domain;
      return card(title, h('div', null,
        wrong ? h('p', { class: 'small text-muted' }, icon('slash-circle', 'me-1'), `Separation of duties: ${domain === 'ADMIN' ? 'technical' : 'business'} permissions cannot be given to a ${role.Domain === 'ADMIN' ? 'technical' : 'business'} role.`) : null,
        h('ul', { class: 'list-unstyled mb-0 perm-list' }, perms.map(p => {
          const has = role.permissions.includes(p.PermissionCode);
          const isPending = pending.has(p.PermissionCode);
          const locked = own || wrong || (has && (PROTECTED[role.RoleID] || []).includes(p.PermissionCode));
          const id = 'p-' + p.PermissionCode.replace(/\W/g, '_');
          const cb = h('input', { class: 'form-check-input', type: 'checkbox', id, checked: has || null, disabled: locked || isPending || null });
          cb.addEventListener('change', () => toggle(role, p, cb));
          return h('li', { class: 'form-check py-1' }, cb,
            h('label', { class: 'form-check-label', for: id }, p.Description, p.IsSensitive === 'true' ? icon('shield-fill-exclamation', 'ms-1 text-warning') : null,
              h('code', { class: 'small text-muted ms-2' }, p.PermissionCode),
              isPending ? h('span', { class: 'badge text-bg-warning ms-2' }, 'Waiting for CEO approval') : null));
        }))), { cls: 'mb-3' });
    };
    mount(box, picker,
      own ? alertBox('This is your own role. Another administrator must change its permissions.', 'info') : null,
      h('div', { class: 'row g-3' }, h('div', { class: 'col-lg-6' }, section('BUSINESS', 'Business permissions')), h('div', { class: 'col-lg-6' }, section('ADMIN', 'Technical permissions'))));
  }

  async function toggle(role, p, cb) {
    const grant = cb.checked;
    if (!await confirmDialog({ title: grant ? 'Give this permission?' : 'Remove this permission?', body: `${p.Description} — ${role.RoleName}. Everyone with this role will be signed out.`, confirmText: grant ? 'Give permission' : 'Remove', danger: !grant })) { cb.checked = !grant; return; }
    cb.disabled = true;
    try {
      const r = await call(grant ? 'admin.permissions.assign' : 'admin.permissions.revoke', { roleId: role.RoleID, permission: p.PermissionCode }, { requestId: uuid() });
      toast(r.message || (r.status === 'Pending' ? 'Sent to the CEO for approval.' : grant ? 'Permission given.' : 'Permission removed.'), r.status === 'Pending' ? 'warning' : 'success');
    } catch (e) { toast(errorText(e), 'danger'); }
    load();
  }

  load();
});
