// Connection test: checks that this GitHub Pages site can reach the Apps Script web app.
// Uses a text/plain POST (a "simple" request), which avoids a CORS preflight.
import { h, icon, mount, alertBox } from '../ui.js';
import { CONFIG } from '../config.js';
import { uuid } from '../utilities.js';

const app = document.getElementById('app');
const out = h('div', { class: 'mt-3' });
const url = h('input', { class: 'form-control', type: 'url', id: 'u', value: CONFIG.API_URL, placeholder: 'https://script.google.com/macros/s/…/exec' });
const btn = h('button', { class: 'btn btn-primary', onclick: run }, icon('broadcast', 'me-1'), 'Test connection');

async function run() {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url.value.trim())) { mount(out, alertBox('Enter the web app URL that ends in /exec.', 'warning')); return; }
  btn.disabled = true;
  const t0 = performance.now();
  try {
    const res = await fetch(url.value.trim(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'health.ping', requestId: uuid(), data: {} }), redirect: 'follow' });
    const body = await res.json();
    const ms = Math.round(performance.now() - t0);
    mount(out, body.success
      ? alertBox(`Connected in ${ms} ms. Backend version ${body.data.version}. Cross-origin requests from ${location.origin} work.`, 'success')
      : alertBox(`The backend answered but reported: ${body.message || body.code}`, 'warning'));
  } catch (e) {
    mount(out, alertBox('Could not reach the backend. Check that the web app is deployed with access "Anyone", that the URL is the /exec URL of the latest deployment, and that you are online.', 'danger'));
  } finally { btn.disabled = false; }
}

mount(app, h('main', { class: 'container py-5', style: { maxWidth: '720px' } },
  h('h1', { class: 'h3' }, 'B-LED connection test'),
  h('p', { class: 'text-muted' }, 'Run this after each deployment. It sends a harmless health check and shows whether the browser can read the answer.'),
  h('label', { class: 'form-label', for: 'u' }, 'Apps Script web app URL'),
  h('div', { class: 'input-group' }, url, btn), out,
  h('p', { class: 'mt-4 small' }, h('a', { href: 'index.html' }, 'Back to sign in'))));
