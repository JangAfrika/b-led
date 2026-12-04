import { boot } from '../layout.js';
import { h, mount, card, dataTable, selectFilter, dateFilter } from '../ui.js';
import { call } from '../api.js';
import { daysAgoKey, words } from '../utilities.js';
import { showLogDetail } from '../../components/log-detail.js';

const ENTITIES = ['SALES', 'PAYMENTS', 'REFUNDS', 'SALES_RETURNS', 'PURCHASES', 'GOODS_RECEIPTS', 'SUPPLIER_PAYMENTS', 'SUPPLIER_RETURNS', 'STOCK_MOVEMENTS', 'STOCK_ADJUSTMENTS', 'STOCK_COUNTS', 'PRODUCTS', 'PRICE_HISTORY', 'SUPPLIERS', 'EXPENSES', 'CASH_SESSIONS', 'SETTINGS', 'USERS', 'ROLES', 'ROLE_PERMISSIONS', 'APPROVAL_REQUESTS', 'REPORTS'];

boot({ page: 'audit', title: 'Audit history', any: ['audit.view'] }, async (main) => {
  const table = dataTable({
    searchPlaceholder: 'Search action, record or value…',
    filters: [
      selectFilter('entityType', 'Record type', [{ value: '', label: 'All' }].concat(ENTITIES.map(e => ({ value: e, label: words(e) })))),
      dateFilter('from', 'From', daysAgoKey(30)), dateFilter('to', 'To')],
    load: p => call('audit.list', p),
    columns: [
      { key: 'Timestamp', label: 'When', type: 'datetime' },
      { key: 'UserName', label: 'Who' },
      { key: 'Action', label: 'Action', render: r => words(r.Action) },
      { key: 'EntityType', label: 'Record', render: r => words(r.EntityType) },
      { key: 'EntityID', label: 'Reference', hideSm: true, render: r => h('code', { class: 'small' }, String(r.EntityID || '').slice(0, 12)) },
      { key: 'ApprovalRef', label: 'Approved by', hideSm: true, render: r => r.ApprovalRef ? h('span', { class: 'badge text-bg-light' }, 'Approved') : '' }],
    onRow: r => showLogDetail(r, words(r.Action)),
    empty: { title: 'No audit entries in this period' }
  });
  mount(main, h('p', { class: 'text-muted' }, 'Every posted change is recorded here with who did it, when, and the values before and after. Entries cannot be edited or deleted. Select a row for details.'), card(null, table));
});
