// Formatting and small helpers. Money is integer minor units (bututs); D 1.00 = 100.
const TZ = 'Africa/Banjul';

export function money(minor, { symbol = 'D', signed = false } = {}) {
  if (minor === null || minor === undefined || minor === '' || isNaN(Number(minor))) return '–';
  const n = Number(minor) / 100;
  const s = Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = n < 0 ? '-' : (signed && n > 0 ? '+' : '');
  return `${sign}${symbol} ${s}`;
}

/** Parse "1,234.50" / "1234.5" / "D 12" into integer minor units. Returns null if invalid. */
export function parseMoney(text) {
  if (text === null || text === undefined) return null;
  const t = String(text).replace(/[D\s,]/gi, '').replace(/^GMD/i, '');
  if (t === '') return null;
  if (!/^-?\d+(\.\d{0,2})?$/.test(t)) return null;
  const [w, f = ''] = t.replace('-', '').split('.');
  const v = Number(w) * 100 + Number((f + '00').slice(0, 2));
  return t.startsWith('-') ? -v : v;
}

export function moneyInputValue(minor) { return minor === null || minor === undefined ? '' : (Number(minor) / 100).toFixed(2); }

function parts(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const o = {}; f.forEach(p => { o[p.type] = p.value; });
  return o;
}
export function fmtDate(iso) { const p = iso && parts(iso); return p ? `${p.day}/${p.month}/${p.year}` : ''; }
export function fmtDateTime(iso) { const p = iso && parts(iso); return p ? `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}` : ''; }
export function todayKey() { const p = parts(new Date().toISOString()); return `${p.year}-${p.month}-${p.day}`; }
export function daysAgoKey(n) { return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10); }
export function monthStartKey() { return todayKey().slice(0, 8) + '01'; }

export function uuid() {
  if (crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
}

export function num(n) { return n === null || n === undefined ? '–' : Number(n).toLocaleString('en-GB'); }
export function pct(n) { return n === null || n === undefined ? '–' : `${Number(n).toLocaleString('en-GB', { maximumFractionDigits: 1 })}%`; }
export function words(code) { return String(code || '').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase()); }
export const METHOD_LABEL = { CASH: 'Cash', BANK: 'Bank', MOBILE_MONEY: 'Mobile money' };

export function store(kind = 'local') {
  const s = () => { try { return kind === 'session' ? window.sessionStorage : window.localStorage; } catch { return null; } };
  return {
    get(k, d = null) { try { const v = s()?.getItem(k); return v === null || v === undefined ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { s()?.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
    del(k) { try { s()?.removeItem(k); } catch { /* ignore */ } },
  };
}

/** Comparable form of a scanned code; same rule as U.codeKey on the server. */
export function codeKey(v) {
  let s = String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (/^\d+$/.test(s)) s = s.replace(/^0+(?=\d)/, '');
  return s;
}

export function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
