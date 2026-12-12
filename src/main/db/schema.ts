/**
 * TOKO POS database schema.
 *
 * CONVENTIONS (all modules MUST follow):
 *  - Money is stored as INTEGER minor units ("paise"). Never store floats for money.
 *  - Quantities are REAL (ingredients can be fractional); menu item qty is whole numbers by convention.
 *  - Timestamps are ISO-8601 UTC strings (new Date().toISOString()).
 *  - `business_date` is the LOCAL date 'YYYY-MM-DD' of the business day (used for all reports).
 *  - Every master/transaction table carries `branch_id` (default 1) for future multi-branch support.
 *  - Transaction tables carry a `uuid` for future branch sync.
 *  - Soft-delete master data (is_active / deleted_at) when it is referenced by transactions.
 */

export interface Migration {
  version: number
  name: string
  sql: string
}

const M1 = /* sql */ `
-- ───────────────────────── CORE ─────────────────────────
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE branches (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  address TEXT, phone TEXT, gstin TEXT, state_code TEXT, is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE counters (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id),
  code TEXT NOT NULL, name TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch_id, code)
);

CREATE TABLE settings (
  branch_id INTEGER NOT NULL DEFAULT 1, key TEXT NOT NULL, value TEXT NOT NULL,
  updated_at TEXT, PRIMARY KEY (branch_id, key)
);

-- Atomic document numbering: period = financial-year label or '' (continuous) or business date.
CREATE TABLE sequences (
  branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, period TEXT NOT NULL DEFAULT '',
  value INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (branch_id, name, period)
);

CREATE TABLE financial_years (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL,
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, is_current INTEGER NOT NULL DEFAULT 0,
  is_closed INTEGER NOT NULL DEFAULT 0, UNIQUE(branch_id, label)
);

-- ───────────────────────── USERS / SECURITY ─────────────────────────
CREATE TABLE roles (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE, permission TEXT NOT NULL,
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL, username TEXT NOT NULL UNIQUE, password_hash TEXT,
  pin_lookup TEXT UNIQUE,            -- HMAC of the PIN (enforces unique PIN, fast lookup)
  role_id INTEGER NOT NULL REFERENCES roles(id),
  phone TEXT, email TEXT, address TEXT, joined_on TEXT, base_salary INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1, failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
  last_login_at TEXT, must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), deleted_at TEXT
);
-- per-user overrides on top of role permissions: granted=1 adds, granted=0 revokes
CREATE TABLE user_permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, permission TEXT NOT NULL,
  granted INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (user_id, permission)
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  counter_id INTEGER, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, client TEXT
);
CREATE TABLE login_history (
  id INTEGER PRIMARY KEY, user_id INTEGER, username TEXT, success INTEGER NOT NULL, method TEXT,
  counter_id INTEGER, client TEXT, note TEXT, at TEXT NOT NULL
);
CREATE TABLE activity_logs (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, user_id INTEGER, user_name TEXT,
  action TEXT NOT NULL, entity TEXT, entity_id TEXT, details TEXT, at TEXT NOT NULL
);
CREATE INDEX idx_activity_at ON activity_logs(at);
CREATE INDEX idx_activity_user ON activity_logs(user_id, at);

CREATE TABLE attendance (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  check_in TEXT, check_out TEXT, status TEXT NOT NULL DEFAULT 'present', -- present|absent|half_day|leave
  note TEXT, UNIQUE(user_id, date)
);
CREATE TABLE salary_records (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, user_id INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL, -- 'YYYY-MM'
  base_salary INTEGER NOT NULL DEFAULT 0, days_present REAL NOT NULL DEFAULT 0, days_in_month INTEGER NOT NULL DEFAULT 30,
  allowances INTEGER NOT NULL DEFAULT 0, bonus INTEGER NOT NULL DEFAULT 0, deductions INTEGER NOT NULL DEFAULT 0,
  advance_deducted INTEGER NOT NULL DEFAULT 0, net_salary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', paid_on TEXT, payment_method TEXT, expense_id INTEGER, note TEXT,
  UNIQUE(user_id, month)
);
CREATE TABLE salary_advances (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  amount INTEGER NOT NULL, recovered INTEGER NOT NULL DEFAULT 0, note TEXT
);

-- ───────────────────────── MENU ─────────────────────────
CREATE TABLE kitchen_departments (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, color TEXT,
  printer_id INTEGER, sort INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch_id, name)
);
CREATE TABLE categories (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, parent_id INTEGER REFERENCES categories(id),
  name TEXT NOT NULL, color TEXT, image TEXT, sort INTEGER NOT NULL DEFAULT 0,
  kitchen_dept_id INTEGER REFERENCES kitchen_departments(id), is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch_id, parent_id, name)
);
CREATE TABLE products (
  id INTEGER PRIMARY KEY, uuid TEXT, branch_id INTEGER NOT NULL DEFAULT 1,
  code TEXT NOT NULL, barcode TEXT, name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id), subcategory_id INTEGER REFERENCES categories(id),
  kitchen_dept_id INTEGER REFERENCES kitchen_departments(id),   -- overrides category routing when set
  description TEXT, image TEXT,
  purchase_price INTEGER NOT NULL DEFAULT 0, price INTEGER NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 5, hsn TEXT,
  veg_type TEXT NOT NULL DEFAULT 'veg',          -- veg | nonveg | egg
  is_available INTEGER NOT NULL DEFAULT 1,       -- 0 = out of stock
  is_active INTEGER NOT NULL DEFAULT 1,          -- 0 = deactivated (hidden)
  is_favorite INTEGER NOT NULL DEFAULT 0, is_combo INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0, prep_minutes INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT, deleted_at TEXT
);
CREATE UNIQUE INDEX uq_products_code ON products(branch_id, code) WHERE deleted_at IS NULL;
CREATE INDEX idx_products_barcode ON products(barcode);
CREATE INDEX idx_products_name ON products(name COLLATE NOCASE);
CREATE INDEX idx_products_cat ON products(category_id, is_active);
CREATE INDEX idx_products_fav ON products(is_favorite) WHERE is_favorite = 1;

CREATE TABLE product_variants (          -- Half/Full (kind=portion), Small/Medium/Large (kind=size)
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'portion', name TEXT NOT NULL, price INTEGER NOT NULL,
  purchase_price INTEGER NOT NULL DEFAULT 0, code TEXT, barcode TEXT,
  is_default INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_variants_product ON product_variants(product_id);
CREATE INDEX idx_variants_barcode ON product_variants(barcode);

CREATE TABLE addon_groups (              -- "Extra Toppings", "Add-ons", "Spice level" ...
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL,
  min_select INTEGER NOT NULL DEFAULT 0, max_select INTEGER NOT NULL DEFAULT 0, -- 0 = unlimited
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE addons (
  id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES addon_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, veg_type TEXT NOT NULL DEFAULT 'veg',
  is_active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE product_addon_groups (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES addon_groups(id) ON DELETE CASCADE, PRIMARY KEY (product_id, group_id)
);
CREATE TABLE combo_items (
  id INTEGER PRIMARY KEY, combo_product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id), variant_id INTEGER, qty REAL NOT NULL DEFAULT 1
);
CREATE INDEX idx_combo_parent ON combo_items(combo_product_id);

-- ───────────────────────── FLOORS / TABLES ─────────────────────────
CREATE TABLE floors (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, UNIQUE(branch_id, name)
);
-- Occupied is DERIVED (an open order is linked through order_tables). 'reserved' is stored.
CREATE TABLE dining_tables (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, floor_id INTEGER NOT NULL REFERENCES floors(id),
  number TEXT NOT NULL, name TEXT, capacity INTEGER NOT NULL DEFAULT 4,
  is_reserved INTEGER NOT NULL DEFAULT 0, reserved_for TEXT, reserved_phone TEXT, reserved_at TEXT,
  qr_token TEXT NOT NULL UNIQUE, sort INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch_id, floor_id, number)
);
CREATE TABLE reservations (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, table_id INTEGER REFERENCES dining_tables(id),
  customer_name TEXT NOT NULL, phone TEXT, pax INTEGER, reserved_for TEXT NOT NULL, notes TEXT,
  status TEXT NOT NULL DEFAULT 'booked', created_by INTEGER, created_at TEXT NOT NULL -- booked|seated|cancelled|no_show
);

-- ───────────────────────── CUSTOMERS ─────────────────────────
CREATE TABLE customers (
  id INTEGER PRIMARY KEY, uuid TEXT, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL,
  phone TEXT, email TEXT, address TEXT, city TEXT, pincode TEXT, landmark TEXT, gstin TEXT,
  birthday TEXT, anniversary TEXT, loyalty_points INTEGER NOT NULL DEFAULT 0,
  wallet_balance INTEGER NOT NULL DEFAULT 0, outstanding INTEGER NOT NULL DEFAULT 0,
  total_spent INTEGER NOT NULL DEFAULT 0, visits INTEGER NOT NULL DEFAULT 0, last_visit_at TEXT,
  notes TEXT, is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX uq_customers_phone ON customers(branch_id, phone) WHERE phone IS NOT NULL AND phone <> '';
CREATE INDEX idx_customers_name ON customers(name COLLATE NOCASE);
-- kind: wallet | points | due. amount signed (+ increases balance of that kind).
CREATE TABLE customer_ledger (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), kind TEXT NOT NULL,
  amount INTEGER NOT NULL, balance_after INTEGER NOT NULL, reason TEXT NOT NULL,
  invoice_id INTEGER, user_id INTEGER, note TEXT, at TEXT NOT NULL, business_date TEXT NOT NULL
);
CREATE INDEX idx_cledger_cust ON customer_ledger(customer_id, kind, id);
CREATE TABLE customer_feedback (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), invoice_id INTEGER, order_id INTEGER,
  customer_name TEXT, rating INTEGER NOT NULL, food_rating INTEGER, service_rating INTEGER,
  comment TEXT, source TEXT NOT NULL DEFAULT 'pos', at TEXT NOT NULL
);

-- ───────────────────────── ORDERS / KOT / BILLING ─────────────────────────
CREATE TABLE orders (
  id INTEGER PRIMARY KEY, uuid TEXT NOT NULL, branch_id INTEGER NOT NULL DEFAULT 1, counter_id INTEGER,
  order_no TEXT NOT NULL, order_type TEXT NOT NULL DEFAULT 'dine_in',  -- dine_in|takeaway|delivery
  source TEXT NOT NULL DEFAULT 'pos',                                  -- pos|qr|waiter|online
  status TEXT NOT NULL DEFAULT 'open',                                 -- open|held|settled|cancelled
  table_id INTEGER REFERENCES dining_tables(id), customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT, customer_phone TEXT, delivery_address TEXT,
  waiter_id INTEGER REFERENCES users(id), created_by INTEGER REFERENCES users(id), pax INTEGER NOT NULL DEFAULT 1,
  discount_type TEXT, discount_value REAL NOT NULL DEFAULT 0, discount_reason TEXT,   -- percent|flat (bill-level)
  service_charge_enabled INTEGER NOT NULL DEFAULT 1, packing_charge INTEGER NOT NULL DEFAULT 0,
  delivery_charge INTEGER NOT NULL DEFAULT 0, notes TEXT,
  qr_pending INTEGER NOT NULL DEFAULT 0,        -- 1 = has un-reviewed QR items
  bill_requested INTEGER NOT NULL DEFAULT 0, bill_requested_at TEXT,
  opened_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT, business_date TEXT NOT NULL,
  cancel_reason TEXT, cancelled_by INTEGER
);
CREATE INDEX idx_orders_status ON orders(status, branch_id);
CREATE INDEX idx_orders_table ON orders(table_id, status);
CREATE INDEX idx_orders_date ON orders(business_date);
CREATE INDEX idx_orders_customer ON orders(customer_id);
-- Every table an open order occupies (primary table + merged tables).
CREATE TABLE order_tables (
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  table_id INTEGER NOT NULL REFERENCES dining_tables(id), is_primary INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (order_id, table_id)
);
CREATE INDEX idx_order_tables_table ON order_tables(table_id);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id), variant_id INTEGER,
  name TEXT NOT NULL, variant_name TEXT, code TEXT, hsn TEXT, veg_type TEXT NOT NULL DEFAULT 'veg',
  category_id INTEGER, kitchen_dept_id INTEGER,
  qty REAL NOT NULL, unit_price INTEGER NOT NULL,       -- price per unit EXCLUDING add-ons
  addons_total INTEGER NOT NULL DEFAULT 0,              -- per-unit sum of add-on prices
  discount_type TEXT, discount_value REAL NOT NULL DEFAULT 0,  -- item-level percent|flat (flat = total for line)
  tax_rate REAL NOT NULL DEFAULT 0, note TEXT, is_complimentary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',               -- pending (not sent to kitchen)|sent|cancelled
  kot_id INTEGER, invoiced_qty REAL NOT NULL DEFAULT 0, -- qty already billed in invoices (split billing)
  cancel_reason TEXT, cancelled_by INTEGER, cancelled_at TEXT,
  added_by INTEGER, created_at TEXT NOT NULL
);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_order_items_kot ON order_items(kot_id);
CREATE TABLE order_item_addons (
  id INTEGER PRIMARY KEY, order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  addon_id INTEGER, name TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, qty INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_oia_item ON order_item_addons(order_item_id);

CREATE TABLE kots (
  id INTEGER PRIMARY KEY, uuid TEXT NOT NULL, branch_id INTEGER NOT NULL DEFAULT 1,
  order_id INTEGER NOT NULL REFERENCES orders(id), kot_no TEXT NOT NULL, kot_seq INTEGER NOT NULL,
  department_id INTEGER REFERENCES kitchen_departments(id), department_name TEXT,
  table_label TEXT, order_type TEXT, waiter_name TEXT, order_no TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending|preparing|ready|served|cancelled
  kind TEXT NOT NULL DEFAULT 'new',         -- new|cancel (cancel slip for cancelled items)
  note TEXT, print_count INTEGER NOT NULL DEFAULT 0, created_by INTEGER,
  created_at TEXT NOT NULL, started_at TEXT, ready_at TEXT, served_at TEXT, business_date TEXT NOT NULL
);
CREATE INDEX idx_kots_status ON kots(status, department_id);
CREATE INDEX idx_kots_order ON kots(order_id);
CREATE INDEX idx_kots_date ON kots(business_date);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY, uuid TEXT NOT NULL, branch_id INTEGER NOT NULL DEFAULT 1, counter_id INTEGER,
  invoice_no TEXT NOT NULL, fy_label TEXT, order_id INTEGER REFERENCES orders(id),
  split_no INTEGER NOT NULL DEFAULT 1, split_label TEXT,
  order_type TEXT NOT NULL, table_id INTEGER, table_label TEXT, customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT, customer_phone TEXT, customer_gstin TEXT, delivery_address TEXT,
  cashier_id INTEGER, waiter_id INTEGER,
  is_gst INTEGER NOT NULL DEFAULT 1, tax_type TEXT NOT NULL DEFAULT 'intra',   -- intra (CGST+SGST) | inter (IGST)
  tax_inclusive INTEGER NOT NULL DEFAULT 0,
  gross_amount INTEGER NOT NULL DEFAULT 0,        -- sum of line gross (qty*(price+addons))
  item_discount INTEGER NOT NULL DEFAULT 0, bill_discount INTEGER NOT NULL DEFAULT 0,
  discount_type TEXT, discount_value REAL NOT NULL DEFAULT 0, discount_reason TEXT,
  taxable_amount INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0,
  igst INTEGER NOT NULL DEFAULT 0, service_charge INTEGER NOT NULL DEFAULT 0, service_charge_tax INTEGER NOT NULL DEFAULT 0,
  packing_charge INTEGER NOT NULL DEFAULT 0, delivery_charge INTEGER NOT NULL DEFAULT 0,
  round_off INTEGER NOT NULL DEFAULT 0, grand_total INTEGER NOT NULL DEFAULT 0,
  paid_amount INTEGER NOT NULL DEFAULT 0, due_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid',          -- unpaid|partial|paid|due (settled on credit)|cancelled
  stock_deducted INTEGER NOT NULL DEFAULT 0, print_count INTEGER NOT NULL DEFAULT 0,
  loyalty_earned INTEGER NOT NULL DEFAULT 0, loyalty_redeemed INTEGER NOT NULL DEFAULT 0, notes TEXT,
  created_at TEXT NOT NULL, settled_at TEXT, business_date TEXT NOT NULL,
  cancelled_at TEXT, cancelled_by INTEGER, cancel_reason TEXT, authorized_by INTEGER
);
CREATE UNIQUE INDEX uq_invoice_no ON invoices(branch_id, invoice_no);
CREATE INDEX idx_invoices_date ON invoices(business_date, status);
CREATE INDEX idx_invoices_order ON invoices(order_id);
CREATE INDEX idx_invoices_customer ON invoices(customer_id);
CREATE INDEX idx_invoices_status ON invoices(status);

CREATE TABLE invoice_items (
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  order_item_id INTEGER, product_id INTEGER, variant_id INTEGER, category_id INTEGER, kitchen_dept_id INTEGER,
  name TEXT NOT NULL, variant_name TEXT, hsn TEXT, veg_type TEXT,
  qty REAL NOT NULL, unit_price INTEGER NOT NULL, addons_total INTEGER NOT NULL DEFAULT 0,
  gross_amount INTEGER NOT NULL, discount_amount INTEGER NOT NULL DEFAULT 0,   -- item + allocated bill discount
  taxable_amount INTEGER NOT NULL, tax_rate REAL NOT NULL DEFAULT 0,
  cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL, purchase_price INTEGER NOT NULL DEFAULT 0, note TEXT
);
CREATE INDEX idx_invoice_items_inv ON invoice_items(invoice_id);
CREATE INDEX idx_invoice_items_prod ON invoice_items(product_id);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY, uuid TEXT, branch_id INTEGER NOT NULL DEFAULT 1, invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  method TEXT NOT NULL,        -- cash|upi|card|online|wallet|points|credit(not stored as payment) |other
  amount INTEGER NOT NULL,     -- amount applied to the bill (positive); refunds use is_refund=1
  tendered INTEGER, change_given INTEGER NOT NULL DEFAULT 0,
  reference TEXT, is_refund INTEGER NOT NULL DEFAULT 0, counter_id INTEGER, received_by INTEGER,
  created_at TEXT NOT NULL, business_date TEXT NOT NULL, note TEXT
);
CREATE INDEX idx_payments_inv ON payments(invoice_id);
CREATE INDEX idx_payments_date ON payments(business_date, method);

-- ───────────────────────── DELIVERY ─────────────────────────
CREATE TABLE delivery_boys (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, phone TEXT,
  vehicle TEXT, user_id INTEGER REFERENCES users(id), is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, order_id INTEGER NOT NULL REFERENCES orders(id),
  invoice_id INTEGER REFERENCES invoices(id), customer_id INTEGER, customer_name TEXT, phone TEXT,
  address TEXT NOT NULL, landmark TEXT, charge INTEGER NOT NULL DEFAULT 0,
  delivery_boy_id INTEGER REFERENCES delivery_boys(id),
  status TEXT NOT NULL DEFAULT 'new',         -- new|assigned|out_for_delivery|delivered|failed|cancelled
  payment_mode TEXT NOT NULL DEFAULT 'cod',   -- cod|online|prepaid
  cod_amount INTEGER NOT NULL DEFAULT 0, cod_collected INTEGER NOT NULL DEFAULT 0, cod_settled INTEGER NOT NULL DEFAULT 0,
  notes TEXT, created_at TEXT NOT NULL, assigned_at TEXT, picked_at TEXT, delivered_at TEXT, business_date TEXT NOT NULL
);
CREATE INDEX idx_deliveries_status ON deliveries(status);

-- ───────────────────────── INVENTORY / PURCHASE ─────────────────────────
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, contact_person TEXT, phone TEXT,
  email TEXT, address TEXT, gstin TEXT, opening_balance INTEGER NOT NULL DEFAULT 0, notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE raw_materials (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, code TEXT, name TEXT NOT NULL,
  category TEXT, unit TEXT NOT NULL DEFAULT 'kg',   -- base unit: kg|g|l|ml|pcs|dozen|pack...
  min_stock REAL NOT NULL DEFAULT 0, reorder_qty REAL NOT NULL DEFAULT 0,
  cost_price INTEGER NOT NULL DEFAULT 0,            -- weighted-average cost per base unit (paise)
  current_stock REAL NOT NULL DEFAULT 0,            -- cached sum of lots, maintained with every movement
  track_expiry INTEGER NOT NULL DEFAULT 0, shelf_life_days INTEGER, supplier_id INTEGER REFERENCES suppliers(id),
  is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_materials_name ON raw_materials(name COLLATE NOCASE);
CREATE TABLE stock_lots (
  id INTEGER PRIMARY KEY, material_id INTEGER NOT NULL REFERENCES raw_materials(id), batch_no TEXT,
  qty_in REAL NOT NULL, qty_remaining REAL NOT NULL, unit_cost INTEGER NOT NULL DEFAULT 0,
  expiry_date TEXT, received_at TEXT NOT NULL, source TEXT, purchase_id INTEGER
);
CREATE INDEX idx_lots_material ON stock_lots(material_id, qty_remaining);
CREATE INDEX idx_lots_expiry ON stock_lots(expiry_date) WHERE qty_remaining > 0;
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, material_id INTEGER NOT NULL REFERENCES raw_materials(id),
  lot_id INTEGER, type TEXT NOT NULL,   -- opening|purchase|purchase_return|stock_in|stock_out|sale|sale_reversal|wastage|adjustment|audit
  qty REAL NOT NULL,                     -- signed: + adds stock, - removes
  unit_cost INTEGER NOT NULL DEFAULT 0, balance_after REAL NOT NULL DEFAULT 0,
  ref_type TEXT, ref_id INTEGER, reason TEXT, note TEXT, user_id INTEGER, at TEXT NOT NULL, business_date TEXT NOT NULL
);
CREATE INDEX idx_stockmov_mat ON stock_movements(material_id, id);
CREATE INDEX idx_stockmov_date ON stock_movements(business_date, type);
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id INTEGER, notes TEXT, UNIQUE(product_id, variant_id)
);
CREATE TABLE recipe_items (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES raw_materials(id), qty REAL NOT NULL
);
CREATE TABLE stock_audits (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  started_at TEXT NOT NULL, completed_at TEXT, user_id INTEGER, note TEXT
);
CREATE TABLE stock_audit_items (
  id INTEGER PRIMARY KEY, audit_id INTEGER NOT NULL REFERENCES stock_audits(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES raw_materials(id), system_qty REAL NOT NULL, counted_qty REAL,
  diff_qty REAL, unit_cost INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE purchases (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, purchase_no TEXT NOT NULL, supplier_invoice_no TEXT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id), date TEXT NOT NULL,
  subtotal INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, tax INTEGER NOT NULL DEFAULT 0,
  other_charges INTEGER NOT NULL DEFAULT 0, round_off INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'received',  -- received|cancelled
  notes TEXT, created_by INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES raw_materials(id), qty REAL NOT NULL, unit_cost INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0, tax_rate REAL NOT NULL DEFAULT 0, tax_amount INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL, batch_no TEXT, expiry_date TEXT, returned_qty REAL NOT NULL DEFAULT 0
);
CREATE TABLE purchase_returns (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, return_no TEXT NOT NULL, supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  purchase_id INTEGER REFERENCES purchases(id), date TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0,
  reason TEXT, created_by INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE purchase_return_items (
  id INTEGER PRIMARY KEY, return_id INTEGER NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
  purchase_item_id INTEGER, material_id INTEGER NOT NULL REFERENCES raw_materials(id), qty REAL NOT NULL,
  unit_cost INTEGER NOT NULL, total INTEGER NOT NULL
);
CREATE TABLE supplier_payments (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  purchase_id INTEGER REFERENCES purchases(id), amount INTEGER NOT NULL, method TEXT NOT NULL DEFAULT 'cash',
  reference TEXT, date TEXT NOT NULL, notes TEXT, expense_id INTEGER, created_by INTEGER, created_at TEXT NOT NULL
);

-- ───────────────────────── EXPENSES / CASH ─────────────────────────
CREATE TABLE expense_categories (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, is_system INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1, UNIQUE(branch_id, name)
);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  date TEXT NOT NULL, amount INTEGER NOT NULL, payment_method TEXT NOT NULL DEFAULT 'cash',
  paid_to TEXT, description TEXT, reference TEXT, source TEXT NOT NULL DEFAULT 'manual', -- manual|salary|supplier|petty
  source_id INTEGER, user_id INTEGER, created_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX idx_expenses_date ON expenses(date);
CREATE TABLE cash_entries (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, counter_id INTEGER, shift_id INTEGER,
  type TEXT NOT NULL,        -- cash_in|cash_out|petty_cash|opening
  amount INTEGER NOT NULL, note TEXT, user_id INTEGER, at TEXT NOT NULL, business_date TEXT NOT NULL
);
CREATE INDEX idx_cash_date ON cash_entries(business_date);
CREATE TABLE shifts (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, counter_id INTEGER, user_id INTEGER NOT NULL,
  opened_at TEXT NOT NULL, closed_at TEXT, opening_cash INTEGER NOT NULL DEFAULT 0,
  expected_cash INTEGER, counted_cash INTEGER, difference INTEGER, note TEXT, business_date TEXT NOT NULL
);

-- ───────────────────────── HARDWARE / PRINTING ─────────────────────────
CREATE TABLE printers (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL,
  connection TEXT NOT NULL,       -- windows (installed printer name; covers USB/Bluetooth) | lan (ip:port) | serial (COMx) | file
  address TEXT NOT NULL, paper_width INTEGER NOT NULL DEFAULT 80, chars_per_line INTEGER NOT NULL DEFAULT 42,
  purpose TEXT NOT NULL DEFAULT 'kot',        -- bill|kot|both
  is_default_bill INTEGER NOT NULL DEFAULT 0, auto_cut INTEGER NOT NULL DEFAULT 1, open_drawer INTEGER NOT NULL DEFAULT 0,
  copies INTEGER NOT NULL DEFAULT 1, codepage TEXT, is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE print_jobs (
  id INTEGER PRIMARY KEY, printer_id INTEGER, type TEXT NOT NULL, ref_id INTEGER, status TEXT NOT NULL,
  error TEXT, attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, user_id INTEGER
);
CREATE INDEX idx_print_jobs_status ON print_jobs(status);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
  ref_type TEXT, ref_id INTEGER, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
`

export const migrations: Migration[] = [{ version: 1, name: 'initial schema', sql: M1 }]
