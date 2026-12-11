// v1.12 Messages: full-screen layers (camera, picture viewer) and pop-up menus.
// The newest layer closes first with Escape, with ×, or with the phone's Back button (it never leaves the page).
const stack = [];
let ignorePop = 0;

/**
 * openLayer({ el, onClose, onKey, history }) → { close }.
 * history (default true) adds a browser history step so that Back closes the layer instead of leaving Messages.
 */
export function openLayer({ el, onClose, onKey, history: useHistory = true }) {
  const layer = { el, onClose, onKey, useHistory, open: true };
  layer.close = (fromPop) => {
    if (!layer.open) return;
    layer.open = false;
    const i = stack.indexOf(layer);
    if (i >= 0) stack.splice(i, 1);
    try { onClose && onClose(); } catch (e) { console.error(e); }
    if (useHistory && !fromPop && window.history.state && window.history.state.bledLayer) { ignorePop++; window.history.back(); }
  };
  if (useHistory) { try { window.history.pushState({ bledLayer: true }, ''); } catch { layer.useHistory = false; } }
  stack.push(layer);
  return layer;
}
export function topLayer() { return stack[stack.length - 1] || null; }
export function anyLayer() { return stack.length > 0; }

window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop--; return; }
  const top = [...stack].reverse().find(l => l.useHistory);
  if (top) top.close(true);
});

document.addEventListener('keydown', (e) => {
  const top = topLayer();
  if (!top) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); top.close(); return; }
  if (top.onKey) top.onKey(e);
}, true);

/* ------------------------------------------------------------------ pop-up menus that always stay on screen */
const touchLike = () => matchMedia('(hover: none), (pointer: coarse)').matches;
export function isTouch() { return touchLike(); }

/**
 * popMenu(content, { anchor, x, y, sheet }) shows a menu next to an element (or a point), kept fully on screen.
 * On phones (or with sheet: true) it slides up from the bottom instead.
 */
export function popMenu(content, { anchor, x, y, sheet, label = 'Menu', onClose } = {}) {
  const asSheet = sheet === undefined ? touchLike() && innerWidth < 768 : sheet;
  const pop = document.createElement('div');
  pop.className = 'chat-pop' + (asSheet ? ' sheet' : '');
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', label);
  pop.tabIndex = -1;
  [].concat(content).forEach(c => c && pop.appendChild(c));
  const back = document.createElement('div');
  back.className = asSheet ? 'chat-sheet-back' : '';
  if (!asSheet) Object.assign(back.style, { position: 'fixed', inset: '0', zIndex: '1084' });
  const layer = openLayer({ el: pop, history: asSheet, onClose: () => { pop.remove(); back.remove(); window.removeEventListener('resize', place); onClose && onClose(); } });
  back.addEventListener('click', () => layer.close());
  back.addEventListener('contextmenu', (e) => { e.preventDefault(); layer.close(); });
  document.body.append(back, pop);
  function place() {
    if (asSheet) return;
    const vw = (window.visualViewport ? visualViewport.width : innerWidth), vh = (window.visualViewport ? visualViewport.height : innerHeight);
    pop.style.left = '0px'; pop.style.top = '0px';
    const w = pop.offsetWidth, hgt = pop.offsetHeight;
    let left, top;
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      left = r.left; top = r.bottom + 6;
      if (top + hgt > vh - 8) top = r.top - hgt - 6;
      if (left + w > vw - 8) left = r.right - w;
    } else { left = x; top = y; if (top + hgt > vh - 8) top = y - hgt; if (left + w > vw - 8) left = x - w; }
    left = Math.max(8, Math.min(left, vw - w - 8));
    top = Math.max(8, Math.min(top, vh - hgt - 8));
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  place();
  window.addEventListener('resize', place);
  pop.addEventListener('keydown', (e) => {
    const items = [...pop.querySelectorAll('button:not([disabled])')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0])?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || items[items.length - 1])?.focus(); }
  });
  setTimeout(() => { (pop.querySelector('.chat-pop-item') || pop).focus({ preventScroll: true }); }, 0);
  layer.pop = pop;
  layer.place = place;
  return layer;
}
