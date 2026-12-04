// Change-password form, used at the first password sign-in and from the account menu.
import { h, icon, mount, alertBox, errorText } from '../js/ui.js';
import { changePassword } from '../js/auth.js';
import { uuid } from '../js/utilities.js';

export const PASSWORD_MIN = 6;
export const PASSWORD_RULE = 'At least 6 characters, with letters and numbers.';

export function passwordInput(id, label, autocomplete, help) {
  const input = h('input', { class: 'form-control', type: 'password', id, name: id, autocomplete, required: true, maxlength: 200 });
  const toggle = h('button', { class: 'btn btn-outline-secondary', type: 'button', 'aria-label': 'Show password', onclick: () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    mount(toggle, icon(show ? 'eye-slash' : 'eye'));
  } }, icon('eye'));
  const wrap = h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: id }, label), h('div', { class: 'input-group' }, input, toggle), help ? h('div', { class: 'form-text' }, help) : null);
  wrap.input = input;
  return wrap;
}

/** needCurrent: ask for the current password (false only when the account has none yet). */
export function passwordForm({ needCurrent = true, submitText = 'Save new password', onDone }) {
  const cur = needCurrent ? passwordInput('pw-current', 'Current password', 'current-password', 'For a first sign-in, this is the temporary password you were given.') : null;
  const next = passwordInput('pw-new', 'New password', 'new-password', PASSWORD_RULE);
  const again = passwordInput('pw-again', 'Type the new password again', 'new-password');
  const msg = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn btn-primary w-100', type: 'submit' }, submitText);
  let requestId = null;
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    mount(msg, null);
    const pw = next.input.value;
    if (pw.length < PASSWORD_MIN || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) { mount(msg, alertBox('The new password needs ' + PASSWORD_RULE.toLowerCase(), 'warning')); next.input.focus(); return; }
    if (pw !== again.input.value) { mount(msg, alertBox('The two new passwords are not the same.', 'warning')); again.input.focus(); return; }
    btn.disabled = true;
    requestId = requestId || uuid();
    try {
      const me = await changePassword(cur ? cur.input.value : '', pw, requestId);
      requestId = null;
      onDone && onDone(me);
    } catch (err) {
      if (!['NETWORK', 'TIMEOUT', 'UNCONFIRMED'].includes(err.code)) requestId = null;
      mount(msg, alertBox(errorText(err)));
    } finally { btn.disabled = false; }
  } }, cur, next, again, msg, btn);
  return form;
}
