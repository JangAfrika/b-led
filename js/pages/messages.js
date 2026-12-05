// v1.7 Messages: one inbox for direct messages, groups and announcements.
// Bubbles show the sender's name (small, at the top) and the date and time (at the bottom). Tapping your own message
// within 10 minutes of sending shows small Edit and Delete buttons. Edit puts the text back in the box; Cancel stops it.
import { boot, refreshMessageBadge } from '../layout.js';
import { h, icon, mount, alertBox, errorText, spinner, modal, confirmDialog, toast } from '../ui.js';
import { call } from '../api.js';
import { fmtDate, fmtDateTime, uuid } from '../utilities.js';
import { onMessageChange, notifyMessageChange } from '../live.js';

const KIND_ICON = { DIRECT: 'person-circle', GROUP: 'people-fill', ANNOUNCEMENT: 'megaphone-fill' };

boot({ page: 'messages', title: 'Messages' }, async (main) => {
  main.classList.add('content-chat');
  const listPane = h('section', { class: 'chat-list', 'aria-label': 'Conversations' });
  const threadPane = h('section', { class: 'chat-thread', 'aria-label': 'Conversation' });
  const wrap = h('div', { class: 'chat-wrap' }, listPane, threadPane);
  mount(main, wrap);

  let inbox = { items: [] }, people = null, current = null, thread = null, editing = null, clockSkew = 0;
  const listBody = h('div', { class: 'chat-list-body' }, spinner());
  const newBtn = h('div', { class: 'dropdown' },
    h('button', { class: 'btn btn-primary btn-sm dropdown-toggle', 'data-bs-toggle': 'dropdown', 'aria-expanded': 'false' }, icon('pencil-square', 'me-1'), 'New'),
    h('ul', { class: 'dropdown-menu dropdown-menu-end' },
      h('li', null, h('button', { class: 'dropdown-item', onclick: newDirect }, icon('person', 'me-2'), 'Message a person')),
      h('li', null, h('button', { class: 'dropdown-item', onclick: newGroup }, icon('people', 'me-2'), 'New group'))));
  mount(listPane, h('div', { class: 'chat-list-head' }, h('h2', { class: 'h6 mb-0' }, 'Inbox'), newBtn), listBody);
  mount(threadPane, h('div', { class: 'chat-empty' }, icon('chat-dots', 'fs-1 text-muted'), h('p', { class: 'text-muted mt-2' }, 'Choose a conversation, or start a new one.')));

  async function getPeople() { if (!people) people = (await call('messages.people', {})).items; return people; }

  async function loadInbox(quiet) {
    try { inbox = await call('messages.inbox', {}); }
    catch (e) { if (!quiet) mount(listBody, alertBox(errorText(e))); return; }
    renderInbox();
  }

  function renderInbox() {
    if (!inbox.items.length) { mount(listBody, h('p', { class: 'text-muted small p-3' }, 'No conversations yet.')); return; }
    mount(listBody, h('ul', { class: 'list-unstyled mb-0' }, inbox.items.map(i => h('li', null,
      h('button', { class: 'chat-item' + (current && current.id === i.id ? ' active' : '') + (i.unread ? ' unread' : ''), onclick: () => openConversation({ id: i.id }) },
        h('span', { class: 'chat-avatar kind-' + i.type.toLowerCase() }, icon(KIND_ICON[i.type])),
        h('span', { class: 'chat-item-main' },
          h('span', { class: 'chat-item-top' }, h('span', { class: 'chat-item-title' }, i.title), h('span', { class: 'chat-item-time' }, shortTime(i.lastAt))),
          h('span', { class: 'chat-item-bottom' }, h('span', { class: 'chat-item-text' }, i.lastText ? (i.type !== 'DIRECT' || i.lastSender === 'You' ? i.lastSender + ': ' : '') + i.lastText : (i.type === 'GROUP' ? `${i.memberCount} members` : 'No messages yet')),
            i.unread ? h('span', { class: 'badge rounded-pill text-bg-primary' }, i.unread) : null)))))));
  }

  /** target: { id } for an existing conversation, or { toUserId, title } for a new direct message. */
  async function openConversation(target, quiet) {
    if (!quiet) { editing = null; }
    if (target.toUserId) {
      const existing = inbox.items.find(i => i.type === 'DIRECT' && i.otherUserId === target.toUserId);
      if (existing) target = { id: existing.id };
    }
    current = target;
    wrap.classList.add('show-thread');
    renderInbox();
    if (target.toUserId) { thread = { type: 'DIRECT', title: target.title, members: [], messages: [], isCreator: false }; renderThread(true); return; }
    if (!quiet) mount(threadPane, spinner());
    let t;
    try { t = await call('messages.thread', { conversationId: target.id }); }
    catch (e) { if (!quiet) mount(threadPane, alertBox(errorText(e))); if (e.code === 'NOT_FOUND') { current = null; loadInbox(true); } return; }
    if (!current || current.id !== target.id) return;
    clockSkew = new Date(t.serverTime).getTime() - Date.now();
    const atBottom = !quiet || isAtBottom();
    const changed = !thread || thread.id !== t.id || JSON.stringify(thread.messages) !== JSON.stringify(t.messages) || thread.title !== t.title || thread.members.length !== t.members.length;
    thread = t;
    if (changed || !quiet) renderThread(atBottom);
    try { history.replaceState(null, '', '#c=' + t.id); } catch { /* ignore */ }
    const item = inbox.items.find(i => i.id === t.id);
    if (item && item.unread && document.visibilityState === 'visible') {
      try { await call('messages.markRead', { conversationId: t.id }); item.unread = 0; renderInbox(); refreshMessageBadge(); } catch { /* try next time */ }
    }
  }

  let scroller, composer, editBar;
  function isAtBottom() { return !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60; }

  function renderThread(scrollDown) {
    const t = thread;
    const keepText = composer ? composer.value : '';
    const prevTop = scroller && scroller.isConnected ? scroller.scrollTop : 0;
    const showNames = t.type !== 'DIRECT';
    const head = h('div', { class: 'chat-thread-head' },
      h('button', { class: 'btn btn-light btn-sm d-md-none', 'aria-label': 'Back to inbox', onclick: () => { wrap.classList.remove('show-thread'); current = null; renderInbox(); } }, icon('arrow-left')),
      h('span', { class: 'chat-avatar kind-' + t.type.toLowerCase() }, icon(KIND_ICON[t.type])),
      h('div', { class: 'min-w-0 flex-grow-1' }, h('div', { class: 'fw-semibold text-truncate' }, t.title),
        h('div', { class: 'small text-muted text-truncate' }, t.type === 'GROUP' ? t.members.map(m => m.name).join(', ') : t.type === 'ANNOUNCEMENT' ? 'Everyone in B-LED reads these' : 'Direct message')),
      t.type === 'GROUP' && t.isCreator ? h('button', { class: 'btn btn-outline-secondary btn-sm', onclick: manageGroup }, icon('gear', 'me-1'), h('span', { class: 'd-none d-sm-inline' }, 'Manage group')) : null);
    scroller = h('div', { class: 'chat-messages', onclick: (e) => { if (!e.target.closest('.bubble-wrap')) hideActions(); } });
    let lastDay = '';
    if (t.more) scroller.appendChild(h('div', { class: 'chat-day' }, 'Older messages are not shown'));
    if (!t.messages.length) scroller.appendChild(h('div', { class: 'chat-empty' }, h('p', { class: 'text-muted' }, t.type === 'ANNOUNCEMENT' ? 'No announcements yet.' : 'Say hello.')));
    t.messages.forEach(m => {
      const day = fmtDate(m.sentAt);
      if (day !== lastDay) { scroller.appendChild(h('div', { class: 'chat-day' }, day)); lastDay = day; }
      scroller.appendChild(bubble(m, showNames));
    });
    composer = h('textarea', { class: 'form-control chat-input', rows: 1, maxlength: 2000, placeholder: t.type === 'ANNOUNCEMENT' ? 'Write an announcement for everyone…' : 'Type a message…', 'aria-label': 'Message' });
    composer.value = keepText;
    composer.addEventListener('input', autoGrow);
    composer.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } if (e.key === 'Escape' && editing) cancelEdit(); });
    const sendBtn = h('button', { class: 'btn btn-primary chat-send', 'aria-label': 'Send', onclick: send }, icon('send-fill'));
    editBar = h('div', { class: 'chat-editbar', hidden: true });
    const compose = t.canPost === false
      ? h('div', { class: 'chat-compose small text-muted text-center' }, icon('megaphone', 'me-1'), 'Only the CEO and the administrator post announcements.')
      : h('div', { class: 'chat-compose' }, editBar, h('div', { class: 'd-flex gap-2 align-items-end' }, composer, sendBtn));
    mount(threadPane, head, scroller, compose);
    if (editing) showEditBar();
    autoGrow.call(composer);
    scroller.scrollTop = scrollDown ? scroller.scrollHeight : prevTop;
  }

  function autoGrow() { this.style.height = 'auto'; this.style.height = Math.min(this.scrollHeight, 160) + 'px'; }

  function canChange(m) { return m.mine && !m.deleted && m.editableUntil && Date.now() + clockSkew < new Date(m.editableUntil).getTime(); }

  function bubble(m, showNames) {
    const actions = h('div', { class: 'bubble-actions', hidden: true },
      h('button', { class: 'btn btn-light btn-sm', onclick: (e) => { e.stopPropagation(); startEdit(m); } }, icon('pencil', 'me-1'), 'Edit'),
      h('button', { class: 'btn btn-light btn-sm text-danger', onclick: (e) => { e.stopPropagation(); remove(m); } }, icon('trash', 'me-1'), 'Delete'));
    const b = h('div', { class: 'bubble' + (m.mine ? ' mine' : '') + (m.deleted ? ' deleted' : ''), tabindex: m.mine ? '0' : null },
      showNames ? h('div', { class: 'bubble-name' }, m.senderName) : null,
      h('div', { class: 'bubble-text' }, m.deleted ? h('em', null, icon('slash-circle', 'me-1'), 'This message was deleted') : m.body),
      h('div', { class: 'bubble-time' }, fmtDateTime(m.sentAt), m.editedAt && !m.deleted ? ' · edited' : ''));
    const w = h('div', { class: 'bubble-wrap' + (m.mine ? ' mine' : ''), 'data-id': m.id }, b, actions);
    const toggle = () => {
      const open = !actions.hidden;
      hideActions();
      if (open) return;
      if (!canChange(m)) { if (m.mine && !m.deleted) toast(`Messages can only be changed within ${thread.editMinutes} minutes of sending.`, 'warning'); return; }
      actions.hidden = false;
    };
    if (m.mine && !m.deleted) { b.addEventListener('click', toggle); b.addEventListener('keydown', (e) => { if (e.key === 'Enter') toggle(); }); }
    return w;
  }
  function hideActions() { threadPane.querySelectorAll('.bubble-actions').forEach(a => { a.hidden = true; }); }

  function startEdit(m) {
    hideActions();
    if (!canChange(m)) { toast(`Too late: messages can only be changed within ${thread.editMinutes} minutes.`, 'warning'); return; }
    editing = { id: m.id, original: m.body, draft: composer.value };
    composer.value = m.body;
    showEditBar();
    autoGrow.call(composer);
    composer.focus();
    composer.setSelectionRange(composer.value.length, composer.value.length);
  }
  function showEditBar() {
    mount(editBar, icon('pencil', 'me-2'), h('span', { class: 'flex-grow-1 small' }, h('strong', null, 'Editing your message. '), 'Change it and press send.'),
      h('button', { class: 'btn btn-sm btn-link', onclick: cancelEdit }, 'Cancel edit'));
    editBar.hidden = false;
  }
  function cancelEdit() {
    if (!editing) return;
    composer.value = editing.draft || '';
    editing = null;
    editBar.hidden = true;
    autoGrow.call(composer);
  }

  async function remove(m) {
    hideActions();
    if (!canChange(m)) { toast(`Too late: messages can only be deleted within ${thread.editMinutes} minutes.`, 'warning'); return; }
    if (!await confirmDialog({ title: 'Delete this message?', body: 'Everyone in the conversation will see "This message was deleted".', confirmText: 'Delete', danger: true })) return;
    try { await call('messages.delete', { messageId: m.id }, { requestId: uuid() }); if (editing && editing.id === m.id) cancelEdit(); notifyMessageChange(); }
    catch (e) { toast(errorText(e), 'danger'); }
  }

  let sending = false;
  async function send() {
    const body = composer.value.trim();
    if (!body || sending) return;
    sending = true;
    // Show the message at once (greyed "Sending…"); the real one replaces it when the server confirms.
    let pending = null;
    if (!editing) {
      pending = h('div', { class: 'bubble-wrap mine pending' }, h('div', { class: 'bubble mine' },
        thread && thread.type !== 'DIRECT' ? h('div', { class: 'bubble-name' }, 'You') : null,
        h('div', { class: 'bubble-text' }, body), h('div', { class: 'bubble-time' }, 'Sending…')));
      scroller.querySelector('.chat-empty')?.remove();
      scroller.appendChild(pending);
      scroller.scrollTop = scroller.scrollHeight;
      composer.value = '';
      autoGrow.call(composer);
    } else composer.disabled = true;
    try {
      if (editing) {
        await call('messages.edit', { messageId: editing.id, body }, { requestId: uuid() });
        editing = null; editBar.hidden = true;
        composer.value = '';
      } else if (current.toUserId) {
        const r = await call('messages.send', { toUserId: current.toUserId, body }, { requestId: uuid() });
        current = { id: r.conversationId };
        await loadInbox(true);
      } else {
        await call('messages.send', { conversationId: current.id, body }, { requestId: uuid() });
      }
      thread = null;
      await openConversation(current, true);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
      loadInbox(true);
    } catch (e) { if (pending) { pending.remove(); if (!composer.value) composer.value = body; } toast(errorText(e), 'danger'); }
    finally { sending = false; if (composer) { composer.disabled = false; composer.focus(); autoGrow.call(composer); } }
  }

  /* ------------------------------------------------------------ new conversations and group settings */
  function peoplePicker(list, { multi, selected = [] }) {
    const search = h('input', { class: 'form-control mb-2', type: 'search', placeholder: 'Search people…', 'aria-label': 'Search people' });
    const chosen = new Set(selected);
    const ul = h('div', { class: 'list-group people-pick' });
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      mount(ul, list.filter(p => !q || p.name.toLowerCase().includes(q) || p.role.toLowerCase().includes(q)).map(p => multi
        ? h('label', { class: 'list-group-item d-flex gap-2 align-items-center' }, h('input', { class: 'form-check-input m-0', type: 'checkbox', checked: chosen.has(p.userId) || null, onchange: (e) => { if (e.target.checked) chosen.add(p.userId); else chosen.delete(p.userId); } }), h('span', null, p.name, h('div', { class: 'small text-muted' }, p.role)))
        : h('button', { class: 'list-group-item list-group-item-action', onclick: () => picked(p) }, p.name, h('div', { class: 'small text-muted' }, p.role))));
      if (!ul.children.length) mount(ul, h('div', { class: 'list-group-item text-muted small' }, 'Nobody matches.'));
    };
    let picked = () => {};
    search.addEventListener('input', draw);
    draw();
    return { node: h('div', null, search, ul), chosen, onPick: (fn) => { picked = fn; } };
  }

  async function newDirect() {
    let list;
    try { list = await getPeople(); } catch (e) { toast(errorText(e), 'danger'); return; }
    const pick = peoplePicker(list, { multi: false });
    const m = modal({ title: 'Message a person', body: pick.node });
    pick.onPick((p) => { m.close(); openConversation({ toUserId: p.userId, title: p.name }); });
  }

  async function newGroup() {
    let list;
    try { list = await getPeople(); } catch (e) { toast(errorText(e), 'danger'); return; }
    const name = h('input', { class: 'form-control', id: 'gname', maxlength: 60, required: true, placeholder: 'For example: Shop floor team' });
    const err = h('div');
    const pick = peoplePicker(list, { multi: true });
    const create = h('button', { class: 'btn btn-primary' }, icon('people', 'me-1'), 'Create group');
    const m = modal({ title: 'New group', body: h('div', null, h('label', { class: 'form-label', for: 'gname' }, 'Group name', h('span', { class: 'text-danger ms-1' }, '*')), name, h('div', { class: 'form-label mt-3' }, 'People (choose 2 or more)'), pick.node, err),
      footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), create] });
    create.addEventListener('click', async () => {
      if (!name.value.trim()) { mount(err, alertBox('Give the group a name.', 'warning')); name.focus(); return; }
      if (pick.chosen.size < 2) { mount(err, alertBox('Choose at least 2 people.', 'warning')); return; }
      create.disabled = true;
      try {
        const r = await call('groups.create', { name: name.value.trim(), userIds: [...pick.chosen] }, { requestId: uuid() });
        m.close(); toast('Group created.');
        await loadInbox(true);
        openConversation({ id: r.id });
      } catch (e) { mount(err, alertBox(errorText(e))); create.disabled = false; }
    });
  }

  async function manageGroup() {
    let list;
    try { list = await getPeople(); } catch (e) { toast(errorText(e), 'danger'); return; }
    const t = thread;
    const err = h('div');
    const name = h('input', { class: 'form-control', id: 'grn', maxlength: 60, value: t.title });
    const rename = h('button', { class: 'btn btn-outline-primary' }, 'Save name');
    const members = h('ul', { class: 'list-group mb-3' }, t.members.map(mb => h('li', { class: 'list-group-item d-flex justify-content-between align-items-center' },
      h('span', null, mb.name, mb.isCreator ? h('span', { class: 'badge text-bg-secondary ms-2' }, 'Created the group') : null),
      mb.isCreator ? null : h('button', { class: 'btn btn-sm btn-outline-danger', onclick: async (e) => {
        if (!await confirmDialog({ title: `Remove ${mb.name}?`, body: 'They will no longer see this group or its messages.', confirmText: 'Remove', danger: true })) return;
        try { await call('groups.removeMember', { conversationId: t.id, userId: mb.userId }, { requestId: uuid() }); toast(`${mb.name} removed.`); m.close(); refreshAll(); } catch (x) { mount(err, alertBox(errorText(x))); }
      } }, icon('person-dash', 'me-1'), 'Remove'))));
    const inGroup = new Set(t.members.map(mb => mb.userId));
    const others = list.filter(p => !inGroup.has(p.userId));
    const pick = others.length ? peoplePicker(others, { multi: true }) : null;
    const add = h('button', { class: 'btn btn-outline-primary mt-2' }, icon('person-plus', 'me-1'), 'Add chosen people');
    const m = modal({ title: 'Manage group', body: h('div', null, err,
      h('label', { class: 'form-label', for: 'grn' }, 'Group name'), h('div', { class: 'input-group mb-3' }, name, rename),
      h('div', { class: 'form-label' }, 'People in the group'), members,
      h('div', { class: 'form-label' }, 'Add people'), pick ? h('div', null, pick.node, add) : h('p', { class: 'text-muted small' }, 'Everyone is already in this group.')),
      footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Close')] });
    rename.addEventListener('click', async () => {
      if (!name.value.trim()) { mount(err, alertBox('The group needs a name.', 'warning')); return; }
      try { await call('groups.rename', { conversationId: t.id, name: name.value.trim() }, { requestId: uuid() }); toast('Group renamed.'); m.close(); refreshAll(); } catch (x) { mount(err, alertBox(errorText(x))); }
    });
    add.addEventListener('click', async () => {
      if (!pick || !pick.chosen.size) { mount(err, alertBox('Choose someone to add.', 'warning')); return; }
      try { await call('groups.addMembers', { conversationId: t.id, userIds: [...pick.chosen] }, { requestId: uuid() }); toast('Added.'); m.close(); refreshAll(); } catch (x) { mount(err, alertBox(errorText(x))); }
    });
  }

  async function refreshAll() {
    await loadInbox(true);
    if (current && current.id) openConversation(current, true);
  }

  await loadInbox();
  const start = /^#c=(.+)$/.exec(location.hash || '');
  if (start) openConversation({ id: decodeURIComponent(start[1]) });
  else if (matchMedia('(min-width: 768px)').matches && inbox.items.length) openConversation({ id: inbox.items[0].id });
  onMessageChange(() => { if (!document.querySelector('.modal.show')) refreshAll(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshAll(); });
});

function shortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtDateTime(iso).slice(-5);
  return fmtDate(iso).slice(0, 5);
}
