import { boot, pageHeader } from '../layout.js';
import { h, icon, mount, card, dataTable, selectFilter, field, readForm, submit, modal, alertBox, errorText, confirmDialog } from '../ui.js';
import { call } from '../api.js';
import { PASSWORD_RULE } from '../../components/password-form.js';

/** Readable random temporary password, made in this browser and never stored in plain text. */
function generatePassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint32Array(14));
  let s = '';
  for (let i = 0; i < 12; i++) s += chars[r[i] % chars.length];
  return s + '-' + (r[12] % 10) + chars[r[13] % 24];
}

function tempPasswordField(required) {
  const input = h('input', { class: 'form-control font-monospace', type: 'text', id: 'tmp-pw', name: 'temporaryPassword', required: required || null, autocomplete: 'off', maxlength: 200, spellcheck: 'false' });
  const gen = h('button', { class: 'btn btn-outline-secondary', type: 'button', onclick: () => { input.value = generatePassword(); input.select(); } }, icon('shuffle', 'me-1'), 'Generate');
  return h('div', { class: 'mb-3' },
    h('label', { class: 'form-label', for: 'tmp-pw' }, 'Temporary password', required ? h('span', { class: 'text-danger ms-1' }, '*') : h('span', { class: 'text-muted small ms-1' }, '(optional)')),
    h('div', { class: 'input-group' }, input, gen),
    h('div', { class: 'form-text' }, `${PASSWORD_RULE} Give it to the person privately. They must choose their own password at the first sign-in.${required ? '' : ' Leave empty for Google sign-in only.'}`),
    h('div', { class: 'invalid-feedback' }));
}

function signInBadges(r) {
  return h('div', { class: 'd-flex flex-wrap gap-1' },
    h('span', { class: 'badge text-bg-light' }, icon('google', 'me-1'), 'Google'),
    r.HasPassword ? h('span', { class: 'badge text-bg-light' }, icon('key', 'me-1'), r.MustChangePassword ? 'Temporary password' : 'Password') : null,
    r.Locked ? h('span', { class: 'badge text-bg-danger' }, icon('lock-fill', 'me-1'), 'Locked') : null);
}

