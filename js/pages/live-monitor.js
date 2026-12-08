// v1.9 Live monitor (System Administrator): who is online, a live activity graph, every click and request as it
// happens, each person's traffic, and where they are (when they allowed location in their browser).
import { boot } from '../layout.js';
import { h, icon, mount, card, stat, alertBox, errorText, spinner, loadChart, chartColors } from '../ui.js';
import { call } from '../api.js';
import { fmtDateTime, num } from '../utilities.js';

const REFRESH_MS = 3000;
// Fixed categorical order (validated palette), assigned by person, never by rank. A 9th person and up folds into "Others".
const SERIES = { light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'], dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] };
const OTHERS = { light: '#8a8f98', dark: '#7a7f88' };
const STATUS = { online: 'Online', background: 'Online (app in background)', away: 'Signed in, not active', offline: 'Offline' };
const PAGE_NAMES = { 'dashboard': 'Dashboard', 'sales': 'Sell', 'payments': 'Payments & cash', 'returns': 'Returns', 'inventory': 'Stock', 'products': 'Products', 'stock-count': 'Stock count', 'supplies': 'Supplies', 'suppliers': 'Suppliers', 'messages': 'Messages', 'monthly-reports': 'Monthly reports', 'admin-dashboard': 'Admin console', 'live-monitor': 'Live monitor', 'users': 'Users', 'finance': 'Finance', 'expenses': 'Expenses', 'pricing': 'Pricing', 'analytics': 'Analytics', 'reports': 'Reports', 'approvals': 'Approvals', 'settings': 'Settings' };
const pageName = (p) => PAGE_NAMES[p] || p || '–';
const ago = (iso) => {
  if (!iso) return '–';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : fmtDateTime(iso);
};
const hhmmss = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Africa/Banjul', hour12: false });
const GEO_TEXT = { 'refused': 'Not shared (refused)', 'denied': 'Not shared (blocked in browser)', 'unavailable': 'Not available on this device', 'not asked': 'Not shared yet' };

boot({ page: 'live-monitor', title: 'Live monitor', any: ['monitor.view'] }, async (main, me) => {
  mount(main, spinner('Opening the live monitor…'));
  let minutes = 60, selected = null, chart = null, Chart = null, timer = null, lastFeedTop = '', paused = false;
  const dark = () => document.documentElement.getAttribute('data-bs-theme') === 'dark';
  const tiles = h('div', { class: 'row g-3 mb-3' });
  const usersBox = h('div');
  const feedBox = h('div', { class: 'mon-terminal', role: 'log', 'aria-label': 'Live activity', 'data-mon-ignore': '' });
  const canvas = h('canvas', { 'aria-label': 'Activity per minute, stacked by person', role: 'img' });
  const chartLegend = h('div', { class: 'small text-muted mt-1' }, 'Each bar is one minute: clicks plus requests, stacked by person. Hover a bar for the numbers.');
  const detail = h('div');
  const status = h('div', { class: 'small text-muted' });
  const rangeSel = h('select', { class: 'form-select form-select-sm w-auto', 'aria-label': 'Time range' }, [[15, 'Last 15 min'], [60, 'Last hour'], [180, 'Last 3 hours'], [360, 'Last 6 hours']].map(([v, l]) => h('option', { value: v, selected: v === minutes || null }, l)));
  rangeSel.addEventListener('change', () => { minutes = Number(rangeSel.value); load(); });
  const pauseBtn = h('button', { class: 'btn btn-sm btn-outline-secondary' }, icon('pause-fill', 'me-1'), 'Pause');
  pauseBtn.addEventListener('click', () => { paused = !paused; mount(pauseBtn, icon(paused ? 'play-fill' : 'pause-fill', 'me-1'), paused ? 'Resume' : 'Pause'); if (!paused) load(); });
  const notifyBtn = 'Notification' in window && Notification.permission === 'default' ? h('button', { class: 'btn btn-sm btn-outline-primary' }, icon('bell', 'me-1'), 'Alert me on this computer') : null;
  if (notifyBtn) notifyBtn.addEventListener('click', async () => { try { await Notification.requestPermission(); } catch { /* ignore */ } notifyBtn.remove(); });

  mount(main,
    h('div', { class: 'd-flex flex-wrap gap-2 align-items-center justify-content-between mb-3' },
      h('p', { class: 'text-muted mb-0' }, 'Updates every 3 seconds. A pop-up appears on any page the moment someone comes online.'),
      h('div', { class: 'd-flex gap-2 align-items-center flex-wrap' }, status, rangeSel, pauseBtn, notifyBtn)),
    tiles,
    h('div', { class: 'row g-3 mb-3' },
      h('div', { class: 'col-xl-7' }, card('Live activity', h('div', null, h('div', { style: { height: '300px', position: 'relative' } }, canvas), chartLegend))),
      h('div', { class: 'col-xl-5' }, card('Live terminal: clicks and actions', feedBox))),
    h('div', { class: 'row g-3' },
      h('div', { class: 'col-xl-8' }, card('Users', usersBox)),
      h('div', { class: 'col-xl-4' }, card('Selected person', detail))));

  const colorMap = {};
  const colorFor = (users) => {
    // Stable: people ordered by name; the first eight get a hue each, everyone else shares "Others".
    const order = users.slice().sort((a, b) => a.name.localeCompare(b.name));
    const pal = dark() ? SERIES.dark : SERIES.light;
    order.forEach((u, i) => { colorMap[u.userId] = i < 8 ? pal[i] : (dark() ? OTHERS.dark : OTHERS.light); });
    return order;
  };

  async function drawChart(r) {
    Chart = Chart || await loadChart();
    const c = chartColors();
    const order = colorFor(r.users);
    const labels = r.series.labels.map(t => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Africa/Banjul', hour: '2-digit', minute: '2-digit', hour12: false }));
    const named = order.slice(0, 8).filter(u => (r.series.perUser[u.userId] || []).some(Boolean));
    const datasets = named.map(u => ({ label: u.name, data: r.series.perUser[u.userId], backgroundColor: colorMap[u.userId], borderColor: getComputedStyle(document.body).backgroundColor || '#fff', borderWidth: { top: 2 }, borderRadius: 3, borderSkipped: 'bottom', stack: 'a' }));
    const rest = order.slice(8);
    if (rest.length) datasets.push({ label: 'Others', data: r.series.labels.map((_, i) => rest.reduce((s, u) => s + ((r.series.perUser[u.userId] || [])[i] || 0), 0)), backgroundColor: dark() ? OTHERS.dark : OTHERS.light, borderRadius: 3, stack: 'a' });
    if (!chart) {
      chart = new Chart(canvas, {
        type: 'bar', data: { labels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false, animation: false,
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: { display: datasets.length >= 2, position: 'top', labels: { color: c.text, boxWidth: 10, boxHeight: 10 } },
            tooltip: { callbacks: { footer: (items) => `Total ${items.reduce((s, x) => s + x.parsed.y, 0)}` }, filter: (x) => x.parsed.y > 0 } },
          scales: { x: { stacked: true, grid: { display: false }, ticks: { color: c.text, maxTicksLimit: 8, maxRotation: 0 } },
            y: { stacked: true, beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text, precision: 0 }, title: { display: true, text: 'Clicks + requests per minute', color: c.text } } }
        }
      });
    } else {
      chart.data.labels = labels; chart.data.datasets = datasets;
      chart.options.plugins.legend.display = datasets.length >= 2;
      chart.update('none');
    }
  }

  function drawTiles(r) {
    const online = r.users.filter(u => u.status === 'online' || u.status === 'background').length;
    const sum = (a) => a.reduce((s, x) => s + x, 0);
    const lastHour = (arr) => sum(arr.slice(-60));
    const located = r.users.filter(u => u.geo).length;
    mount(tiles,
      h('div', { class: 'col-6 col-lg-3' }, stat('Online now', `${online} of ${r.users.length}`, { iconName: 'broadcast', tone: online ? 'success' : 'primary' })),
      h('div', { class: 'col-6 col-lg-3' }, stat('Clicks (last hour)', num(lastHour(r.series.clicks)), { iconName: 'cursor' })),
      h('div', { class: 'col-6 col-lg-3' }, stat('Requests (last hour)', num(lastHour(r.series.requests)), { iconName: 'arrow-left-right' })),
      h('div', { class: 'col-6 col-lg-3' }, stat('Sharing location', `${located} of ${r.users.length}`, { iconName: 'geo-alt' })));
  }

  function drawUsers(r) {
    mount(usersBox, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mon-users mb-0' },
      h('thead', null, h('tr', null, h('th', null, 'Person'), h('th', null, 'Now on'), h('th', { class: 'text-end' }, 'Clicks 1 h'), h('th', { class: 'text-end' }, 'Requests 1 h'), h('th', { class: 'text-end d-none d-md-table-cell' }, 'Today'), h('th', null, 'Last seen'), h('th', null, 'Location'))),
      h('tbody', null, r.users.map(u => h('tr', { class: selected === u.userId ? 'selected' : '', onclick: () => { selected = u.userId; drawUsers(r); drawDetail(r); }, tabindex: 0, 'data-mon-ignore': '' },
        h('td', null, h('span', { class: `mon-dot ${u.status}`, title: STATUS[u.status] }), h('span', { class: 'd-inline-block me-1', style: { width: '.55rem', height: '.55rem', borderRadius: '2px', background: colorMap[u.userId] || '#999' }, 'aria-hidden': 'true' }), h('strong', null, u.name), h('div', { class: 'small text-muted' }, `${u.role} · ${STATUS[u.status]}`)),
        h('td', null, u.status === 'offline' ? '–' : pageName(u.page), u.pageSince && u.status !== 'offline' ? h('div', { class: 'small text-muted' }, `for ${ago(u.pageSince).replace(' ago', '')}`) : null),
        h('td', { class: 'text-end tabular' }, num(u.clicksHour)), h('td', { class: 'text-end tabular' }, num(u.requestsHour)),
        h('td', { class: 'text-end tabular d-none d-md-table-cell small' }, `${num(u.clicksToday)} clicks · ${num(u.requestsToday)} req`),
        h('td', { class: 'small' }, ago(u.lastSeen)),
        h('td', { class: 'small' }, u.geo ? h('a', { href: `https://www.openstreetmap.org/?mlat=${u.geo.lat}&mlon=${u.geo.lng}#map=16/${u.geo.lat}/${u.geo.lng}`, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, icon('geo-alt-fill', 'me-1'), `${u.geo.lat.toFixed(4)}, ${u.geo.lng.toFixed(4)}`) : h('span', { class: 'text-muted' }, GEO_TEXT[u.geoStatus] || 'Not shared'))))))));
  }

  function drawFeed(r) {
    const top = r.feed[0] ? r.feed[0].t + r.feed[0].text : '';
    if (top === lastFeedTop) return;
    const prevTop = lastFeedTop; lastFeedTop = top;
    const atTop = feedBox.scrollTop < 20;
    const list = selected ? r.feed.filter(f => f.userId === selected) : r.feed;
    mount(feedBox, list.length ? list.map((f, i) => h('div', { class: prevTop && i < 3 ? 'row-new' : '' },
      h('span', { class: 't' }, hhmmss(f.t)), ' ', h('span', { class: 'u' }, f.name), ' ',
      f.kind === 'click' ? [h('span', { class: 'p' }, `[${pageName(f.page)}]`), ' clicked ', h('span', null, `"${f.text}"`)] : [h('span', { class: 'a' }, '→ '), h('span', null, f.text)]))
      : h('div', { class: 't' }, selected ? 'No activity from this person in the last 3 hours.' : 'Waiting for activity…'));
    if (atTop) feedBox.scrollTop = 0;
  }

  function drawDetail(r) {
    const u = r.users.find(x => x.userId === selected);
    if (!u) { mount(detail, h('p', { class: 'text-muted small mb-0' }, 'Click a person in the Users table to see their details, location and only their activity in the terminal.')); return; }
    const series = r.series.perUser[u.userId] || [];
    const lastActive = series.reduce((s, x) => s + x, 0);
    mount(detail, h('div', null,
      h('div', { class: 'd-flex justify-content-between align-items-start mb-2' },
        h('div', null, h('div', { class: 'fw-semibold' }, h('span', { class: `mon-dot ${u.status}` }), u.name), h('div', { class: 'small text-muted' }, `${u.role} · ${STATUS[u.status]}`)),
        h('button', { class: 'btn btn-sm btn-link', onclick: () => { selected = null; lastFeedTop = ''; drawUsers(r); drawDetail(r); drawFeed(r); } }, 'Show everyone')),
      h('dl', { class: 'row small mb-2' },
        h('dt', { class: 'col-5' }, 'Now on'), h('dd', { class: 'col-7' }, u.status === 'offline' ? '–' : pageName(u.page)),
        h('dt', { class: 'col-5' }, 'Online since'), h('dd', { class: 'col-7' }, u.onlineSince ? fmtDateTime(u.onlineSince) : '–'),
        h('dt', { class: 'col-5' }, 'Last active'), h('dd', { class: 'col-7' }, ago(u.lastActive)),
        h('dt', { class: 'col-5' }, 'Device'), h('dd', { class: 'col-7' }, u.device || '–'),
        h('dt', { class: 'col-5' }, `Activity (${r.minutes} min)`), h('dd', { class: 'col-7' }, `${num(lastActive)} clicks + requests`),
        h('dt', { class: 'col-5' }, 'Today'), h('dd', { class: 'col-7' }, `${num(u.clicksToday)} clicks, ${num(u.requestsToday)} requests, ${num(u.pagesToday)} screens`),
        h('dt', { class: 'col-5' }, 'Signed-in devices'), h('dd', { class: 'col-7' }, num(u.sessions))),
      u.geo ? h('div', null,
        h('iframe', { class: 'mon-map', title: `Map: ${u.name}`, loading: 'lazy', referrerpolicy: 'no-referrer', src: `https://www.openstreetmap.org/export/embed.html?bbox=${u.geo.lng - 0.01},${u.geo.lat - 0.006},${u.geo.lng + 0.01},${u.geo.lat + 0.006}&layer=mapnik&marker=${u.geo.lat},${u.geo.lng}` }),
        h('div', { class: 'small text-muted mt-1' }, `Within about ${num(u.geo.acc)} m · updated ${ago(new Date(u.geo.at).toISOString())}`))
        : h('p', { class: 'small text-muted mb-0' }, icon('geo-alt', 'me-1'), `Location: ${GEO_TEXT[u.geoStatus] || 'Not shared'}. People choose to share it the first time they open B-LED on a device.`)));
  }

  let lastDetailKey = '';
  async function load() {
    if (paused) return;
    let r;
    try { r = await call('monitor.live', { minutes }); }
    catch (e) { mount(status, h('span', { class: 'text-danger' }, errorText(e))); return; }
    mount(status, h('span', null, h('span', { class: 'mon-dot online' }), `Live · ${hhmmss(r.now)}`));
    colorFor(r.users);
    drawTiles(r); drawUsers(r); drawFeed(r);
    const u = r.users.find(x => x.userId === selected);
    const key = u ? JSON.stringify([u.status, u.page, u.geo, u.clicksToday, u.requestsToday, u.lastActive && u.lastActive.slice(0, 16)]) : 'none';
    if (key !== lastDetailKey) { lastDetailKey = key; drawDetail(r); }   // keeps the map from reloading every 3 seconds
    try { await drawChart(r); } catch (e) { mount(chartLegend, alertBox('The chart could not be drawn.', 'warning')); }
  }
  await load();
  timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, REFRESH_MS);
  window.addEventListener('pagehide', () => clearInterval(timer));
});
