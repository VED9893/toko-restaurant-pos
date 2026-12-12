/** Permission catalogue + default role matrix. Permissions are plain strings checked in the main process. */

export const PERMISSIONS = {
  // general
  'dashboard.view': 'View dashboard',
  // POS & orders
  'pos.access': 'Open POS billing screen',
  'order.create': 'Create / edit orders',
  'order.price_override': 'Change item price',
  'order.discount': 'Give discounts',
  'order.item_delete': 'Delete items that were already sent to kitchen',
  'order.cancel': 'Cancel an order',
  'order.complimentary': 'Mark items complimentary',
  'kot.print': 'Send / print / reprint KOT',
  'kot.cancel_item': 'Cancel KOT items',
  'bill.print': 'Print bill / invoice',
  'bill.reprint': 'Print duplicate invoice',
  'bill.cancel': 'Cancel a settled bill',
  'payment.take': 'Take payments',
  'payment.credit': 'Settle on credit / due',
  'bill.split': 'Split bills',
  // tables
  'table.view': 'View tables',
  'table.manage': 'Create / edit / delete floors and tables',
  'table.transfer': 'Transfer / change / merge tables',
  // kitchen
  'kds.view': 'View kitchen display',
  'kds.update': 'Update kitchen order status',
  // menu
  'menu.view': 'View menu master',
  'menu.edit': 'Add / edit / delete products',
  'menu.import': 'Bulk import / export products',
  // inventory & purchase
  'inventory.view': 'View inventory',
  'inventory.edit': 'Stock in/out, wastage, adjustments, recipes',
  'purchase.view': 'View purchases',
  'purchase.edit': 'Create purchases, returns, supplier payments',
  // customers / delivery / expenses
  'customer.view': 'View customers',
  'customer.edit': 'Add / edit customers, wallet, loyalty',
  'delivery.view': 'View deliveries',
  'delivery.manage': 'Manage deliveries and delivery boys',
  'expense.view': 'View expenses & cash book',
  'expense.edit': 'Add / edit expenses and cash entries',
  // staff
  'staff.view': 'View staff',
  'staff.edit': 'Manage staff accounts and permissions',
  'staff.attendance': 'Manage attendance',
  'staff.salary': 'Manage salaries',
  'logs.view': 'View activity & login logs',
  // reports
  'reports.view': 'View reports',
  'reports.export': 'Export reports',
  // settings / system
  'settings.view': 'View settings',
  'settings.edit': 'Change settings',
  'printer.manage': 'Configure printers',
  'backup.manage': 'Backup / restore / export database',
  'qr.manage': 'Manage QR ordering',
  'qr.accept': 'Accept QR orders'
} as const

export type Permission = keyof typeof PERMISSIONS
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]

export type RoleCode = 'admin' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'delivery'

const P = (...p: Permission[]) => p

const cashier = P(
  'dashboard.view', 'pos.access', 'order.create', 'order.discount', 'kot.print', 'bill.print', 'bill.reprint',
  'payment.take', 'payment.credit', 'bill.split', 'table.view', 'table.transfer', 'kds.view', 'menu.view',
  'customer.view', 'customer.edit', 'delivery.view', 'delivery.manage', 'expense.view', 'expense.edit',
  'staff.attendance', 'qr.accept'
)
const waiter = P(
  'pos.access', 'order.create', 'kot.print', 'bill.print', 'table.view', 'kds.view', 'menu.view', 'customer.view', 'qr.accept'
)

/** Default permissions per system role (editable per role in Settings → User permissions). */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  admin: ALL_PERMISSIONS,
  manager: ALL_PERMISSIONS.filter((p) => p !== 'backup.manage'),
  cashier,
  waiter,
  kitchen: P('kds.view', 'kds.update', 'menu.view', 'inventory.view'),
  delivery: P('delivery.view', 'table.view')
}

export const ROLE_LABELS: Record<RoleCode, string> = {
  admin: 'Admin',
  manager: 'Manager',
  cashier: 'Cashier',
  waiter: 'Waiter / Captain',
  kitchen: 'Kitchen Staff',
  delivery: 'Delivery Boy'
}

/** Permission groups for the permission editor UI. */
export const PERMISSION_GROUPS: { title: string; items: Permission[] }[] = (() => {
  const groups: Record<string, Permission[]> = {}
  for (const p of ALL_PERMISSIONS) (groups[p.split('.')[0]] ||= []).push(p)
  return Object.entries(groups).map(([title, items]) => ({ title, items }))
})()
