import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, businessDate, logActivity, nextSeq, nowIso, padNo, v } from '../core/util'
import { adjustMaterialStock } from './inventory'

export function registerPurchaseServices(): void {
  // ───────────── suppliers ─────────────
  rpc('purchases.suppliers', { perm: 'purchase.view' }, () =>
    getDb()
      .prepare(
        `SELECT s.*,
                COALESCE((SELECT SUM(total) FROM purchases p WHERE p.supplier_id=s.id AND p.status='received'),0) totalPurchased,
                COALESCE((SELECT SUM(total) FROM purchase_returns pr WHERE pr.supplier_id=s.id),0) totalReturned,
                COALESCE((SELECT SUM(amount) FROM supplier_payments sp WHERE sp.supplier_id=s.id),0) totalPaid
         FROM suppliers s WHERE s.is_active=1 ORDER BY s.name COLLATE NOCASE`
      )
      .all()
      .map((s: any) => ({
        ...s,
        outstanding: s.opening_balance + s.totalPurchased - s.totalReturned - s.totalPaid
      }))
  )

  rpc('purchases.saveSupplier', { perm: 'purchase.edit' }, (ctx, a: {
    id?: number; name: string; contactPerson?: string; phone?: string; email?: string; address?: string
    gstin?: string; openingBalance?: number; notes?: string
  }) => {
    const db = getDb()
    const name = v.str(a.name, 'Supplier name', { max: 100 })
    const ob = v.money(a.openingBalance ?? 0, 'Opening balance', { allowNegative: true })
    if (a.id) {
      db.prepare('UPDATE suppliers SET name=?, contact_person=?, phone=?, email=?, address=?, gstin=?, opening_balance=?, notes=? WHERE id=?').run(
        name, a.contactPerson || null, a.phone || null, a.email || null, a.address || null, a.gstin || null, ob, a.notes || null, a.id
      )
      return a.id
    }
    const r = db
      .prepare('INSERT INTO suppliers(branch_id,name,contact_person,phone,email,address,gstin,opening_balance,notes) VALUES (1,?,?,?,?,?,?,?,?)')
      .run(name, a.contactPerson || null, a.phone || null, a.email || null, a.address || null, a.gstin || null, ob, a.notes || null)
    logActivity(ctx.userId, 'supplier.create', 'supplier', Number(r.lastInsertRowid), { name })
    return Number(r.lastInsertRowid)
  })

  // ───────────── purchase invoices ─────────────
  rpc('purchases.list', { perm: 'purchase.view' }, (_ctx, a: { supplierId?: number; from?: string; to?: string }) => {
    const conds: string[] = []
    const params: unknown[] = []
    if (a?.supplierId) { conds.push('p.supplier_id=?'); params.push(a.supplierId) }
    if (a?.from) { conds.push('p.date>=?'); params.push(a.from) }
    if (a?.to) { conds.push('p.date<=?'); params.push(a.to) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return getDb()
      .prepare(
        `SELECT p.*, s.name supplierName FROM purchases p JOIN suppliers s ON s.id=p.supplier_id
         ${where} ORDER BY p.id DESC LIMIT 200`
      )
      .all(...params)
  })

  rpc('purchases.create', { perm: 'purchase.edit' }, (ctx, a: {
    supplierId: number; supplierInvoiceNo?: string; date?: string; discount?: number; otherCharges?: number
    paid?: number; paymentMethod?: string; notes?: string
    items: { materialId: number; qty: number; unitCost: number; taxRate?: number; batchNo?: string; expiryDate?: string }[]
  }) => {
    if (!a.items?.length) throw new AppError('Add at least one raw material item', 'VALIDATION')
    const db = getDb()
    const date = a.date || businessDate()
    const now = nowIso()

    const pid = tx(() => {
      const seq = nextSeq('purchase', date.slice(0, 7))
      const purchaseNo = `PO-${date.replace(/-/g, '').slice(2, 6)}-${padNo(seq, 4)}`
      let subtotal = 0
      let tax = 0
      const resolved = a.items.map((it) => {
        const qty = v.num(it.qty, 'Qty', { min: 0.001 })
        const unitCost = v.money(it.unitCost, 'Unit cost')
        const lineSub = Math.round(qty * unitCost)
        const taxAmt = Math.round((lineSub * (Number(it.taxRate) || 0)) / 100)
        subtotal += lineSub
        tax += taxAmt
        return { ...it, qty, unitCost, taxRate: Number(it.taxRate) || 0, taxAmt, total: lineSub + taxAmt }
      })
      const discount = v.money(a.discount ?? 0, 'Discount')
      const other = v.money(a.otherCharges ?? 0, 'Other charges')
      const total = Math.max(0, subtotal - discount + tax + other)
      const paid = Math.min(total, v.money(a.paid ?? 0, 'Paid amount'))

      const r = db
        .prepare(
          `INSERT INTO purchases(branch_id,purchase_no,supplier_invoice_no,supplier_id,date,subtotal,discount,tax,other_charges,total,paid,status,notes,created_by,created_at)
           VALUES (1,?,?,?,?,?,?,?,?,?,?,'received',?,?,?)`
        )
        .run(purchaseNo, a.supplierInvoiceNo || null, a.supplierId, date, subtotal, discount, tax, other, total, paid, a.notes || null, ctx.userId, now)
      const id = Number(r.lastInsertRowid)

      const ins = db.prepare(
        'INSERT INTO purchase_items(purchase_id,material_id,qty,unit_cost,tax_rate,tax_amount,total,batch_no,expiry_date) VALUES (?,?,?,?,?,?,?,?,?)'
      )
      for (const it of resolved) {
        ins.run(id, it.materialId, it.qty, it.unitCost, it.taxRate, it.taxAmt, it.total, it.batchNo || null, it.expiryDate || null)
        adjustMaterialStock({
          materialId: it.materialId, qty: it.qty, type: 'purchase', unitCost: it.unitCost,
          batchNo: it.batchNo, expiryDate: it.expiryDate, refType: 'purchase', refId: id, purchaseId: id, userId: ctx.userId
        })
      }

      if (paid > 0) {
        db.prepare(
          'INSERT INTO supplier_payments(branch_id,supplier_id,purchase_id,amount,method,date,notes,created_by,created_at) VALUES (1,?,?,?,?,?,?,?,?)'
        ).run(a.supplierId, id, paid, a.paymentMethod || 'cash', date, `Against ${purchaseNo}`, ctx.userId, now)
      }
      return id
    })

    logActivity(ctx.userId, 'purchase.create', 'purchase', pid)
    emit('inventory.changed')
    emit('purchases.changed')
    return pid
  })

  // ───────────── purchase return ─────────────
  rpc('purchases.return', { perm: 'purchase.edit' }, (ctx, a: {
    supplierId: number; purchaseId?: number; reason?: string
    items: { materialId: number; qty: number; unitCost: number }[]
  }) => {
    if (!a.items?.length) throw new AppError('Add items to return', 'VALIDATION')
    const db = getDb()
    const date = businessDate()
    const now = nowIso()
    const rid = tx(() => {
      const seq = nextSeq('purchase_return', date.slice(0, 7))
      const returnNo = `PR-${date.replace(/-/g, '').slice(2, 6)}-${padNo(seq, 4)}`
      const total = a.items.reduce((s, i) => s + Math.round(i.qty * i.unitCost), 0)
      const r = db
        .prepare('INSERT INTO purchase_returns(branch_id,return_no,supplier_id,purchase_id,date,total,reason,created_by,created_at) VALUES (1,?,?,?,?,?,?,?,?)')
        .run(returnNo, a.supplierId, a.purchaseId || null, date, total, a.reason || null, ctx.userId, now)
      const id = Number(r.lastInsertRowid)
      const ins = db.prepare('INSERT INTO purchase_return_items(return_id,material_id,qty,unit_cost,total) VALUES (?,?,?,?,?)')
      for (const it of a.items) {
        ins.run(id, it.materialId, it.qty, it.unitCost, Math.round(it.qty * it.unitCost))
        adjustMaterialStock({ materialId: it.materialId, qty: -Math.abs(it.qty), type: 'purchase_return', unitCost: it.unitCost, refType: 'purchase_return', refId: id, reason: a.reason, userId: ctx.userId })
      }
      return id
    })
    logActivity(ctx.userId, 'purchase.return', 'purchase_return', rid)
    emit('inventory.changed')
    emit('purchases.changed')
    return rid
  })

  // ───────────── supplier payment & ledger ─────────────
  rpc('purchases.paySupplier', { perm: 'purchase.edit' }, (ctx, a: {
    supplierId: number; amount: number; method?: string; reference?: string; date?: string; notes?: string
  }) => {
    const amt = v.money(a.amount, 'Payment amount')
    if (amt <= 0) throw new AppError('Payment amount must be greater than zero', 'VALIDATION')
    const db = getDb()
    const date = a.date || businessDate()
    const now = nowIso()
    const id = tx(() => {
      const r = db
        .prepare('INSERT INTO supplier_payments(branch_id,supplier_id,amount,method,reference,date,notes,created_by,created_at) VALUES (1,?,?,?,?,?,?,?,?)')
        .run(a.supplierId, amt, a.method || 'cash', a.reference || null, date, a.notes || null, ctx.userId, now)
      return Number(r.lastInsertRowid)
    })
    logActivity(ctx.userId, 'supplier.payment', 'supplier', a.supplierId, { amount: amt })
    emit('purchases.changed')
    return id
  })

  rpc('purchases.supplierLedger', { perm: 'purchase.view' }, (_ctx, a: { supplierId: number }) => {
    const db = getDb()
    const p = db.prepare("SELECT date, purchase_no ref, 'Purchase' type, total debit, 0 credit, notes FROM purchases WHERE supplier_id=? AND status='received'").all(a.supplierId) as any[]
    const r = db.prepare("SELECT date, return_no ref, 'Return' type, 0 debit, total credit, reason notes FROM purchase_returns WHERE supplier_id=?").all(a.supplierId) as any[]
    const pay = db.prepare("SELECT date, COALESCE(reference, method) ref, 'Payment' type, 0 debit, amount credit, notes FROM supplier_payments WHERE supplier_id=?").all(a.supplierId) as any[]
    return [...p, ...r, ...pay].sort((x, y) => String(x.date).localeCompare(String(y.date)))
  })
}
