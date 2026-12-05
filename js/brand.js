// Barcelona LED logo for everything printed or downloaded (invoices, receipts, reports, Excel files).
import { h } from './ui.js';
import { fmtDateTime } from './utilities.js';

export const LOGO_URL = new URL('../assets/bled-logo.jpg', import.meta.url).href;
export const LOGO_RATIO = 900 / 403;   // width / height of assets/bled-logo.jpg

/** Header for a printed or saved document: logo on the left, title and details on the right. */
export function brandHeader(title, ...details) {
  return h('header', { class: 'doc-head' },
    h('img', { src: LOGO_URL, alt: 'Barcelona LED', class: 'doc-logo' }),
    h('div', { class: 'doc-title' }, h('div', { class: 'doc-title-text' }, title), details.filter(Boolean).map(d => h('div', { class: 'doc-detail' }, d))));
}

export const printedOn = () => 'Printed ' + fmtDateTime(new Date().toISOString());

let logoBytes;
/** The logo as bytes, for files made in the browser (Excel). */
export async function logoBuffer() {
  if (!logoBytes) logoBytes = fetch(LOGO_URL).then(r => { if (!r.ok) throw new Error('logo'); return r.arrayBuffer(); }).catch(e => { logoBytes = null; throw e; });
  return logoBytes;
}

let excelLoading;
function loadExcel() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  excelLoading = excelLoading || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/exceljs.min.js', import.meta.url).href;
    s.onload = () => res(window.ExcelJS); s.onerror = () => { excelLoading = null; rej(new Error('exceljs')); };
    document.head.appendChild(s);
  });
  return excelLoading;
}

/**
 * Download an Excel file with the logo at the top.
 * sheets: [{ name, title, details: [text], headers: [text], rows: [[values]], money: [column indexes in D], widths }]
 */
export async function downloadExcel(fileName, sheets) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'B-LED';
  let logoId = null;
  try { logoId = wb.addImage({ buffer: await logoBuffer(), extension: 'jpeg' }); } catch { /* file still useful without it */ }
  sheets.forEach(sh => {
    const ws = wb.addWorksheet(String(sh.name || 'Report').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    if (logoId !== null) ws.addImage(logoId, { tl: { col: 0, row: 0 }, ext: { width: 220, height: Math.round(220 / LOGO_RATIO) } });
    for (let i = 1; i <= 5; i++) ws.getRow(i).height = 20;
    ws.getCell(6, 1).value = sh.title;
    ws.getCell(6, 1).font = { bold: true, size: 14, color: { argb: 'FF2D5A8E' } };
    (sh.details || []).forEach((d, i) => { ws.getCell(7 + i, 1).value = d; ws.getCell(7 + i, 1).font = { size: 10, color: { argb: 'FF5B6B82' } }; });
    const headRow = 8 + (sh.details || []).length;
    const hr = ws.getRow(headRow);
    sh.headers.forEach((t, i) => {
      const c = hr.getCell(i + 1);
      c.value = t; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2D5A8E' } };
      c.alignment = { vertical: 'middle', wrapText: true };
    });
    sh.rows.forEach((r, ri) => {
      const row = ws.getRow(headRow + 1 + ri);
      r.forEach((v, i) => { const c = row.getCell(i + 1); c.value = v; if ((sh.money || []).includes(i)) c.numFmt = '#,##0.00'; });
    });
    sh.headers.forEach((t, i) => {
      const longest = Math.max(String(t).length, ...sh.rows.slice(0, 300).map(r => String(r[i] ?? '').length));
      ws.getColumn(i + 1).width = Math.min(Math.max(longest + 2, 10), 50);
    });
    ws.views = [{ state: 'frozen', ySplit: headRow }];
  });
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = h('a', { href: url, download: fileName.replace(/[\\/:*?"<>|]/g, '-') });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