boot({ page: 'users', title: 'Users', any: ['users.manage'] }, async (main, me) => {
  const { roles } = await call('admin.roles.list');
  const roleOpts = roles.map(r => ({ value: r.RoleID, label: r.RoleName }));
  const table = dataTable({
    searchPlaceholder: 'Search name or email…',
    filters: [selectFilter('status', 'Status', [{ value: '', label: 'All' }, { value: 'Active', label: 'Active' }, { value: 'Suspended', label: 'Suspended' }, { value: 'Disabled', label: 'Disabled' }]),
      selectFilter('roleId', 'Role', [{ value: '', label: 'All roles' }].concat(roleOpts))],
    load: p => call('admin.users.list', p),
    columns: [
      { key: 'FullName', label: 'Name', render: r => h('div', null, r.FullName, r.UserID === me.userId ? h('span', { class: 'badge text-bg-light ms-2' }, 'You') : null, h('div', { class: 'small text-muted' }, r.Email)) },
      { key: 'RoleName', label: 'Role' },
      { key: 'Status', label: 'Status', type: 'badge' },
      { key: 'HasPassword', label: 'Sign-in', sortable: false, hideSm: true, render: signInBadges },
      { key: 'LastLoginAt', label: 'Last sign-in', type: 'datetime', hideSm: true }],
    rowActions: r => r.UserID === me.userId ? null : [
      h('button', { class: 'btn btn-sm btn-outline-primary me-1', onclick: () => editDialog(r) }, icon('pencil'), h('span', { class: 'visually-hidden' }, 'Edit')),
      h('button', { class: 'btn btn-sm btn-outline-secondary me-1', onclick: () => passwordDialog(r), title: 'Password' }, icon('key'), h('span', { class: 'visually-hidden' }, 'Password')),
      r.Status === 'Active'
        ? h('button', { class: 'btn btn-sm btn-outline-danger', onclick: () => setStatus(r, 'Suspended') }, 'Suspend')
        : h('button', { class: 'btn btn-sm btn-outline-success', onclick: () => setStatus(r, 'Active') }, 'Reactivate'),
      h('button', { class: 'btn btn-sm btn-danger ms-1', onclick: () => deleteUser(r), title: 'Delete user' }, icon('trash'), h('span', { class: 'visually-hidden' }, 'Delete'))],
    empty: { title: 'No users match' }
  });

  function userForm(u) {
    return h('form', null,
      field({ label: 'Full name', name: 'fullName', required: true, max: 100, value: u?.FullName }),
      u ? h('div', { class: 'mb-3' }, h('div', { class: 'form-label' }, 'Google account email'), h('div', { class: 'form-control-plaintext' }, u.Email))
        : field({ label: 'Google account email', name: 'email', type: 'email', required: true, max: 120, help: 'Used to sign in, with Google (if it is a Google account) or with the password below.' }),
      field({ label: 'Role', name: 'roleId', type: 'select', required: true, options: roleOpts, value: u?.RoleID }),
      u ? null : tempPasswordField(false));
  }

  function createDialog() {
    const f = userForm(null), err = h('div');
    const btn = h('button', { class: 'btn btn-primary' }, 'Create user');
    const m = modal({ title: 'Add a user', body: h('div', null, f, err, h('p', { class: 'small text-muted mb-0' }, 'Only staff get accounts. Customers never have accounts.')), footer: [btn] });
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(f);
      if (!ok) return;
      if (await submit(btn, 'admin.users.create', values, { success: 'User created. They can now sign in.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); table.refresh(); }
    });
  }

  function editDialog(u) {
    const f = userForm(u), err = h('div');
    const btn = h('button', { class: 'btn btn-primary' }, 'Save changes');
    const m = modal({ title: `Edit ${u.FullName}`, body: h('div', null, f, err, h('p', { class: 'small text-muted mb-0' }, 'Changing the role signs the person out of all devices.')), footer: [btn] });
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(f);
      if (!ok) return;
      if (await submit(btn, 'admin.users.update', Object.assign({ userId: u.UserID, version: u.Version }, values), { success: 'User updated.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); table.refresh(); }
    });
  }

  function passwordDialog(u) {
    const f = h('form', null, tempPasswordField(true));
    const err = h('div');
    const btn = h('button', { class: 'btn btn-primary' }, u.HasPassword ? 'Reset password' : 'Set password');
    const remove = u.HasPassword ? h('button', { class: 'btn btn-outline-danger me-auto' }, 'Remove password sign-in') : null;
    const m = modal({ title: `Password for ${u.FullName}`, body: h('div', null,
      h('p', { class: 'text-muted' }, u.Locked ? 'This account is locked after too many wrong passwords. Setting a new temporary password unlocks it.' : 'Set a temporary password. The person is signed out everywhere and must choose a new password at the next sign-in.'),
      f, err), footer: [remove, btn] });
    btn.addEventListener('click', async () => {
      mount(err, null);
      const { values, ok } = readForm(f);
      if (!ok) return;
      if (await submit(btn, 'admin.users.setPassword', { userId: u.UserID, temporaryPassword: values.temporaryPassword }, { success: 'Temporary password set. Give it to the person privately.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); table.refresh(); }
    });
    if (remove) remove.addEventListener('click', async () => {
      if (await submit(remove, 'admin.users.setPassword', { userId: u.UserID, remove: true }, { success: 'Password sign-in removed. They can still sign in with Google.', onError: e => mount(err, alertBox(errorText(e))) })) { m.close(); table.refresh(); }
    });
  }

  async function setStatus(u, status) {
    const suspend = status !== 'Active';
    if (!await confirmDialog({ title: suspend ? `Suspend ${u.FullName}?` : `Reactivate ${u.FullName}?`, body: suspend ? 'They will be signed out at once and cannot sign in until reactivated. Their records stay.' : 'They will be able to sign in again.', confirmText: suspend ? 'Suspend' : 'Reactivate', danger: suspend })) return;
    if (await submit(h('button'), 'admin.users.suspend', { userId: u.UserID, status }, { success: suspend ? 'User suspended.' : 'User reactivated.' })) table.refresh();
  }

  async function deleteUser(u) {
    if (!await confirmDialog({ title: `Delete ${u.FullName}?`, body: `${u.Email} will be signed out at once, can never sign in again, and disappears from this list. Their past sales and records keep their name. The email address can be used for a new account. This cannot be undone.`, confirmText: 'Delete user', danger: true })) return;
    if (await submit(h('button'), 'admin.users.delete', { userId: u.UserID }, { success: 'User deleted.' })) table.refresh();
  }

  mount(main, pageHeader('Staff who can sign in to B-LED. There must always be at least one active administrator.',
    h('button', { class: 'btn btn-primary', onclick: createDialog }, icon('person-plus', 'me-1'), 'Add user')), card(null, table));
});
