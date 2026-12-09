// Navigation is built from the signed-in user's permissions. Hiding menus is only for usability;
// every action is checked again on the server.
export const NAV = [
  { group: 'Overview', items: [
    { page: 'dashboard', label: 'Dashboard', icon: 'speedometer2', href: 'dashboard.html', any: ['sales.view', 'finance.view'] },
    { page: 'admin-dashboard', label: 'Admin console', icon: 'shield-lock', href: 'admin-dashboard.html', any: ['system.health'] },
    { page: 'live-monitor', label: 'Live monitor', icon: 'broadcast', href: 'live-monitor.html', any: ['monitor.view'] },
    { page: 'approvals', label: 'Approvals', icon: 'check2-square', href: 'approvals.html', any: ['approvals.review'], badge: 'approvals' },
    { page: 'messages', label: 'Messages', icon: 'chat-dots', href: 'messages.html', any: null, badge: 'messages' },
  ] },
  { group: 'Selling', items: [
    { page: 'sales', label: 'Sell', icon: 'cart3', href: 'sales.html', any: ['sales.create', 'sales.view'] },
    { page: 'payments', label: 'Payments & cash', icon: 'cash-coin', href: 'payments.html', any: ['sales.view', 'supplierpayments.create', 'cash.operate'] },
    { page: 'returns', label: 'Returns', icon: 'arrow-counterclockwise', href: 'returns.html', any: ['returns.request', 'returns.approve'] },
  ] },
  { group: 'Stock', items: [
    { page: 'inventory', label: 'Stock', icon: 'boxes', href: 'inventory.html', any: ['inventory.view'] },
    { page: 'products', label: 'Products', icon: 'lightbulb', href: 'products.html', any: ['products.view'] },
    { page: 'stock-count', label: 'Stock count', icon: 'clipboard-check', href: 'stock-count.html', any: ['stockcount.submit', 'stockcount.view'] },
  ] },
  { group: 'Buying', items: [
    { page: 'supplies', label: 'Supplies', icon: 'truck', href: 'supplies.html', any: ['purchases.view'] },
    { page: 'suppliers', label: 'Suppliers', icon: 'building', href: 'suppliers.html', any: ['suppliers.view'] },
  ] },
  { group: 'Management', items: [
    { page: 'finance', label: 'Finance', icon: 'graph-up-arrow', href: 'finance.html', any: ['finance.view'] },
    { page: 'expenses', label: 'Expenses', icon: 'receipt', href: 'expenses.html', any: ['expenses.create', 'expenses.approve'] },
    { page: 'pricing', label: 'Pricing', icon: 'tags', href: 'pricing.html', any: ['pricing.request', 'pricing.approve'] },
    { page: 'analytics', label: 'Analytics', icon: 'bar-chart-line', href: 'analytics.html', any: ['analytics.view'] },
    { page: 'monthly-reports', label: 'Monthly reports', icon: 'calendar-check', href: 'monthly-reports.html', any: ['cash.operate', 'finance.view'] },
    { page: 'reports', label: 'Reports', icon: 'file-earmark-bar-graph', href: 'reports.html', any: ['reports.operational', 'reports.financial', 'analytics.view'] },
    { page: 'audit', label: 'Audit history', icon: 'journal-text', href: 'audit.html', any: ['audit.view'] },
  ] },
  { group: 'Administration', items: [
    { page: 'users', label: 'Users', icon: 'people', href: 'users.html', any: ['users.manage'] },
    { page: 'roles', label: 'Roles', icon: 'person-badge', href: 'roles.html', any: ['roles.manage'] },
    { page: 'permissions', label: 'Permissions', icon: 'key', href: 'permissions.html', any: ['roles.manage'] },
    { page: 'sessions', label: 'Sessions', icon: 'pc-display', href: 'sessions.html', any: ['sessions.manage'] },
    { page: 'backups', label: 'Backups', icon: 'database-check', href: 'backups.html', any: ['backups.manage'] },
    { page: 'system-health', label: 'System health', icon: 'heart-pulse', href: 'system-health.html', any: ['system.health'] },
    { page: 'security-logs', label: 'Logs', icon: 'shield-exclamation', href: 'security-logs.html', any: ['logs.view'] },
  ] },
  { group: 'Settings', items: [
    { page: 'settings', label: 'Settings', icon: 'gear', href: 'settings.html', any: ['settings.technical', 'settings.business'] },
  ] },
];

export function can(me, perm) { return !!me && me.permissions.includes(perm); }
export function canAny(me, perms) { return !perms || perms.some(p => can(me, p)); }
export function navFor(me) {
  return NAV.map(g => ({ group: g.group, items: g.items.filter(i => canAny(me, i.any)) })).filter(g => g.items.length);
}
export function homeFor(me) {
  if (can(me, 'system.health') && !can(me, 'sales.view')) return 'admin-dashboard.html';
  return 'dashboard.html';
}

/** v1.7: the CEO's own requests (prices, returns, adjustments, expenses) take effect at once, with no second approver. */
export const ceoDirect = (me) => !!me && me.roleId === 'CEO';
