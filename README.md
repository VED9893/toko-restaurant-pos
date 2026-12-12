# TOKO Restaurant POS

Complete offline-first Windows Desktop Restaurant POS & Management Software built with **Electron + React + TypeScript + SQLite**.

## Windows 10 / 11 Desktop Installation

### Option 1: Install using the Windows `.exe` Installer
1. Copy `dist/TOKO-Restaurant-POS-Setup-1.0.0.exe` to your Windows 10 or Windows 11 PC.
2. Double-click the `.exe` file (if Windows SmartScreen appears, click **More info → Run anyway**).
3. Follow the installer wizard (**Next → Install**).
4. A **TOKO Restaurant POS** shortcut will be created on your Desktop and Start Menu.
5. Launch **TOKO Restaurant POS**, complete the first-time Restaurant & Admin setup wizard, and start billing offline!

### Option 2: Build from Source on Windows
Requires **Node.js 22+**.
```bash
npm install
npm run typecheck
npm test
npm run dist:win
```
The Windows installer will be created in `dist/TOKO-Restaurant-POS-Setup-1.0.0.exe`.

## Modules Included
- **Dashboard**: Today's Sales, Orders, Running/Available Tables, Pending Bills, Cash/UPI/Card/Online Collections, Expenses, Sales Graph, Top Selling Items.
- **Table Management**: Unlimited Floors & Tables, Custom Names, Capacity, Reserve, Running Timer, Change Table, Merge Tables, Transfer Items, Table History, Auto-free on Settlement.
- **POS Billing Screen**: Fast 3-panel touchscreen POS (Left: Floors/Tables/Dine-in/Takeaway/Delivery, Center: Categories/Veg-NonVeg/Favorites/Barcode Search/Product Grid, Right: Cart/Qty/Item Discount/Add-ons/Instructions/GST/Totals, Bottom: Save, Hold, Send KOT, Print KOT, Print Bill, Payment, Split Bill, Cancel).
- **KOT & Kitchen Display System (KDS)**: Unique KOT numbers, multiple KOTs per table, department-wise routing (Chinese, South Indian, North Indian, Tandoor, Beverages, Bakery, Fast Food), Cancel KOT with authorization, Reprint, Live KDS with timers & sound alert.
- **Menu & Product Master**: 50,000+ products pagination, Half/Full/Size variants, Add-ons & Toppings, Combos, Bulk Edit, Excel Import/Export, PDF Export.
- **Billing & Payment**: GST (CGST/SGST/IGST) & Non-GST invoices, Multi-payment (Cash/UPI/Card/Online/Wallet/Points), Partial Payment, Credit/Due billing, Split Bill (Equal/By Items/By Amount), Duplicate Print, WhatsApp Share, Cancel with Authorization.
- **QR Ordering**: Built-in LAN HTTP server, unique QR per table, mobile customer menu, live kitchen status, POS confirmation.
- **Inventory & Purchases**: Raw materials, FIFO lots, Expiry alerts, Recipes with automatic stock deduction on sale & reversal on cancel, Physical Stock Audit, Suppliers, Purchase Entry/Return, Supplier Ledger.
- **Customers, Delivery, Expenses & Staff**: CRM with Wallet & Loyalty, Delivery Boy assignment & COD, Daily Expenses & Cashbook, Staff/Waiter PINs, Role Permissions, Attendance, Salary, Activity & Login Logs.
- **Reports, Printers & Settings**: 16 Business Reports with Excel & PDF export, ESC/POS Thermal (USB/Bluetooth/LAN) & Cash Drawer support, Automatic SQLite Backup & Recovery, Auto-Update architecture.
