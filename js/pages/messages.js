// v1.12 Messages: one inbox for direct messages, groups and announcements, with files, voice messages, the in-app camera,
// reply / reply privately / react / forward / save as, and delete for everyone or for me.
// v1.7 rules that stay: own text messages can be edited for 10 minutes; Enter sends and Shift+Enter makes a new line.
import { boot, refreshMessageBadge } from '../layout.js';
import { h, icon, mount, alertBox, errorText, spinner, modal, confirmDialog, toast } from '../ui.js';
import { call } from '../api.js';
import { fmtDate, fmtDateTime, uuid, store } from '../utilities.js';
import { onMessageChange, notifyMessageChange } from '../live.js';
import { popMenu, isTouch, anyLayer } from '../chat/layers.js';
import { QUICK, EMOJI } from '../chat/emoji.js';
import { MAX_FILES, MAX_BYTES, ACCEPT, kindOf, fileIcon, typeLabel, fmtSize, fmtSeconds, shrinkPhoto, mediaDuration, uploadBlob,
  rememberFile, saveFile, saveBlob, lazyImage, voicePlayer, openViewer } from '../chat/media.js';
import { startVoice, openCamera } from '../chat/recorder.js';

const KIND_ICON = { DIRECT: 'person-circle', GROUP: 'people-fill', ANNOUNCEMENT: 'megaphone-fill' };
const prefs = store('local');

