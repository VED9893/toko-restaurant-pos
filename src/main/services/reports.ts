import ExcelJS from 'exceljs'
import { getDb } from '../db/database'
import { rpc } from '../core/rpc'
import { host } from '../core/host'
import { businessDate } from '../core/util'
import { fmtMoney, toRupees } from '../../shared/money'
import { reportHtml } from '../printing/templates'

export function registerReportServices(): void {
  // ───────────── Dashboard KPIs & Charts ─────────────
  rpc('dashboard.summary', { perm: 'dashboard.view' }, (_ctx, a: { period?: 'daily' | 'weekly' | 'monthly' }) => {
    const db = getDb()
    const today = businessDate()

    const sales = db
      .prepare(
        `SELECT COUNT(*) totalOrders, COALESCE(SUM(grand_total),0) totalSales,
                COALESCE(SUM(CASE WHEN status IN ('unpaid','partial') THEN due_amount ELSE 0 END),0) pendingBillsAmt,
                SUM(CASE WHEN status IN ('unpaid','partial') THEN 1 ELSE 0 END) pendingBillsCount
         FROM invoices WHERE business_date=? AND status!='cancelled'`
      )
      .get(today) as any

    const payRows = db
      .prepare(
        `SELECT method, COALESCE(SUM(amount),0) total FROM payments
         WHERE business_date=? AND is_refund=0 GROUP BY method`
      )
      .all(today) as { method: string; total: number }[]
    const payMap = Object.fromEntries(payRows.map((p) => [p.method, p.total]))

    const totalTables = (db.prepare('SELECT COUNT(*) n FROM dining_tables WHERE is_active=1').get() as { n: number }).n
    const runningTables = (
      db
        .prepare("SELECT COUNT(DISTINCT ot.table_id) n FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE o.status IN ('open','held')")
        .get() as { n: number }
    ).n
    const activeOrders = (db.prepare("SELECT COUNT(*) n FROM orders WHERE status IN ('open','held')").get() as { n: number }).n

    const expenses = (db.prepare('SELECT COALESCE(SUM(amount),0) t FROM expenses WHERE date=? AND deleted_at IS NULL').get(today) as { t: number }).t

    const topItems = db
      .prepare(
        `SELECT ii.name, SUM(ii.qty) qty, SUM(ii.total) revenue
         FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id
         WHERE i.business_date>=date(?,'-30 day') AND i.status!='cancelled'
         GROUP BY ii.name ORDER BY revenue DESC LIMIT 8`
      )
      .all(today)

    const days = a?.period === 'monthly' ? 30 : a?.period === 'weekly' ? 7 : 14
    const salesGraph = db
      .prepare(
        `SELECT business_date date, COUNT(*) bills, COALESCE(SUM(grand_total),0) sales
         FROM invoices WHERE business_date>=date(?, ?) AND status!='cancelled'
         GROUP BY business_date ORDER BY business_date ASC`
      )
      .all(today, `-${days - 1} day`)

    const lowStockCount = (db.prepare('SELECT COUNT(*) n FROM raw_materials WHERE is_active=1 AND min_stock>0 AND current_stock<=min_stock').get() as { n: number }).n

    return {
      today,
      todaySales: sales.totalSales,
      totalOrders: sales.totalOrders,
      activeOrders,
      runningTables,
      availableTables: Math.max(0, totalTables - runningTables),
      totalTables,
      pendingBillsCount: sales.pendingBillsCount || 0,
      pendingBillsAmount: sales.pendingBillsAmt || 0,
      cashCollection: payMap.cash || 0,
      upiCollection: payMap.upi || 0,
      cardCollection: payMap.card || 0,
      onlineCollection: (payMap.online || 0) + (payMap.card || 0),
      expenses,
      lowStockCount,
      topItems,
      salesGraph
    }
  })

  // ───────────── Comprehensive Reports ─────────────
  rpc('reports.run', { perm: 'reports.view' }, (_ctx, a: { type: string; from?: string; to?: string }) => {
    const db = getDb()
    const to = a?.to || businessDate()
    const from = a?.from || to

    switch (a.type) {
      case 'daily_sales':
        return db
          .prepare(
            `SELECT i.business_date date, COUNT(*) bills,
                    COALESCE((SELECT SUM(ii.qty) FROM invoice_items ii JOIN invoices i2 ON i2.id=ii.invoice_id WHERE i2.business_date=i.business_date AND i2.status!='cancelled'),0) itemsSold,
                    SUM(i.gross_amount) gross, SUM(i.item_discount+i.bill_discount) discount,
                    SUM(i.cgst+i.sgst+i.igst) gst, SUM(i.grand_total) netSales, SUM(i.paid_amount) collected, SUM(i.due_amount) due
             FROM invoices i WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled'
             GROUP BY i.business_date ORDER BY i.business_date DESC`
          )
          .all(from, to)
      case 'monthly_sales':
        return db
          .prepare(
            `SELECT substr(business_date,1,7) month, COUNT(*) bills, SUM(gross_amount) gross, SUM(item_discount+bill_discount) discount,
                    SUM(cgst+sgst+igst) gst, SUM(grand_total) netSales
             FROM invoices WHERE business_date BETWEEN ? AND ? AND status!='cancelled'
             GROUP BY substr(business_date,1,7) ORDER BY month DESC`
          )
          .all(from, to)
      case 'annual_sales':
        return db
          .prepare(
            `SELECT substr(business_date,1,4) year, COUNT(*) bills, SUM(cgst+sgst+igst) gst, SUM(grand_total) netSales
             FROM invoices WHERE status!='cancelled' GROUP BY substr(business_date,1,4) ORDER BY year DESC`
          )
          .all()
      case 'item_sales':
        return db
          .prepare(
            `SELECT ii.name, COALESCE(c.name,'-') category, SUM(ii.qty) qty, SUM(ii.gross_amount) gross,
                    SUM(ii.discount_amount) discount, SUM(ii.cgst+ii.sgst+ii.igst) gst, SUM(ii.total) revenue
             FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id LEFT JOIN categories c ON c.id=ii.category_id
             WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled'
             GROUP BY ii.name, c.name ORDER BY revenue DESC`
          )
          .all(from, to)
      case 'category_sales':
        return db
          .prepare(
            `SELECT COALESCE(c.name,'Uncategorized') category, SUM(ii.qty) qty, SUM(ii.total) revenue
             FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id LEFT JOIN categories c ON c.id=ii.category_id
             WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled'
             GROUP BY c.name ORDER BY revenue DESC`
          )
          .all(from, to)
      case 'table_sales':
        return db
          .prepare(
            `SELECT COALESCE(table_label, order_type) tableLabel, COUNT(*) bills, SUM(grand_total) revenue
             FROM invoices WHERE business_date BETWEEN ? AND ? AND status!='cancelled'
             GROUP BY COALESCE(table_label, order_type) ORDER BY revenue DESC`
          )
          .all(from, to)
      case 'waiter_sales':
        return db
          .prepare(
            `SELECT COALESCE(u.name,'Unassigned') waiter, COUNT(*) bills, SUM(i.grand_total) revenue
             FROM invoices i LEFT JOIN users u ON u.id=i.waiter_id
             WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled'
             GROUP BY u.name ORDER BY revenue DESC`
          )
          .all(from, to)
      case 'cashier_sales':
        return db
          .prepare(
            `SELECT COALESCE(u.name,'System') cashier, COUNT(*) bills, SUM(i.grand_total) revenue, SUM(i.paid_amount) collected
             FROM invoices i LEFT JOIN users u ON u.id=i.cashier_id
             WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled'
             GROUP BY u.name ORDER BY revenue DESC`
          )
          .all(from, to)
      case 'payment_wise':
        return db
          .prepare(
            `SELECT method, COUNT(*) count, SUM(amount) total
             FROM payments WHERE business_date BETWEEN ? AND ? AND is_refund=0
             GROUP BY method ORDER BY total DESC`
          )
          .all(from, to)
      case 'gst_report':
        return db
          .prepare(
            `SELECT ii.tax_rate gstRate, COALESCE(ii.hsn,'-') hsn, SUM(ii.taxable_amount) taxable,
                    SUM(ii.cgst) cgst, SUM(ii.sgst) sgst, SUM(ii.igst) igst, SUM(ii.cgst+ii.sgst+ii.igst) totalGst
             FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id
             WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled' AND i.is_gst=1
             GROUP BY ii.tax_rate, ii.hsn ORDER BY ii.tax_rate`
          )
          .all(from, to)
      case 'cancelled_bills':
        return db
          .prepare(
            `SELECT i.invoice_no invoiceNo, i.business_date date, i.grand_total amount, i.cancel_reason reason,
                    u.name cancelledBy, a.name authorizedBy, i.cancelled_at cancelledAt
             FROM invoices i LEFT JOIN users u ON u.id=i.cancelled_by LEFT JOIN users a ON a.id=i.authorized_by
             WHERE i.business_date BETWEEN ? AND ? AND i.status='cancelled' ORDER BY i.id DESC`
          )
          .all(from, to)
      case 'discounts':
        return db
          .prepare(
            `SELECT invoice_no invoiceNo, business_date date, gross_amount gross, item_discount itemDiscount,
                    bill_discount billDiscount, discount_reason reason, grand_total netTotal
             FROM invoices WHERE business_date BETWEEN ? AND ? AND status!='cancelled' AND (item_discount+bill_discount)>0
             ORDER BY id DESC`
          )
          .all(from, to)
      case 'purchases':
        return db
          .prepare(
            `SELECT p.purchase_no purchaseNo, p.date, s.name supplier, p.subtotal, p.tax, p.total, p.paid
             FROM purchases p JOIN suppliers s ON s.id=p.supplier_id
             WHERE p.date BETWEEN ? AND ? AND p.status='received' ORDER BY p.date DESC`
          )
          .all(from, to)
      case 'stock':
        return db
          .prepare(
            `SELECT name, category, unit, current_stock currentStock, min_stock minStock, cost_price costPrice,
                    ROUND(current_stock * cost_price) stockValue
             FROM raw_materials WHERE is_active=1 ORDER BY name`
          )
          .all()
      case 'expenses':
        return db
          .prepare(
            `SELECT c.name category, COUNT(*) entries, SUM(e.amount) total
             FROM expenses e JOIN expense_categories c ON c.id=e.category_id
             WHERE e.date BETWEEN ? AND ? AND e.deleted_at IS NULL
             GROUP BY c.name ORDER BY total DESC`
          )
          .all(from, to)
      case 'profit_loss': {
        const rev = (db.prepare("SELECT COALESCE(SUM(taxable_amount),0) t, COALESCE(SUM(grand_total),0) g FROM invoices WHERE business_date BETWEEN ? AND ? AND status!='cancelled'").get(from, to) as any)
        const cogs = (db.prepare("SELECT COALESCE(SUM(ROUND(ii.qty * ii.purchase_price)),0) c FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled'").get(from, to) as any).c
        const purch = (db.prepare("SELECT COALESCE(SUM(total),0) p FROM purchases WHERE date BETWEEN ? AND ? AND status='received'").get(from, to) as any).p
        const exp = (db.prepare('SELECT COALESCE(SUM(amount),0) e FROM expenses WHERE date BETWEEN ? AND ? AND deleted_at IS NULL').get(from, to) as any).e
        return [
          { metric: 'Gross Revenue (incl. GST)', amount: rev.g },
          { metric: 'Net Taxable Sales', amount: rev.t },
          { metric: 'Estimated Food Cost (COGS)', amount: cogs },
          { metric: 'Raw Material Purchases', amount: purch },
          { metric: 'Operating Expenses', amount: exp },
          { metric: 'Gross Profit (Sales - COGS)', amount: rev.t - cogs },
          { metric: 'Net Profit (Sales - COGS - Expenses)', amount: rev.t - cogs - exp }
        ]
      }
      default:
        return []
    }
  })

  rpc('reports.export', { perm: 'reports.export' }, async (_ctx, a: {
    format: 'excel' | 'pdf'; title: string; subtitle?: string; columns: string[]; rows: (string | number)[][]; path?: string
  }) => {
    const ext = a.format === 'pdf' ? 'pdf' : 'xlsx'
    const dest =
      a.path ||
      (await host.pickSaveFile({
        title: `Export ${a.title}`,
        defaultPath: `toko-${a.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
      }))
    if (!dest) return null
    if (a.format === 'excel') {
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet(a.title.slice(0, 30))
      ws.addRow(a.columns)
      for (const r of a.rows) ws.addRow(r)
      await wb.xlsx.writeFile(dest)
    } else {
      await host.htmlToPdf(reportHtml(a.title, a.subtitle || '', a.columns, a.rows), dest, { landscape: a.columns.length > 6 })
    }
    return { path: dest }
  })

  // 1-Click Complete All-in-One Multi-Sheet Excel Report (Daily Sales + Items Sold + Payments + GST + Expenses)
  rpc('reports.exportFullWorkbook', { perm: 'reports.export' }, async (_ctx, a: { from?: string; to?: string; path?: string }) => {
    const db = getDb()
    const to = a?.to || businessDate()
    const from = a?.from || to
    const dest =
      a?.path ||
      (await host.pickSaveFile({
        title: 'Save Complete Business Report (Excel)',
        defaultPath: `TOKO-Full-Report-${from}-to-${to}.xlsx`,
        filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
      }))
    if (!dest) return null

    const wb = new ExcelJS.Workbook()

    const addSheet = (name: string, headers: string[], rows: (string | number)[][]) => {
      const ws = wb.addWorksheet(name)
      ws.addRow(headers)
      for (const r of rows) ws.addRow(r)
    }

    const daily = db.prepare(
      `SELECT i.business_date date, COUNT(*) bills,
              COALESCE((SELECT SUM(ii.qty) FROM invoice_items ii JOIN invoices i2 ON i2.id=ii.invoice_id WHERE i2.business_date=i.business_date AND i2.status!='cancelled'),0) itemsSold,
              SUM(i.gross_amount) gross, SUM(i.item_discount+i.bill_discount) discount, SUM(i.cgst+i.sgst+i.igst) gst, SUM(i.grand_total) netSales
       FROM invoices i WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled' GROUP BY i.business_date ORDER BY i.business_date DESC`
    ).all(from, to) as any[]
    addSheet('Daily Sales', ['Date', 'Bills', 'Items Sold', 'Gross (₹)', 'Discount (₹)', 'GST (₹)', 'Net Sales (₹)'],
      daily.map((r) => [r.date, r.bills, r.itemsSold, toRupees(r.gross), toRupees(r.discount), toRupees(r.gst), toRupees(r.netSales)]))

    const items = db.prepare(
      `SELECT ii.name, COALESCE(c.name,'-') category, SUM(ii.qty) qty, SUM(ii.total) revenue
       FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id LEFT JOIN categories c ON c.id=ii.category_id
       WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled' GROUP BY ii.name, c.name ORDER BY qty DESC`
    ).all(from, to) as any[]
    addSheet('Items Sold', ['Item Name', 'Category', 'Quantity Sold', 'Revenue (₹)'],
      items.map((r) => [r.name, r.category, r.qty, toRupees(r.revenue)]))

    const pays = db.prepare(
      `SELECT method, COUNT(*) count, SUM(amount) total FROM payments WHERE business_date BETWEEN ? AND ? AND is_refund=0 GROUP BY method`
    ).all(from, to) as any[]
    addSheet('Payments', ['Payment Method', 'Transactions', 'Amount (₹)'],
      pays.map((r) => [String(r.method).toUpperCase(), r.count, toRupees(r.total)]))

    const gst = db.prepare(
      `SELECT ii.tax_rate rate, COALESCE(ii.hsn,'-') hsn, SUM(ii.taxable_amount) taxable, SUM(ii.cgst) cgst, SUM(ii.sgst) sgst, SUM(ii.igst) igst
       FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.business_date BETWEEN ? AND ? AND i.status!='cancelled' AND i.is_gst=1 GROUP BY ii.tax_rate, ii.hsn`
    ).all(from, to) as any[]
    addSheet('GST Summary', ['GST %', 'HSN', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)'],
      gst.map((r) => [r.rate, r.hsn, toRupees(r.taxable), toRupees(r.cgst), toRupees(r.sgst), toRupees(r.igst)]))

    const exps = db.prepare(
      `SELECT e.date, c.name category, e.paid_to paidTo, e.description, e.amount FROM expenses e JOIN expense_categories c ON c.id=e.category_id WHERE e.date BETWEEN ? AND ? AND e.deleted_at IS NULL ORDER BY e.date DESC`
    ).all(from, to) as any[]
    addSheet('Expenses', ['Date', 'Category', 'Paid To', 'Description', 'Amount (₹)'],
      exps.map((r) => [r.date, r.category, r.paidTo || '', r.description || '', toRupees(r.amount)]))

    await wb.xlsx.writeFile(dest)
    return { path: dest }
  })
  void fmtMoney
  void toRupees
}
