import { boot } from '../layout.js';
import { h, mount, card, tabs, dataTable, selectFilter, dateFilter, badge } from '../ui.js';
import { call } from '../api.js';
import { daysAgoKey, words } from '../utilities.js';
import { showLogDetail } from '../../components/log-detail.js';

const SEV = { OK: 'success', INFO: 'info', WARN: 'warning', FAIL: 'danger', DENIED: 'danger', ERROR: 'danger' };
const sev = v => h('span', { class: `badge text-bg-${SEV[v] || 'secondary'}` }, words(v));

boot({ page: 'security-logs', title: 'Logs', any: ['logs.view'] }, async (main) => {
  const range = () => [dateFilter('from', 'From', daysAgoKey(7)), dateFilter('to', 'To')];
  const mk = (type, columns, extra = []) => () => card(null, dataTable({
    filters: extra.concat(range()), load: p => call('admin.logs.list', Object.assign({ type }, p)), columns,
    onRow: r => showLogDetail(r), empty: { title: 'Nothing logged in this period' }
  }));
  mount(main, tabs([
    { id: 'security', label: 'Security', icon: 'shield-lock', render: mk('security', [
      { key: 'Timestamp', label: 'When', type: 'datetime' }, { key: 'UserName', label: 'User' },
      { key: 'EventType', label: 'Event', render: r => words(r.EventType) }, { key: 'Description', label: 'Details', hideSm: true },
      { key: 'Status', label: 'Result', render: r => sev(r.Status) }]) },
    { id: 'system', label: 'System', icon: 'cpu', render: mk('system', [
      { key: 'Timestamp', label: 'When', type: 'datetime' }, { key: 'Module', label: 'Module' }, { key: 'Severity', label: 'Severity', render: r => sev(r.Severity) },
      { key: 'Message', label: 'Message' }], [selectFilter('severity', 'Severity', [{ value: '', label: 'All' }, { value: 'ERROR', label: 'Errors' }, { value: 'WARN', label: 'Warnings' }, { value: 'INFO', label: 'Information' }])]) },
    { id: 'admin-audit', label: 'Administration changes', icon: 'journal-text', render: mk('admin-audit', [
      { key: 'Timestamp', label: 'When', type: 'datetime' }, { key: 'UserName', label: 'Who' }, { key: 'Action', label: 'Action', render: r => words(r.Action) },
      { key: 'EntityType', label: 'Record', render: r => words(r.EntityType) }]) }
  ]));
});