boot({ page: 'messages', title: 'Messages' }, async (main) => {
  main.classList.add('content-chat');
  document.body.classList.add('chat-page');
  const listPane = h('section', { class: 'chat-list', 'aria-label': 'Conversations' });
  const threadPane = h('section', { class: 'chat-thread', 'aria-label': 'Conversation' });
  const wrap = h('div', { class: 'chat-wrap' + (prefs.get('bled.chatListHidden', false) ? ' list-hidden' : '') }, listPane, threadPane);
  mount(main, wrap);

  let inbox = { items: [] }, people = null, current = null, thread = null, editing = null, clockSkew = 0;
  let replyTo = null, files = [], recording = null;
  const drafts = new Map();
  let head, scroller, composeHost, input, replyBar, filesBar, editBar, noteBar, rowEl, attachBtn, micBtn, sendBtn, sending = false;
  queueMicrotask(() => fitScreen());
  const rows = new Map(); // message id -> { key, el }

  /* ------------------------------------------------------------ the page fills the screen; the reply box rides above the keyboard */
  function fitScreen() {
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    const wasBottom = isAtBottom();
    document.documentElement.style.setProperty('--chat-vh', Math.round(height) + 'px');
    const top = Math.max(0, Math.round(main.getBoundingClientRect().top + window.scrollY));
    document.documentElement.style.setProperty('--chat-top', top + 'px');
    if (window.scrollY && vv) window.scrollTo(0, 0);
    if (wasBottom && scroller) scroller.scrollTop = scroller.scrollHeight;
  }
  if (window.visualViewport) { visualViewport.addEventListener('resize', fitScreen); visualViewport.addEventListener('scroll', () => { if (window.scrollY) window.scrollTo(0, 0); }); }
  window.addEventListener('resize', fitScreen);
  new MutationObserver(fitScreen).observe(main, { childList: true }); // the notifications banner can appear above the chat

  /* ------------------------------------------------------------ inbox */
  const listBody = h('div', { class: 'chat-list-body' }, spinner());
  const newBtn = h('div', { class: 'dropdown' },
    h('button', { class: 'btn btn-primary btn-sm dropdown-toggle', 'data-bs-toggle': 'dropdown', 'aria-expanded': 'false' }, icon('pencil-square', 'me-1'), 'New'),
    h('ul', { class: 'dropdown-menu dropdown-menu-end' },
      h('li', null, h('button', { class: 'dropdown-item', onclick: newDirect }, icon('person', 'me-2'), 'Message a person')),
      h('li', null, h('button', { class: 'dropdown-item', onclick: newGroup }, icon('people', 'me-2'), 'New group'))));
  const hideList = h('button', { class: 'btn btn-light btn-sm chat-hide-list', title: 'Hide the chat list', 'aria-label': 'Hide the chat list', onclick: () => setListHidden(true) }, icon('chevron-left'));
  mount(listPane, h('div', { class: 'chat-list-head' }, h('h2', { class: 'h6 mb-0' }, 'Inbox'), h('div', { class: 'd-flex align-items-center' }, newBtn, hideList)), listBody);
  mount(threadPane, h('div', { class: 'chat-empty' }, icon('chat-dots', 'fs-1 text-muted'), h('p', { class: 'text-muted mt-2' }, 'Choose a conversation, or start a new one.')));

  function setListHidden(hidden) {
    wrap.classList.toggle('list-hidden', hidden);
    prefs.set('bled.chatListHidden', hidden);
    if (thread) renderHead();
    if (!hidden) listPane.querySelector('.chat-item.active, .chat-item')?.focus({ preventScroll: true });
  }

  async function getPeople() { if (!people) people = (await call('messages.people', {})).items; return people; }

  async function loadInbox(quiet) {
    try { inbox = await call('messages.inbox', {}); }
    catch (e) { if (!quiet) mount(listBody, alertBox(errorText(e))); return; }
    renderInbox();
    if (thread) renderHead();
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

  /* ------------------------------------------------------------ one conversation */
  /** target: { id } for an existing conversation, or { toUserId, title } for a new direct message. */
  async function openConversation(target, quiet) {
    if (target.toUserId) {
      const existing = inbox.items.find(i => i.type === 'DIRECT' && i.otherUserId === target.toUserId);
      if (existing) target = { id: existing.id };
    }
    const switching = !quiet && (!current || (current.id || current.toUserId) !== (target.id || target.toUserId));
    if (switching) leaveConversation();
    current = target;
    wrap.classList.add('show-thread');
    renderInbox();
    if (target.toUserId) { thread = { type: 'DIRECT', title: target.title, members: [], messages: [], isCreator: false, canPost: true }; buildThread(); return; }
    if (switching) mount(threadPane, spinner());
    let t;
    try { t = await call('messages.thread', { conversationId: target.id }); }
    catch (e) { if (!quiet) mount(threadPane, alertBox(errorText(e))); if (e.code === 'NOT_FOUND') { current = null; loadInbox(true); } return; }
    if (!current || current.id !== target.id) return;
    clockSkew = new Date(t.serverTime).getTime() - Date.now();
    const same = thread && thread.id === t.id && head && head.isConnected;
    thread = t;
    if (!same) buildThread(); else { renderHead(); renderMessages(false); }
    try { history.replaceState(history.state, '', '#c=' + t.id); } catch { /* ignore */ }
    const item = inbox.items.find(i => i.id === t.id);
    if (item && item.unread && document.visibilityState === 'visible') {
      try { await call('messages.markRead', { conversationId: t.id }); item.unread = 0; renderInbox(); renderHead(); refreshMessageBadge(); } catch { /* try next time */ }
    }
  }

  function leaveConversation() {
    if (current && input) drafts.set(current.id || current.toUserId, input.value);
    cancelRecording();
    stopPlayers();
    replyTo = null; editing = null; files = [];
    rows.clear();
    thread = null;
  }

  function buildThread() {
    head = h('div', { class: 'chat-thread-head' });
    scroller = h('div', { class: 'chat-messages', role: 'log', 'aria-live': 'polite', 'aria-label': 'Messages' });
    composeHost = h('div', { class: 'chat-compose' });
    mount(threadPane, head, scroller, composeHost);
    renderHead();
    renderMessages(true);
    buildCompose();
  }

  function renderHead() {
    const t = thread;
    if (!t || !head) return;
    const unread = inbox.items.reduce((a, i) => a + (i.unread || 0), 0);
    mount(head,
      h('button', { class: 'btn btn-light btn-sm d-md-none', 'aria-label': 'Back to inbox', onclick: () => { leaveConversation(); wrap.classList.remove('show-thread'); current = null; renderInbox(); mount(threadPane); } }, icon('arrow-left')),
      wrap.classList.contains('list-hidden') ? h('button', { class: 'btn btn-outline-primary btn-sm chat-show-list', onclick: () => setListHidden(false), title: 'Show the chat list' },
        icon('chat-left-text', 'me-1'), 'Chats', unread ? h('span', { class: 'badge rounded-pill text-bg-primary ms-1' }, unread) : null) : null,
      h('span', { class: 'chat-avatar kind-' + t.type.toLowerCase() }, icon(KIND_ICON[t.type])),
      h('div', { class: 'min-w-0 flex-grow-1' }, h('div', { class: 'fw-semibold text-truncate' }, t.title),
        h('div', { class: 'small text-muted text-truncate' }, t.type === 'GROUP' ? t.members.map(m => m.name).join(', ') : t.type === 'ANNOUNCEMENT' ? 'Everyone in B-LED reads these' : 'Direct message')),
      t.type === 'GROUP' && t.isCreator ? h('button', { class: 'btn btn-outline-secondary btn-sm', onclick: manageGroup, title: 'Manage group' }, icon('gear'), h('span', { class: 'd-none d-lg-inline ms-1' }, 'Manage group')) : null);
  }

  function isAtBottom() { return !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80; }

  /** Rows are kept when nothing changed, so pictures stay loaded and a voice message keeps playing during live refresh. */
  function renderMessages(scrollDown) {
    const t = thread;
    const atBottom = scrollDown || isAtBottom();
    const prevTop = scroller.scrollTop;
    const showNames = t.type !== 'DIRECT';
    const nodes = [];
    if (t.more) nodes.push(h('div', { class: 'chat-day' }, 'Older messages are not shown'));
    if (!t.messages.length) nodes.push(h('div', { class: 'chat-empty' }, h('p', { class: 'text-muted' }, t.type === 'ANNOUNCEMENT' ? 'No announcements yet.' : 'Say hello.')));
    let lastDay = '';
    const seen = new Set();
    t.messages.forEach(m => {
      const day = fmtDate(m.sentAt);
      if (day !== lastDay) { nodes.push(h('div', { class: 'chat-day' }, day)); lastDay = day; }
      const key = JSON.stringify(m) + (canChange(m) ? 'e' : '');
      let r = rows.get(m.id);
      if (!r || r.key !== key) { if (r) disposeRow(r.el); r = { key, el: messageRow(m, showNames) }; rows.set(m.id, r); }
      seen.add(m.id);
      nodes.push(r.el);
    });
    for (const [id, r] of rows) if (!seen.has(id)) { disposeRow(r.el); rows.delete(id); }
    scroller.replaceChildren(...nodes);
    scroller.scrollTop = atBottom ? scroller.scrollHeight : prevTop;
  }
  function disposeRow(el) { el.querySelectorAll('.voice').forEach(v => v.dispose && v.dispose()); }
  function stopPlayers() { document.querySelectorAll('.voice').forEach(v => v.stop && v.stop()); }

  function canChange(m) { return m.mine && !m.deleted && m.editableUntil && Date.now() + clockSkew < new Date(m.editableUntil).getTime(); }

  /* ------------------------------------------------------------ one message */
  function messageRow(m, showNames) {
    const visual = (m.files || []).filter(f => f.kind === 'photo' || f.kind === 'video');
    const sounds = (m.files || []).filter(f => f.kind === 'voice' || f.kind === 'audio');
    const docs = (m.files || []).filter(f => f.kind === 'file');
    const bub = h('div', { class: 'bubble' + (m.mine ? ' mine' : '') + (m.deleted ? ' deleted' : '') + (visual.length && !m.deleted ? ' has-media' : '') });
    if (showNames && !m.mine) bub.appendChild(h('div', { class: 'bubble-name' }, m.senderName));
    if (m.forwarded && !m.deleted) bub.appendChild(h('div', { class: 'bubble-fwd' }, icon('forward-fill'), 'Forwarded'));
    if (m.reply && !m.deleted) bub.appendChild(quoteButton(m.reply));
    if (m.deleted) bub.appendChild(h('div', { class: 'bubble-text bubble-deleted' }, icon('slash-circle', 'me-1'), 'This message was deleted'));
    else {
      if (visual.length) {
        const grid = h('div', { class: 'msg-media n' + Math.min(visual.length, 5) });
        visual.forEach((f, i) => {
          const b = h('button', { type: 'button', class: 'msg-thumb', 'aria-label': (f.kind === 'video' ? 'Play video ' : 'Open picture ') + (i + 1), onclick: (e) => { e.stopPropagation(); openViewer(visual, i); } });
          if (f.kind === 'photo') lazyImage(b, f.id, f.name);
          else b.append(h('span', { class: 'msg-thumb-play' }, icon('play-circle-fill')), f.duration ? h('span', { class: 'msg-thumb-dur' }, fmtSeconds(f.duration)) : null);
          if (visual.length === 1 && f.width && f.height && f.kind === 'photo') b.style.aspectRatio = `${f.width} / ${f.height}`;
          grid.appendChild(b);
        });
        bub.appendChild(grid);
      }
      sounds.forEach(f => {
        if (f.kind === 'audio') bub.appendChild(h('div', { class: 'small fw-semibold text-truncate mt-1', style: 'max-width:260px' }, icon('music-note-beamed', 'me-1'), f.name));
        bub.appendChild(voicePlayer({ fileId: f.id, duration: f.duration, peaks: f.peaks }));
      });
      docs.forEach(f => {
        const [ic, cls] = fileIcon(f.name, f.mime);
        bub.appendChild(h('button', { type: 'button', class: 'msg-file', title: 'Save ' + f.name, onclick: (e) => { e.stopPropagation(); saveFile(f); } },
          h('i', { class: `bi bi-${ic} msg-file-icon ${cls}`, 'aria-hidden': 'true' }),
          h('span', { class: 'msg-file-main' }, h('span', { class: 'msg-file-name d-block' }, f.name), h('span', { class: 'msg-file-meta' }, typeLabel(f.name) + ' · ' + fmtSize(f.size))),
          icon('download')));
      });
      if (m.body) bub.appendChild(h('div', { class: 'bubble-text' }, m.body));
    }
    const voice = sounds.some(f => f.kind === 'voice');
    bub.appendChild(h('div', { class: 'bubble-time' }, voice && !m.deleted ? icon('mic-fill', 'voice-mic me-1') : null, fmtDateTime(m.sentAt).slice(-5), m.editedAt && !m.deleted ? ' · edited' : '',
      m.status ? h('i', { class: 'bi bi-check2-all ticks ' + (m.status === 'read' ? 'read' : 'unread'), role: 'img', 'aria-label': m.status === 'read' ? 'Read' : 'Sent, not read yet', title: m.status === 'read' ? (thread.type === 'DIRECT' ? 'Read' : 'Read by everyone') : 'Sent, not read yet' }) : null));
    const bw = h('div', { class: 'bubble-wrap' + (m.mine ? ' mine' : '') }, bub);
    if (m.reactions && m.reactions.length && !m.deleted) {
      bw.appendChild(h('div', { class: 'msg-reacts' }, m.reactions.map(r => h('button', { type: 'button', class: 'msg-react' + (r.mine ? ' mine' : ''), title: r.people.join(', '), onclick: (e) => { e.stopPropagation(); whoReacted(m); } }, r.emoji + ' ' + r.count))));
    }
    const tools = h('div', { class: 'msg-tools' },
      m.deleted ? null : h('button', { type: 'button', class: 'msg-tool', title: 'Reply', 'aria-label': 'Reply', onclick: (e) => { e.stopPropagation(); startReply(m); } }, icon('reply')),
      h('button', { type: 'button', class: 'msg-tool', title: 'More', 'aria-label': 'More actions', onclick: (e) => { e.stopPropagation(); messageMenu(m, { anchor: e.currentTarget }); } }, icon('three-dots')));
    const hint = h('span', { class: 'msg-swipe-hint', 'aria-hidden': 'true' }, icon('reply-fill'));
    const row = h('div', { class: 'msg-row' + (m.mine ? ' mine' : ''), 'data-id': m.id }, hint, bw, tools);
    wireGestures(row, bw, hint, m);
    return row;
  }

  function quoteButton(r) {
    return h('button', { type: 'button', class: 'msg-quote', onclick: (e) => { e.stopPropagation(); jumpTo(r); } },
      h('span', { class: 'msg-quote-name' }, r.deleted ? '' : r.senderName),
      h('span', { class: 'msg-quote-text' }, r.deleted ? h('em', null, 'This message was deleted') : r.text),
      r.from && !r.deleted ? h('span', { class: 'msg-quote-from d-block' }, 'in ' + r.from) : null);
  }
  function jumpTo(r) {
    if (r.deleted) return;
    const el = scroller.querySelector(`.msg-row[data-id="${CSS.escape(r.id)}"]`);
    if (!el) { toast(r.from ? `This message is in ${r.from}.` : 'That message is older than the ones shown here.', 'info'); return; }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1200);
  }

  /** Reply: double-click / double-tap, swipe right on a phone. Menu: right-click, ⋯, or press and hold on a phone. */
  function wireGestures(row, bw, hint, m) {
    const interactive = (t) => t.closest('button, a, video, audio, textarea, input, .voice');
    row.addEventListener('dblclick', (e) => {
      if (m.deleted || interactive(e.target) || Date.now() - lastTouchReply < 600) return;
      window.getSelection()?.removeAllRanges();
      startReply(m);
    });
    row.addEventListener('contextmenu', (e) => {
      if (e.target.closest('textarea, input')) return;
      e.preventDefault();
      if (touchActive) return; // the long press already opened the sheet
      messageMenu(m, { x: e.clientX, y: e.clientY });
    });
    let sx = 0, sy = 0, dx = 0, swiping = false, moved = false, holdTimer = null, touchActive = false, menuOpened = false, lastTap = 0;
    row.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      touchActive = true;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; swiping = false; moved = false; menuOpened = false;
      clearTimeout(holdTimer);
      if (interactive(e.target)) return;
      holdTimer = setTimeout(() => { holdTimer = null; if (!moved) { menuOpened = true; lastTap = 0; if (navigator.vibrate) navigator.vibrate(15); messageMenu(m, { sheet: true }); } }, 480);
    }, { passive: true });
    row.addEventListener('touchmove', (e) => {
      const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
      if (Math.abs(x) > 8 || Math.abs(y) > 8) { moved = true; clearTimeout(holdTimer); holdTimer = null; }
      if (m.deleted || menuOpened) return;
      if (!swiping && x > 12 && Math.abs(x) > Math.abs(y) * 1.5) { swiping = true; row.classList.add('swiping'); }
      if (swiping) {
        dx = Math.max(0, Math.min(80, x));
        bw.style.transform = `translateX(${dx}px)`;
        hint.style.opacity = Math.min(1, dx / 60); hint.style.transform = `translateY(-50%) scale(${0.6 + Math.min(0.4, dx / 150)})`;
        if (e.cancelable) e.preventDefault();
      }
    }, { passive: false });
    const end = (e) => {
      clearTimeout(holdTimer); holdTimer = null;
      setTimeout(() => { touchActive = false; }, 700);
      if (swiping) {
        row.classList.remove('swiping');
        bw.style.transform = ''; hint.style.opacity = ''; hint.style.transform = '';
        if (dx > 55) startReply(m);
        swiping = false;
        return;
      }
      if (menuOpened) { if (e.cancelable) e.preventDefault(); return; }
      if (moved || e.type === 'touchcancel' || interactive(e.target) || m.deleted) return;
      const now = Date.now();
      if (now - lastTap < 320) { lastTap = 0; lastTouchReply = now; if (e.cancelable) e.preventDefault(); startReply(m); }
      else lastTap = now;
    };
    row.addEventListener('touchend', end);
    row.addEventListener('touchcancel', end);
  }
  let lastTouchReply = 0;

  /* ------------------------------------------------------------ message menu */
  function messageMenu(m, where) {
    const myReact = (m.reactions || []).find(r => r.mine);
    const items = [];
    let layer;
    const close = () => layer && layer.close();
    if (!m.deleted) {
      items.push(h('div', { class: 'react-row', role: 'group', 'aria-label': 'React' },
        QUICK.map(e => h('button', { type: 'button', class: 'react-btn' + (myReact && myReact.emoji === e ? ' on' : ''), 'aria-label': 'React ' + e, onclick: () => { close(); react(m, e); } }, e)),
        h('button', { type: 'button', class: 'react-btn more', 'aria-label': 'More emojis', title: 'More emojis', onclick: () => { close(); emojiPicker(m, where); } }, '＋')));
    }
    const item = (ic, label, fn, cls = '') => h('button', { type: 'button', class: 'chat-pop-item ' + cls, role: 'menuitem', onclick: () => { close(); fn(); } }, icon(ic), h('span', null, label));
    if (!m.deleted) {
      if (thread.canPost !== false) items.push(item('reply', 'Reply', () => startReply(m)));
      if (thread.type !== 'DIRECT' && !m.mine && m.senderId) items.push(item('person', 'Reply privately', () => replyPrivately(m)));
      items.push(item('forward', 'Forward', () => forward(m)));
      items.push(item('download', 'Save as', () => saveAs(m)));
      if (m.mine) items.push(item('info-circle', 'Message info', () => messageInfo(m)));
      if (canChange(m)) items.push(item('pencil', 'Edit', () => startEdit(m)));
      if (m.mine) items.push(item('trash3', 'Delete for everyone', () => remove(m, 'everyone'), 'danger'));
    }
    items.push(item('eye-slash', 'Delete for me', () => remove(m, 'me'), 'danger'));
    layer = popMenu(items, Object.assign({ label: 'Message actions' }, where));
  }

  function emojiPicker(m, where) {
    let layer;
    const grid = h('div', { class: 'emoji-grid' });
    EMOJI.forEach(([cat, list]) => {
      grid.appendChild(h('div', { class: 'emoji-cat' }, cat));
      list.forEach(e => grid.appendChild(h('button', { type: 'button', 'aria-label': e, onclick: () => { layer.close(); react(m, e); } }, e)));
    });
    layer = popMenu([grid], Object.assign({ label: 'Choose an emoji' }, where));
    layer.pop.style.width = 'min(360px, calc(100vw - 16px))';
    layer.place();
  }

  async function react(m, emoji) {
    try { await call('messages.react', { messageId: m.id, emoji }, { requestId: uuid() }); await openConversation(current, true); }
    catch (e) { toast(errorText(e), 'danger'); }
  }

  function whoReacted(m) {
    const fresh = thread.messages.find(x => x.id === m.id) || m;
    const mine = (fresh.reactions || []).find(r => r.mine);
    const list = h('ul', { class: 'react-who' });
    (fresh.reactions || []).forEach(r => r.people.forEach(p => list.appendChild(h('li', null, h('span', { class: 'em' }, r.emoji), h('span', null, p)))));
    const dlg = modal({ title: 'Reactions', body: list, footer: [
      mine ? h('button', { class: 'btn btn-outline-danger', onclick: () => { dlg.close(); react(fresh, mine.emoji); } }, `Take off my ${mine.emoji}`) : null,
      h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Close')] });
  }

  /** Who has read my message, and when; who has not read it yet. */
  async function messageInfo(m) {
    let r;
    try { r = await call('messages.info', { messageId: m.id }); } catch (e) { toast(errorText(e), 'danger'); return; }
    const when = (iso) => { if (!iso) return ''; const d = new Date(iso); return (d.toDateString() === new Date().toDateString() ? 'Today ' : fmtDate(iso) + ' ') + fmtDateTime(iso).slice(-5); };
    const list = (rows, read) => rows.length ? h('ul', { class: 'react-who' }, rows.map(p => h('li', null, h('span', null, p.name), read && p.at ? h('span', { class: 'ms-auto small text-muted' }, when(p.at)) : null)))
      : h('p', { class: 'small text-muted mb-2' }, read ? 'Nobody yet.' : 'Everyone has read it.');
    const body = h('div', null,
      h('div', { class: 'small text-muted border rounded p-2 mb-3 text-truncate' }, m.preview || m.body, h('span', { class: 'ms-2' }, '· sent ' + when(m.sentAt))),
      r.type === 'ANNOUNCEMENT' ? h('p', { class: 'fw-semibold' }, `Read by ${r.read.length} of ${r.total}`) : null,
      h('div', { class: 'small fw-semibold mb-1 info-read' }, icon('check2-all', 'me-1'), 'Read by'), list(r.read, true),
      h('div', { class: 'small fw-semibold text-muted mt-3 mb-1' }, icon('check2-all', 'me-1'), 'Not read yet'), list(r.notRead, false));
    modal({ title: 'Message info', body, footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Close')] });
  }

  async function saveAs(m) {
    if (m.files && m.files.length) { for (const f of m.files) await saveFile(f); return; }
    const when = fmtDateTime(m.sentAt);
    const text = `${m.senderName}, ${when}\r\n\r\n${m.body}\r\n`;
    saveBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `Message from ${m.senderName} ${when.replace(/[/:]/g, '-')}.txt`);
  }

  async function remove(m, scope) {
    const everyone = scope === 'everyone';
    const ok = await confirmDialog(everyone
      ? { title: 'Delete for everyone?', body: 'Everyone in this chat will see "This message was deleted", and its files can no longer be opened.', confirmText: 'Delete for everyone', danger: true }
      : { title: 'Delete for me?', body: 'This message will be hidden for you only. Others still see it.', confirmText: 'Delete for me', danger: true });
    if (!ok) return;
    try {
      await call('messages.delete', { messageId: m.id, scope }, { requestId: uuid() });
      if (editing && editing.id === m.id) cancelEdit();
      if (replyTo && replyTo.id === m.id) setReply(null);
      toast(everyone ? 'Message deleted for everyone.' : 'Message deleted for you.');
      notifyMessageChange();
    } catch (e) { toast(errorText(e), 'danger'); }
  }

  /* ------------------------------------------------------------ forward */
  async function forward(m) {
    let targets;
    try { targets = await call('messages.targets', {}); } catch (e) { toast(errorText(e), 'danger'); return; }
    const max = targets.max || 5;
    const options = [
      ...targets.chats.map(c => ({ key: 'c:' + c.conversationId, label: c.title, sub: c.type === 'GROUP' ? 'Group' : c.type === 'ANNOUNCEMENT' ? 'Announcements' : 'Chat', icon: KIND_ICON[c.type], target: { conversationId: c.conversationId } })),
      ...targets.people.map(p => ({ key: 'p:' + p.userId, label: p.name, sub: p.role + ' · no chat yet', icon: 'person', target: { toUserId: p.userId } }))];
    const chosen = new Map();
    const search = h('input', { class: 'form-control', type: 'search', placeholder: 'Search chats and people…', 'aria-label': 'Search chats and people' });
    const chips = h('div', { class: 'fwd-chosen' });
    const list = h('div', { class: 'list-group fwd-list' });
    const note = h('textarea', { class: 'form-control', rows: 2, maxlength: 2000, placeholder: 'Add a note (optional)', 'aria-label': 'Note' });
    const err = h('div');
    const send = h('button', { class: 'btn btn-primary', disabled: true }, icon('send-fill', 'me-1'), 'Forward');
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      mount(list, options.filter(o => !q || o.label.toLowerCase().includes(q) || o.sub.toLowerCase().includes(q)).map(o => h('label', { class: 'list-group-item d-flex gap-2 align-items-center' },
        h('input', { class: 'form-check-input m-0', type: 'checkbox', checked: chosen.has(o.key) || null, disabled: !chosen.has(o.key) && chosen.size >= max || null,
          onchange: (e) => { if (e.target.checked) chosen.set(o.key, o); else chosen.delete(o.key); draw(); } }),
        icon(o.icon, 'text-muted'), h('span', { class: 'min-w-0' }, h('span', { class: 'd-block text-truncate' }, o.label), h('small', { class: 'text-muted' }, o.sub)))));
      if (!list.children.length) mount(list, h('div', { class: 'list-group-item text-muted small' }, 'Nothing matches.'));
      mount(chips, chosen.size ? [...chosen.values()].map(o => h('button', { type: 'button', class: 'fwd-chip', onclick: () => { chosen.delete(o.key); draw(); } }, o.label, icon('x'))) : h('small', { class: 'text-muted' }, `Choose up to ${max} chats or people.`));
      send.disabled = !chosen.size;
    };
    search.addEventListener('input', draw);
    draw();
    const preview = h('div', { class: 'small text-muted border rounded p-2 mb-2 text-truncate' }, icon('forward', 'me-1'), m.preview || m.body);
    const dlg = modal({ title: 'Forward message', body: h('div', null, preview, search, chips, list, h('div', { class: 'mt-2' }, note), err),
      footer: [h('button', { class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), send] });
    setTimeout(() => search.focus(), 300);
    send.addEventListener('click', async () => {
      send.disabled = true;
      try {
        const r = await call('messages.forward', { messageId: m.id, targets: [...chosen.values()].map(o => o.target), note: note.value.trim() }, { requestId: uuid(), timeoutMs: 60000 });
        dlg.close();
        toast(r.conversationIds.length === 1 ? 'Forwarded.' : `Forwarded to ${r.conversationIds.length} chats.`);
        loadInbox(true);
      } catch (e) { mount(err, alertBox(errorText(e))); send.disabled = false; }
    });
  }

  /* ------------------------------------------------------------ reply */
  function startReply(m) {
    if (!thread || thread.canPost === false || m.deleted) return;
    setReply({ id: m.id, senderName: m.senderName, text: m.preview || m.body });
    if (editing) cancelEdit();
    input && input.focus();
  }
  async function replyPrivately(m) {
    const from = thread.title;
    const r = { id: m.id, senderName: m.senderName, text: m.preview || m.body, from };
    await openConversation({ toUserId: m.senderId, title: m.senderName });
    setReply(r);
    input && input.focus();
  }
  function setReply(r) {
    replyTo = r;
    if (!replyBar) return;
    if (!r) { replyBar.hidden = true; replyBar.replaceChildren(); return; }
    replyBar.replaceChildren(
      h('div', { class: 'msg-quote' }, h('span', { class: 'msg-quote-name' }, r.senderName === 'You' ? 'Replying to yourself' : 'Replying to ' + r.senderName),
        h('span', { class: 'msg-quote-text' }, r.text), r.from ? h('span', { class: 'msg-quote-from d-block' }, 'in ' + r.from) : null),
      h('button', { type: 'button', class: 'btn btn-sm btn-light rounded-circle', title: 'Cancel reply', 'aria-label': 'Cancel reply', onclick: () => { setReply(null); input.focus(); } }, icon('x-lg')));
    replyBar.hidden = false;
  }

  /* ------------------------------------------------------------ the reply box */
  function buildCompose() {
    if (thread.canPost === false) {
      mount(composeHost, h('div', { class: 'small text-muted text-center py-1' }, icon('megaphone', 'me-1'), 'Only the CEO and the administrator post announcements.'));
      input = null;
      return;
    }
    input = h('textarea', { class: 'form-control chat-input', rows: 1, maxlength: 2000, placeholder: thread.type === 'ANNOUNCEMENT' ? 'Write an announcement for everyone…' : 'Type a message…', 'aria-label': 'Message', enterkeyhint: 'send' });
    input.value = drafts.get(current.id || current.toUserId) || '';
    input.addEventListener('input', () => { autoGrow(); updateButtons(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
      if (e.key === 'Escape') { if (editing) cancelEdit(); else if (replyTo) setReply(null); }
    });
    input.addEventListener('paste', (e) => { const fl = [...(e.clipboardData?.files || [])]; if (fl.length) { e.preventDefault(); addFiles(fl); } });
    input.addEventListener('focus', () => { if (isTouch()) setTimeout(() => { if (scroller) scroller.scrollTop = scroller.scrollHeight; }, 300); });
    replyBar = h('div', { class: 'compose-reply', hidden: true });
    filesBar = h('div', { class: 'compose-files', hidden: true });
    editBar = h('div', { class: 'chat-editbar', hidden: true });
    noteBar = h('div', { class: 'compose-note', hidden: true });
    attachBtn = h('button', { type: 'button', class: 'compose-btn', title: 'Attach', 'aria-label': 'Attach', onclick: attachMenu }, icon('paperclip'));
    micBtn = h('button', { type: 'button', class: 'compose-btn', title: 'Record a voice message', 'aria-label': 'Record a voice message', onclick: recordVoice }, icon('mic-fill'));
    sendBtn = h('button', { type: 'button', class: 'compose-btn primary', title: 'Send', 'aria-label': 'Send', onclick: send }, icon('send-fill'));
    rowEl = h('div', { class: 'compose-row' }, attachBtn, input, micBtn, sendBtn);
    mount(composeHost, editBar, replyBar, filesBar, noteBar, rowEl);
    composeHost.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
    composeHost.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
    if (replyTo) setReply(replyTo);
    renderFiles();
    autoGrow();
    updateButtons();
  }
  function autoGrow() { if (!input) return; input.style.height = 'auto'; input.style.height = (input.scrollHeight + 2) + 'px'; } // CSS stops it at about 6 lines
  function updateButtons() {
    if (!input) return;
    const hasContent = input.value.trim() || files.length || editing;
    const canRecord = !!(navigator.mediaDevices && window.MediaRecorder);
    micBtn.hidden = !!hasContent || !canRecord;
    sendBtn.hidden = !hasContent && canRecord;
    attachBtn.hidden = !!editing;
  }

  /* ------------------------------------------------------------ files waiting above the reply box */
  function attachMenu() {
    let layer;
    const it = (cls, ic, label, sub, fn) => h('button', { type: 'button', class: 'chat-pop-item', role: 'menuitem', onclick: () => { layer.close(); fn(); } },
      h('i', { class: `bi bi-${ic} attach-ic ${cls}`, 'aria-hidden': 'true' }), h('span', null, label, sub ? h('small', null, sub) : null));
    layer = popMenu([
      it('photo', 'image', 'Photo or video', null, () => pick('media')),
      it('audio', 'music-note-beamed', 'Audio', 'MP3, M4A, WAV, OGG', () => pick('audio')),
      it('file', 'file-earmark-text', 'File', 'PDF, Word, Excel, PowerPoint', () => pick('file')),
      it('camera', 'camera-fill', 'Camera', null, camera)
    ], { anchor: attachBtn, label: 'Attach', sheet: isTouch() && innerWidth < 768 });
  }
  function pick(kind) {
    const inp = h('input', { type: 'file', accept: ACCEPT[kind], multiple: true, style: 'display:none' });
    inp.addEventListener('change', () => { addFiles([...inp.files]); inp.remove(); });
    document.body.appendChild(inp);
    inp.click();
  }

  async function addFiles(list) {
    if (!input) return;
    for (const file of list) {
      if (files.length >= MAX_FILES) { toast(`A message can carry up to ${MAX_FILES} files.`, 'warning'); break; }
      const kind = kindOf(file.name, file.type);
      if (!kind) { toast(`${file.name} cannot be sent. Send photos, videos, audio, PDF, Word, Excel or PowerPoint files.`, 'warning'); continue; }
      const p = { key: uuid(), name: file.name, kind, size: file.size, blob: file, fileId: null, failed: null, url: null };
      files.push(p);
      renderFiles(); updateButtons();
      p.task = (async () => {
        let blob = file, name = file.name, meta = {};
        if (kind === 'photo') { const s = await shrinkPhoto(file); blob = s.blob; name = s.name; if (s.width) meta = { width: s.width, height: s.height }; }
        else if (kind === 'video' || kind === 'audio') meta = await mediaDuration(file, kind);
        p.blob = blob; p.size = blob.size;
        if (blob.size > MAX_BYTES) throw new Error(`${file.name} is larger than 10 MB.`);
        const r = await uploadBlob(blob, name, meta);
        p.fileId = r.id;
        if (kind === 'photo') rememberFile(r.id, blob, name);
      })().catch(e => { p.failed = e.message && !e.code ? e.message : errorText(e); toast(p.failed, 'danger'); files = files.filter(x => x !== p); }).finally(() => { renderFiles(); updateButtons(); });
    }
    input.focus();
  }
  function renderFiles() {
    if (!filesBar) return;
    filesBar.hidden = !files.length;
    filesBar.replaceChildren(...files.map(p => {
      if (p.kind === 'photo' && !p.url) p.url = URL.createObjectURL(p.blob);
      const [ic, cls] = fileIcon(p.name, p.blob.type);
      return h('div', { class: 'compose-file' + (p.fileId ? '' : ' uploading'), title: p.name + ' · ' + fmtSize(p.size) },
        p.kind === 'photo' ? h('img', { src: p.url, alt: p.name }) : [h('i', { class: `bi bi-${p.kind === 'video' ? 'camera-video-fill' : ic} ${cls ? 'msg-file-icon ' + cls : ''}`, 'aria-hidden': 'true' }), h('span', { class: 'compose-file-name' }, p.name)],
        p.fileId ? null : h('span', { class: 'spinner-border spinner-border-sm position-absolute', style: 'z-index:1', role: 'status', 'aria-label': 'Uploading' }),
        h('button', { type: 'button', class: 'compose-file-x', 'aria-label': 'Remove ' + p.name, title: 'Remove', onclick: () => { files = files.filter(x => x !== p); if (p.url) URL.revokeObjectURL(p.url); renderFiles(); updateButtons(); input.focus(); } }, '×'));
    }));
    noteBar.hidden = !files.length;
    noteBar.textContent = files.length ? `${files.length} of ${MAX_FILES} files · 10 MB each at most` : '';
  }

  /* ------------------------------------------------------------ sending */
  async function send() {
    if (!input || sending) return;
    const body = input.value.trim();
    if (!body && !files.length) return;
    if (editing) return saveEdit(body);
    sending = true;
    const waiting = files.slice(), reply = replyTo;
    const label = waiting.length ? `📎 ${waiting.length === 1 ? waiting[0].name : waiting.length + ' files'}` : '';
    const pending = pendingBubble(body, label, reply);
    input.value = ''; files = []; setReply(null); renderFiles(); autoGrow(); updateButtons();
    try {
      await Promise.all(waiting.map(p => p.task));
      const failed = waiting.filter(p => !p.fileId);
      if (failed.length) throw new Error('Some files could not be uploaded. Attach them again.');
      await postMessage({ body, fileIds: waiting.map(p => p.fileId), replyToId: reply ? reply.id : undefined });
      waiting.forEach(p => { if (p.url) URL.revokeObjectURL(p.url); });
    } catch (e) {
      pending.remove();
      if (!input.value) input.value = body;
      files = waiting.filter(p => p.fileId).concat(files);
      if (reply && !replyTo) setReply(reply);
      renderFiles(); autoGrow(); updateButtons();
      toast(e.code || !e.message ? errorText(e) : e.message, 'danger');
    } finally { sending = false; input && input.focus(); }
  }

  function pendingBubble(body, label, reply) {
    const p = h('div', { class: 'msg-row mine' }, h('div', { class: 'bubble-wrap mine pending' }, h('div', { class: 'bubble mine' },
      reply ? h('div', { class: 'msg-quote' }, h('span', { class: 'msg-quote-name' }, reply.senderName), h('span', { class: 'msg-quote-text' }, reply.text)) : null,
      label ? h('div', { class: 'bubble-text' }, label) : null,
      body ? h('div', { class: 'bubble-text' }, body) : null, h('div', { class: 'bubble-time' }, 'Sending…'))));
    scroller.querySelector('.chat-empty')?.remove();
    scroller.appendChild(p);
    scroller.scrollTop = scroller.scrollHeight;
    return p;
  }

  async function postMessage(data) {
    const target = current.toUserId ? { toUserId: current.toUserId } : { conversationId: current.id };
    const r = await call('messages.send', Object.assign(target, data), { requestId: uuid() });
    if (current.toUserId) { current = { id: r.conversationId }; drafts.delete(target.toUserId); await loadInbox(true); }
    drafts.delete(current.id);
    await openConversation(current, true);
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    loadInbox(true);
    return r;
  }

  /** Voice messages and camera shots are sent at once. */
  async function sendNow(blob, name, meta, body, label) {
    const reply = replyTo;
    setReply(null);
    const pending = pendingBubble(body, label, reply);
    try {
      const up = await uploadBlob(blob, name, meta);
      rememberFile(up.id, blob, name);
      await postMessage({ body, fileIds: [up.id], replyToId: reply ? reply.id : undefined });
    } catch (e) {
      pending.remove();
      if (reply && !replyTo) setReply(reply);
      toast(e.code || !e.message ? errorText(e) : e.message, 'danger');
    }
  }

  /* ------------------------------------------------------------ voice messages */
  async function recordVoice() {
    if (recording) return;
    stopPlayers();
    const time = h('span', { class: 'rec-time' }, '0:00');
    const wave = h('div', { class: 'rec-wave', 'aria-hidden': 'true' });
    const bar = h('div', { class: 'rec-bar', role: 'status', 'aria-label': 'Recording' }, h('span', { class: 'rec-dot' }), time, wave);
    const cancelBtn = h('button', { type: 'button', class: 'compose-btn danger', title: 'Cancel', 'aria-label': 'Cancel the voice message' }, icon('trash3'));
    const stopBtn = h('button', { type: 'button', class: 'compose-btn', title: 'Stop and listen', 'aria-label': 'Stop and listen' }, icon('stop-circle-fill', 'text-danger'));
    const sendVoice = h('button', { type: 'button', class: 'compose-btn primary', title: 'Send', 'aria-label': 'Send the voice message' }, icon('send-fill'));
    const recRow = h('div', { class: 'compose-row' }, cancelBtn, bar, stopBtn, sendVoice);
    rowEl.replaceWith(recRow);
    let result = null;
    const restore = () => { if (recRow.isConnected) recRow.replaceWith(rowEl); recording = null; updateButtons(); input && input.focus(); };
    recording = { cancel: () => { try { rec && rec.cancel(); } catch { /* already stopped */ } if (result && result.player) result.player.dispose(); restore(); } };
    let rec;
    try {
      rec = await startVoice({
        onTick: (s, level) => {
          time.textContent = fmtSeconds(s);
          wave.appendChild(h('i', { style: `height:${Math.max(3, Math.round(level * 26))}px` }));
          while (wave.children.length > 120) wave.firstChild.remove();
        },
        onStop: () => stopBtn.click()
      });
    } catch (e) { toast(e.message, 'danger'); restore(); return; }
    const finish = async () => { if (!result) result = await rec.stop(); return result; };
    cancelBtn.addEventListener('click', () => recording && recording.cancel());
    stopBtn.addEventListener('click', async () => {
      const r = await finish();
      if (!r.blob.size) { toast('Nothing was recorded.', 'warning'); restore(); return; }
      r.player = voicePlayer({ blob: r.blob, duration: r.duration, peaks: r.peaks, compact: true });
      r.player.style.minWidth = '0'; r.player.style.flex = '1';
      bar.replaceChildren(r.player);
      bar.setAttribute('aria-label', 'Your voice message');
      stopBtn.remove();
    });
    sendVoice.addEventListener('click', async () => {
      const r = await finish();
      if (r.player) r.player.dispose();
      restore();
      if (r.duration < 0.6 || !r.blob.size) { toast('The voice message was too short.', 'warning'); return; }
      sendNow(r.blob, r.name, { voice: true, duration: r.duration, peaks: r.peaks }, '', '🎤 Voice message (' + fmtSeconds(r.duration) + ')');
    });
  }
  function cancelRecording() { if (recording) recording.cancel(); }

  /* ------------------------------------------------------------ in-app camera */
  function camera() {
    stopPlayers();
    openCamera({
      onGallery: () => pick('media'),
      onSend: async (s) => {
        let blob = s.blob, meta = { width: s.width, height: s.height };
        if (s.kind === 'video') { meta.duration = s.duration; if (blob.size > MAX_BYTES) { toast('This video is larger than 10 MB. Record a shorter one.', 'warning'); return; } }
        sendNow(blob, s.name, meta, s.caption, s.kind === 'video' ? '🎥 Video' : '📷 Photo');
      }
    });
  }

  /* ------------------------------------------------------------ edit (own text messages, 10 minutes) */
  function startEdit(m) {
    if (!canChange(m)) { toast(`Too late: messages can only be changed within ${thread.editMinutes} minutes.`, 'warning'); return; }
    setReply(null);
    editing = { id: m.id, original: m.body, draft: input.value };
    input.value = m.body;
    mount(editBar, icon('pencil', 'me-2'), h('span', { class: 'flex-grow-1 small' }, h('strong', null, 'Editing your message. '), 'Change it and press send.'),
      h('button', { class: 'btn btn-sm btn-link', onclick: cancelEdit }, 'Cancel edit'));
    editBar.hidden = false;
    autoGrow(); updateButtons();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  function cancelEdit() {
    if (!editing) return;
    input.value = editing.draft || '';
    editing = null;
    editBar.hidden = true;
    autoGrow(); updateButtons();
  }
  async function saveEdit(body) {
    if (!body) return;
    sending = true; input.disabled = true;
    try {
      await call('messages.edit', { messageId: editing.id, body }, { requestId: uuid() });
      const draft = editing.draft; editing = null; editBar.hidden = true;
      input.value = draft || '';
      await openConversation(current, true);
    } catch (e) { toast(errorText(e), 'danger'); }
    finally { sending = false; input.disabled = false; autoGrow(); updateButtons(); input.focus(); }
  }

  /* ------------------------------------------------------------ on a computer, typing anywhere goes into the reply box */
  document.addEventListener('keydown', (e) => {
    if (!input || !input.isConnected || input.disabled || recording || anyLayer() || document.querySelector('.modal.show')) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (t && (t.closest('input, textarea, select, [contenteditable="true"]'))) return;
    if (e.key === 'Escape' && replyTo) { setReply(null); return; }
    if (e.key.length !== 1) return;
    if (t && t.closest('button, a') && (e.key === ' ')) return;
    e.preventDefault();
    input.focus();
    input.setRangeText(e.key, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input'));
  });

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
      mb.isCreator ? null : h('button', { class: 'btn btn-sm btn-outline-danger', onclick: async () => {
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
      h('div', { class: 'form-label' }, 'Add people'), pick ? h('div', null, pick.node, add) : h('p', { class: 'text-muted small' }, 'Everyone is already in this group.'),
      h('hr'), h('div', { class: 'form-label' }, 'Delete group'),
      t.members.some(mb => !mb.isCreator)
        ? h('p', { class: 'text-muted small mb-0' }, icon('info-circle', 'me-1'), 'To delete this group, remove everyone from it first.')
        : h('button', { class: 'btn btn-outline-danger', onclick: async () => {
          if (!await confirmDialog({ title: `Delete ${t.title}?`, body: 'The group and its messages will be gone from your inbox. This cannot be undone.', confirmText: 'Delete group', danger: true })) return;
          try {
            await call('groups.delete', { conversationId: t.id }, { requestId: uuid() });
            m.close(); toast('Group deleted.');
            leaveConversation(); current = null; wrap.classList.remove('show-thread');
            try { history.replaceState(history.state, '', location.pathname); } catch { /* ignore */ }
            mount(threadPane, h('div', { class: 'chat-empty' }, icon('chat-dots', 'fs-1 text-muted'), h('p', { class: 'text-muted mt-2' }, 'Choose a conversation, or start a new one.')));
            loadInbox(true);
          } catch (x) { mount(err, alertBox(errorText(x))); }
        } }, icon('trash3', 'me-1'), 'Delete group')),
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
  onMessageChange(() => { if (!document.querySelector('.modal.show') && !sending) refreshAll(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshAll(); });
  setTimeout(fitScreen, 300);
});

function shortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtDateTime(iso).slice(-5);
  return fmtDate(iso).slice(0, 5);
}
