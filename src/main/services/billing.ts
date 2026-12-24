import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, businessDate, financialYearLabel, getSetting, logActivity, nextSeq, nowIso, padNo, uuid, v } from '../core/util'
import { calculateBill, type CalcLineInput, type DiscountType } from '../../shared/calc'
import { fmtMoney, splitEqually } from '../../shared/money'
import { PAYMENT_METHODS, type PaymentMethod } from '../../shared/types'
import type { AuthOverride } from '../core/auth'
import { tableLabelForOrder, loadOrderDetail } from './orders'
import { deductStockForInvoice, reverseStockForInvoice } from './inventory'
import { buildBillEscPos, dispatchRawToPrinter, type BillPrintData } from '../printing/escpos'
import { billHtml } from '../printing/templates'

export interface PaymentInput {
  method: PaymentMethod
  amount: number // paise applied
  tendered?: number
  reference?: string
  note?: string
}

export function getInvoicePrintData(invoiceId: number, isDuplicate = false): BillPrintData {
  const db = getDb()
  const inv = db
    .prepare(
      `SELECT i.*, w.name waiterName, u.name cashierName
       FROM invoices i LEFT JOIN users w ON w.id=i.waiter_id LEFT JOIN users u ON u.id=i.cashier_id
       WHERE i.id=?`
    )
    .get(invoiceId) as any
  if (!inv) throw new AppError('Invoice not found', 'NOT_FOUND')
  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY id').all(invoiceId) as any[]
  const payments = db.prepare('SELECT method, amount FROM payments WHERE invoice_id=? AND is_refund=0').all(invoiceId) as any[]
  const prof = getSetting('profile')
  const invCfg = getSetting('invoice')
  return {
    restaurant: {
      name: prof.name,
      address: [prof.address, prof.city, prof.pincode].filter(Boolean).join(', '),
      phone: prof.phone,
      gstin: prof.gstin,
      fssai: prof.fssai,
      header: invCfg.header,
      footer: invCfg.footer,
      currencySymbol: prof.currencySymbol || '₹'
    },
    invoiceNo: inv.invoice_no,
    isGst: !!inv.is_gst,
    isDuplicate: isDuplicate || inv.print_count > 0,
    orderType: inv.order_type,
    tableLabel: inv.table_label,
    waiterName: inv.waiterName,
    cashierName: inv.cashierName,
    customerName: inv.customer_name,
    customerPhone: inv.customer_phone,
    createdAt: inv.created_at,
    items: items.map((i) => ({
      name: i.name, variantName: i.variant_name, qty: i.qty, unitPrice: i.unit_price, addonsTotal: i.addons_total, total: i.total
    })),
    grossAmount: inv.gross_amount,
    discountAmount: inv.item_discount + inv.bill_discount,
    taxableAmount: inv.taxable_amount,
    cgst: inv.cgst,
    sgst: inv.sgst,
    igst: inv.igst,
    serviceCharge: inv.service_charge,
    packingCharge: inv.packing_charge,
    deliveryCharge: inv.delivery_charge,
    roundOff: inv.round_off,
    grandTotal: inv.grand_total,
    paidAmount: inv.paid_amount,
    dueAmount: inv.due_amount,
    payments
  }
}

export async function printInvoiceToBillPrinter(invoiceId: number, isDuplicate = false): Promise<{ printed: boolean; error?: string }> {
  const db = getDb()
  const printer = db
    .prepare("SELECT * FROM printers WHERE is_active=1 AND purpose IN ('bill','both') ORDER BY is_default_bill DESC, id LIMIT 1")
    .get() as any
  if (!printer) return { printed: false, error: 'No bill printer configured' }
  try {
    const data = getInvoicePrintData(invoiceId, isDuplicate)
    const buf = buildBillEscPos(data, printer.chars_per_line || 42, !!printer.auto_cut, !!printer.open_drawer && !isDuplicate)
    await dispatchRawToPrinter(printer, buf)
    db.prepare('UPDATE invoices SET print_count=print_count+1 WHERE id=?').run(invoiceId)
    db.prepare("INSERT INTO print_jobs(printer_id,type,ref_id,status,attempts,created_at) VALUES (?,'bill',?,'done',1,?)").run(printer.id, invoiceId, nowIso())
    return { printed: true }
  } catch (e) {
    const msg = (e as Error).message
    db.prepare("INSERT INTO print_jobs(printer_id,type,ref_id,status,error,attempts,created_at) VALUES (?,'bill',?,'failed',?,1,?)").run(printer.id, invoiceId, msg, nowIso())
    return { printed: false, error: msg }
  }
}

function nextInvoiceNo(isGst: boolean, bdate: string): { invoiceNo: string; fy: string } {
  const invCfg = getSetting('invoice')
  const fy = financialYearLabel(bdate)
  const period = invCfg.resetEachFinancialYear ? fy : ''
  const seq = nextSeq(isGst ? 'invoice_gst' : 'invoice_nongst', period)
  const prefix = isGst ? invCfg.prefix || 'INV' : invCfg.nonGstPrefix || 'BILL'
  const invoiceNo = `${prefix}-${fy}/${padNo(seq, invCfg.padLength || 5)}`
  return { invoiceNo, fy }
}

/** Check if all active items of an order are invoiced AND all non-cancelled invoices are paid/due -> settle order & free table! */
function maybeCloseOrderAndFreeTable(orderId: number): boolean {
  const db = getDb()
  const remaining = db
    .prepare("SELECT COUNT(*) n FROM order_items WHERE order_id=? AND status!='cancelled' AND qty > invoiced_qty + 0.0001")
    .get(orderId) as { n: number }
  if (remaining.n > 0) return false
  const unpaid = db
    .prepare("SELECT COUNT(*) n FROM invoices WHERE order_id=? AND status IN ('unpaid','partial')")
    .get(orderId) as { n: number }
  if (unpaid.n > 0) return false
  const now = nowIso()
  db.prepare("UPDATE orders SET status='settled', closed_at=?, updated_at=?, bill_requested=0 WHERE id=?").run(now, now, orderId)
  db.prepare('DELETE FROM order_tables WHERE order_id=?').run(orderId)
  return true
}

/** Apply payments to an invoice (supports Cash, UPI, Card, Online, Wallet, Loyalty Points, multiple methods, partial, and Credit/Due). */
function applyPaymentsToInvoice(
  ctx: { userId: number; counterId: number | null },
  invoiceId: number,
  payments: PaymentInput[],
  settleAsCredit = false
) {
  const db = getDb()
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId) as any
  if (!inv) throw new AppError('Invoice not found', 'NOT_FOUND')
  if (inv.status === 'cancelled') throw new AppError('Cannot pay a cancelled invoice', 'INVALID_STATE')
  if (inv.status === 'paid') throw new AppError('Invoice is already paid', 'INVALID_STATE')

  const now = nowIso()
  const bdate = businessDate()
  let addedPaid = 0

  for (const p of payments || []) {
    const method = v.oneOf(p.method, 'Payment method', PAYMENT_METHODS)
    const amt = v.money(p.amount, 'Payment amount')
    if (amt <= 0) continue

    // Handle customer wallet deduction
    if (method === 'wallet') {
      if (!inv.customer_id) throw new AppError('Select a customer to pay from wallet', 'VALIDATION')
      const cust = db.prepare('SELECT wallet_balance FROM customers WHERE id=?').get(inv.customer_id) as { wallet_balance: number }
      if (cust.wallet_balance < amt) throw new AppError(`Insufficient wallet balance (${fmtMoney(cust.wallet_balance)})`, 'VALIDATION')
      const nextBal = cust.wallet_balance - amt
      db.prepare('UPDATE customers SET wallet_balance=? WHERE id=?').run(nextBal, inv.customer_id)
      db.prepare(
        'INSERT INTO customer_ledger(customer_id,kind,amount,balance_after,reason,invoice_id,user_id,at,business_date) VALUES (?,\'wallet\',?,?,?,?,?,?,?)'
      ).run(inv.customer_id, -amt, nextBal, `Bill ${inv.invoice_no}`, invoiceId, ctx.userId, now, bdate)
    }

    // Handle loyalty points redemption
    if (method === 'points') {
      if (!inv.customer_id) throw new AppError('Select a customer to redeem points', 'VALIDATION')
      const loy = getSetting('loyalty')
      const ptsNeeded = Math.ceil(amt / Math.max(1, loy.pointValue || 100))
      const cust = db.prepare('SELECT loyalty_points FROM customers WHERE id=?').get(inv.customer_id) as { loyalty_points: number }
      if (cust.loyalty_points < ptsNeeded) throw new AppError(`Insufficient loyalty points (${cust.loyalty_points} pts)`, 'VALIDATION')
      const nextPts = cust.loyalty_points - ptsNeeded
      db.prepare('UPDATE customers SET loyalty_points=? WHERE id=?').run(nextPts, inv.customer_id)
      db.prepare('UPDATE invoices SET loyalty_redeemed=loyalty_redeemed+? WHERE id=?').run(ptsNeeded, invoiceId)
      db.prepare(
        'INSERT INTO customer_ledger(customer_id,kind,amount,balance_after,reason,invoice_id,user_id,at,business_date) VALUES (?,\'points\',?,?,?,?,?,?,?)'
      ).run(inv.customer_id, -ptsNeeded, nextPts, `Redeemed on ${inv.invoice_no}`, invoiceId, ctx.userId, now, bdate)
    }

    const tendered = p.tendered !== undefined ? Math.max(amt, Math.round(p.tendered)) : amt
    const change = method === 'cash' ? Math.max(0, tendered - amt) : 0
    db.prepare(
      `INSERT INTO payments(uuid,branch_id,invoice_id,method,amount,tendered,change_given,reference,is_refund,counter_id,received_by,created_at,business_date,note)
       VALUES (?,1,?,?,?,?,?,?,0,?,?,?,?,?)`
    ).run(uuid(), invoiceId, method, amt, tendered, change, p.reference?.trim() || null, ctx.counterId, ctx.userId, now, bdate, p.note?.trim() || null)
    addedPaid += amt
  }

  const totalPaid = inv.paid_amount + addedPaid
  const due = Math.max(0, inv.grand_total - totalPaid)
  let status = inv.status
  let settledAt = inv.settled_at

  if (due === 0) {
    status = 'paid'
    settledAt = now
  } else if (settleAsCredit) {
    if (!inv.customer_id) throw new AppError('Select a customer for credit / due billing', 'VALIDATION')
    status = 'due'
    settledAt = now
    const cust = db.prepare('SELECT outstanding FROM customers WHERE id=?').get(inv.customer_id) as { outstanding: number }
    const nextDue = cust.outstanding + due
    db.prepare('UPDATE customers SET outstanding=? WHERE id=?').run(nextDue, inv.customer_id)
    db.prepare(
      'INSERT INTO customer_ledger(customer_id,kind,amount,balance_after,reason,invoice_id,user_id,at,business_date) VALUES (?,\'due\',?,?,?,?,?,?,?)'
    ).run(inv.customer_id, due, nextDue, `Credit bill ${inv.invoice_no}`, invoiceId, ctx.userId, now, bdate)
  } else if (totalPaid > 0) {
    status = 'partial'
  }

  db.prepare('UPDATE invoices SET paid_amount=?, due_amount=?, status=?, settled_at=? WHERE id=?').run(
    Math.min(totalPaid, inv.grand_total), due, status, settledAt, invoiceId
  )

  // Update customer stats & loyalty earn when fully settled
  if ((status === 'paid' || status === 'due') && inv.customer_id && inv.status !== 'paid' && inv.status !== 'due') {
    const loy = getSetting('loyalty')
    let earned = 0
    if (loy.enabled && loy.earnPerRupees > 0) {
      earned = Math.floor(inv.grand_total / (loy.earnPerRupees * 100))
    }
    db.prepare('UPDATE customers SET total_spent=total_spent+?, visits=visits+1, last_visit_at=?, loyalty_points=loyalty_points+? WHERE id=?').run(
      inv.grand_total, now, earned, inv.customer_id
    )
    if (earned > 0) {
      const c2 = db.prepare('SELECT loyalty_points FROM customers WHERE id=?').get(inv.customer_id) as { loyalty_points: number }
      db.prepare('UPDATE invoices SET loyalty_earned=? WHERE id=?').run(earned, invoiceId)
      db.prepare(
        'INSERT INTO customer_ledger(customer_id,kind,amount,balance_after,reason,invoice_id,user_id,at,business_date) VALUES (?,\'points\',?,?,?,?,?,?,?)'
      ).run(inv.customer_id, earned, c2.loyalty_points, `Earned on ${inv.invoice_no}`, invoiceId, ctx.userId, now, bdate)
    }
  }

  // Update delivery record if linked
  if (inv.order_id) {
    db.prepare('UPDATE deliveries SET invoice_id=?, cod_amount=? WHERE order_id=?').run(invoiceId, due, inv.order_id)
    maybeCloseOrderAndFreeTable(inv.order_id)
  }
}

export function registerBillingServices(): void {
  // ───────────── Settle full order (create invoice + apply payments in ONE transaction) ─────────────
  rpc('billing.settleOrder', { perm: 'payment.take' }, async (ctx, a: {
    orderId: number; isGst?: boolean; taxType?: 'intra' | 'inter'; customerId?: number | null; customerName?: string
    customerPhone?: string; customerGstin?: string; payments: PaymentInput[]; settleAsCredit?: boolean; print?: boolean
  }) => {
    if (a.settleAsCredit) ctx.require('payment.credit')
    const db = getDb()
    const tax = getSetting('tax')
    const invCfg = getSetting('invoice')
    const bdate = businessDate()
    const now = nowIso()

    const invoiceId = tx(() => {
      const o = db.prepare('SELECT * FROM orders WHERE id=?').get(a.orderId) as any
      if (!o) throw new AppError('Order not found', 'NOT_FOUND')
      if (o.status === 'cancelled') throw new AppError('Cannot bill a cancelled order', 'INVALID_STATE')

      const items = db
        .prepare("SELECT * FROM order_items WHERE order_id=? AND status!='cancelled' AND qty > invoiced_qty + 0.0001 ORDER BY id")
        .all(a.orderId) as any[]
      if (!items.length) throw new AppError('No unbilled items left on this order', 'VALIDATION')

      const isGst = a.isGst !== undefined ? a.isGst : tax.gstEnabled
      const taxType = a.taxType || tax.taxType
      const scApplies =
        o.service_charge_enabled &&
        ((o.order_type === 'dine_in' && tax.serviceChargeApplyDineIn) ||
          (o.order_type === 'takeaway' && tax.serviceChargeApplyTakeaway) ||
          (o.order_type === 'delivery' && tax.serviceChargeApplyDelivery))

      const calcLines: CalcLineInput[] = items.map((i) => ({
        key: i.id, qty: i.qty - i.invoiced_qty, unitPrice: i.unit_price, addonsTotal: i.addons_total,
        discountType: i.discount_type as DiscountType, discountValue: i.discount_value,
        taxRate: i.tax_rate, complimentary: !!i.is_complimentary
      }))
      const calc = calculateBill(calcLines, {
        isGst, taxInclusive: tax.taxInclusive, taxType,
        billDiscountType: o.discount_type as DiscountType, billDiscountValue: o.discount_value,
        serviceChargeRate: scApplies ? tax.serviceChargeRate : 0, serviceChargeTaxRate: tax.serviceChargeTaxRate,
        packingCharge: o.packing_charge, deliveryCharge: o.delivery_charge, otherChargesTaxRate: tax.packingTaxRate,
        roundMode: tax.roundMode, roundStep: tax.roundStep
      })

      const { invoiceNo, fy } = nextInvoiceNo(isGst, bdate)
      const custId = a.customerId !== undefined ? a.customerId : o.customer_id
      const r = db
        .prepare(
          `INSERT INTO invoices(uuid,branch_id,counter_id,invoice_no,fy_label,order_id,split_no,order_type,table_id,table_label,
           customer_id,customer_name,customer_phone,customer_gstin,delivery_address,cashier_id,waiter_id,is_gst,tax_type,tax_inclusive,
           gross_amount,item_discount,bill_discount,discount_type,discount_value,discount_reason,taxable_amount,cgst,sgst,igst,
           service_charge,service_charge_tax,packing_charge,delivery_charge,round_off,grand_total,paid_amount,due_amount,status,created_at,business_date)
           VALUES (?,1,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,'unpaid',?,?)`
        )
        .run(
          uuid(), ctx.counterId, invoiceNo, fy, o.id, o.order_type, o.table_id || null, tableLabelForOrder(o.id) || null,
          custId || null, a.customerName ?? o.customer_name, a.customerPhone ?? o.customer_phone, a.customerGstin || null,
          o.delivery_address || null, ctx.userId, o.waiter_id || null, isGst ? 1 : 0, taxType, tax.taxInclusive ? 1 : 0,
          calc.gross, calc.itemDiscount, calc.billDiscount, o.discount_type || null, o.discount_value || 0, o.discount_reason || null,
          calc.taxableAmount, calc.cgst, calc.sgst, calc.igst, calc.serviceCharge, calc.serviceChargeTax,
          calc.packingCharge, calc.deliveryCharge, calc.roundOff, calc.grandTotal, calc.grandTotal, now, bdate
        )
      const invId = Number(r.lastInsertRowid)

      const insItem = db.prepare(
        `INSERT INTO invoice_items(invoice_id,order_item_id,product_id,variant_id,category_id,kitchen_dept_id,name,variant_name,hsn,veg_type,
         qty,unit_price,addons_total,gross_amount,discount_amount,taxable_amount,tax_rate,cgst,sgst,igst,total,purchase_price,note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      const getCost = db.prepare('SELECT purchase_price FROM products WHERE id=?')
      items.forEach((it, idx) => {
        const cl = calc.lines[idx]
        const pp = it.product_id ? ((getCost.get(it.product_id) as { purchase_price: number } | undefined)?.purchase_price ?? 0) : 0
        insItem.run(
          invId, it.id, it.product_id, it.variant_id, it.category_id, it.kitchen_dept_id, it.name, it.variant_name,
          it.hsn, it.veg_type, cl.qty, it.unit_price, it.addons_total, cl.gross, cl.discount, cl.taxable,
          cl.taxRate, cl.cgst, cl.sgst, cl.igst, cl.total, pp, it.note
        )
        db.prepare('UPDATE order_items SET invoiced_qty=qty WHERE id=?').run(it.id)
      })

      deductStockForInvoice(invId, ctx.userId)
      applyPaymentsToInvoice(ctx, invId, a.payments || [], !!a.settleAsCredit)
      logActivity(ctx.userId, 'invoice.create', 'invoice', invId, { invoiceNo, grandTotal: calc.grandTotal })
      return invId
    })

    let printResult: { printed: boolean; error?: string } | null = null
    if (a.print !== false && invCfg.autoPrintOnSettle) {
      printResult = await printInvoiceToBillPrinter(invoiceId, false)
    }
    emit('orders.changed', { orderId: a.orderId })
    emit('invoices.changed', { invoiceId })
    emit('tables.changed')
    emit('inventory.changed')
    const html = billHtml(getInvoicePrintData(invoiceId, false), invCfg.paperWidth || 80, invCfg.billFormat || 'classic_thermal')
    return { invoiceId, invoice: db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId), printResult, html }
  })

  // ───────────── Split Bill: equal, by items, or by custom amounts ─────────────
  rpc('billing.splitBill', { perm: 'bill.split' }, (ctx, a: {
    orderId: number
    mode: 'equal' | 'items' | 'amount'
    parts?: number // for 'equal'
    itemGroups?: { label?: string; items: { orderItemId: number; qty: number }[] }[] // for 'items'
    amounts?: { label?: string; amount: number }[] // for 'amount' (paise)
    isGst?: boolean
  }) => {
    const db = getDb()
    const tax = getSetting('tax')
    const bdate = businessDate()
    const now = nowIso()

    const createdIds = tx(() => {
      const o = db.prepare('SELECT * FROM orders WHERE id=?').get(a.orderId) as any
      if (!o) throw new AppError('Order not found', 'NOT_FOUND')
      const unbilled = db
        .prepare("SELECT * FROM order_items WHERE order_id=? AND status!='cancelled' AND qty > invoiced_qty + 0.0001 ORDER BY id")
        .all(a.orderId) as any[]
      if (!unbilled.length) throw new AppError('No unbilled items left to split', 'VALIDATION')

      const isGst = a.isGst !== undefined ? a.isGst : tax.gstEnabled
      const orderDetail = loadOrderDetail(a.orderId)
      const fullCalc = orderDetail.calc
      const ids: number[] = []
      const tableLabel = tableLabelForOrder(o.id) || null

      if (a.mode === 'equal' || a.mode === 'amount') {
        const shares =
          a.mode === 'equal'
            ? splitEqually(fullCalc.grandTotal, v.int(a.parts ?? 2, 'Number of splits', { min: 2, max: 20 })).map((amt, i) => ({
                label: `Split ${i + 1}/${a.parts}`, amount: amt
              }))
            : (a.amounts || []).map((x, i) => ({ label: x.label || `Split ${i + 1}`, amount: v.money(x.amount, 'Split amount') }))
        const sumShares = shares.reduce((s, x) => s + x.amount, 0)
        if (sumShares !== fullCalc.grandTotal) {
          throw new AppError(`Split amounts (${fmtMoney(sumShares)}) must equal bill total (${fmtMoney(fullCalc.grandTotal)})`, 'VALIDATION')
        }
        shares.forEach((sh, idx) => {
          const { invoiceNo, fy } = nextInvoiceNo(isGst, bdate)
          const ratio = fullCalc.grandTotal > 0 ? sh.amount / fullCalc.grandTotal : 0
          const r = db
            .prepare(
              `INSERT INTO invoices(uuid,branch_id,counter_id,invoice_no,fy_label,order_id,split_no,split_label,order_type,table_id,table_label,
               customer_id,customer_name,customer_phone,cashier_id,waiter_id,is_gst,tax_type,tax_inclusive,
               gross_amount,item_discount,bill_discount,taxable_amount,cgst,sgst,igst,service_charge,packing_charge,delivery_charge,
               round_off,grand_total,paid_amount,due_amount,status,created_at,business_date)
               VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,'unpaid',?,?)`
            )
            .run(
              uuid(), ctx.counterId, invoiceNo, fy, o.id, idx + 1, sh.label, o.order_type, o.table_id || null, tableLabel,
              o.customer_id || null, o.customer_name || null, o.customer_phone || null, ctx.userId, o.waiter_id || null,
              isGst ? 1 : 0, tax.taxType, tax.taxInclusive ? 1 : 0,
              Math.round(fullCalc.gross * ratio), Math.round(fullCalc.itemDiscount * ratio), Math.round(fullCalc.billDiscount * ratio),
              Math.round(fullCalc.taxableAmount * ratio), Math.round(fullCalc.cgst * ratio), Math.round(fullCalc.sgst * ratio),
              Math.round(fullCalc.igst * ratio), Math.round(fullCalc.serviceCharge * ratio),
              Math.round(fullCalc.packingCharge * ratio), Math.round(fullCalc.deliveryCharge * ratio),
              0, sh.amount, sh.amount, now, bdate
            )
          const invId = Number(r.lastInsertRowid)
          if (idx === 0) {
            // Record item lines on first invoice for inventory deduction & item sales reporting
            const insItem = db.prepare(
              `INSERT INTO invoice_items(invoice_id,order_item_id,product_id,variant_id,category_id,kitchen_dept_id,name,variant_name,hsn,veg_type,
               qty,unit_price,addons_total,gross_amount,discount_amount,taxable_amount,tax_rate,cgst,sgst,igst,total,note)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
            )
            unbilled.forEach((it, j) => {
              const cl = fullCalc.lines[j]
              insItem.run(invId, it.id, it.product_id, it.variant_id, it.category_id, it.kitchen_dept_id, it.name, it.variant_name, it.hsn, it.veg_type, cl.qty, it.unit_price, it.addons_total, cl.gross, cl.discount, cl.taxable, cl.taxRate, cl.cgst, cl.sgst, cl.igst, cl.total, it.note)
            })
            deductStockForInvoice(invId, ctx.userId)
          }
          ids.push(invId)
        })
        db.prepare('UPDATE order_items SET invoiced_qty=qty WHERE order_id=? AND status!=\'cancelled\'').run(o.id)
      } else {
        // Split by selected items
        if (!a.itemGroups?.length) throw new AppError('Specify item groups to split', 'VALIDATION')
        a.itemGroups.forEach((grp, idx) => {
          const picked: { it: any; qty: number }[] = []
          for (const g of grp.items) {
            const it = db.prepare('SELECT * FROM order_items WHERE id=? AND order_id=?').get(g.orderItemId, o.id) as any
            if (!it) continue
            const avail = it.qty - it.invoiced_qty
            const q = Math.min(avail, v.num(g.qty, 'Qty', { min: 0.1 }))
            if (q > 0) picked.push({ it, qty: q })
          }
          if (!picked.length) return
          const calc = calculateBill(
            picked.map(({ it, qty }) => ({
              key: it.id, qty, unitPrice: it.unit_price, addonsTotal: it.addons_total,
              discountType: it.discount_type as DiscountType, discountValue: it.discount_value,
              taxRate: it.tax_rate, complimentary: !!it.is_complimentary
            })),
            { isGst, taxInclusive: tax.taxInclusive, taxType: tax.taxType, roundMode: tax.roundMode, roundStep: tax.roundStep }
          )
          const { invoiceNo, fy } = nextInvoiceNo(isGst, bdate)
          const r = db
            .prepare(
              `INSERT INTO invoices(uuid,branch_id,counter_id,invoice_no,fy_label,order_id,split_no,split_label,order_type,table_id,table_label,
               cashier_id,waiter_id,is_gst,tax_type,tax_inclusive,gross_amount,item_discount,bill_discount,taxable_amount,
               cgst,sgst,igst,round_off,grand_total,paid_amount,due_amount,status,created_at,business_date)
               VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,'unpaid',?,?)`
            )
            .run(
              uuid(), ctx.counterId, invoiceNo, fy, o.id, idx + 1, grp.label || `Split ${idx + 1}`, o.order_type, o.table_id || null, tableLabel,
              ctx.userId, o.waiter_id || null, isGst ? 1 : 0, tax.taxType, tax.taxInclusive ? 1 : 0,
              calc.gross, calc.itemDiscount, calc.billDiscount, calc.taxableAmount, calc.cgst, calc.sgst, calc.igst,
              calc.roundOff, calc.grandTotal, calc.grandTotal, now, bdate
            )
          const invId = Number(r.lastInsertRowid)
          const insItem = db.prepare(
            `INSERT INTO invoice_items(invoice_id,order_item_id,product_id,variant_id,category_id,kitchen_dept_id,name,variant_name,hsn,veg_type,
             qty,unit_price,addons_total,gross_amount,discount_amount,taxable_amount,tax_rate,cgst,sgst,igst,total,note)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          picked.forEach(({ it }, j) => {
            const cl = calc.lines[j]
            insItem.run(invId, it.id, it.product_id, it.variant_id, it.category_id, it.kitchen_dept_id, it.name, it.variant_name, it.hsn, it.veg_type, cl.qty, it.unit_price, it.addons_total, cl.gross, cl.discount, cl.taxable, cl.taxRate, cl.cgst, cl.sgst, cl.igst, cl.total, it.note)
            db.prepare('UPDATE order_items SET invoiced_qty=invoiced_qty+? WHERE id=?').run(cl.qty, it.id)
          })
          deductStockForInvoice(invId, ctx.userId)
          ids.push(invId)
        })
      }
      return ids
    })

    logActivity(ctx.userId, 'invoice.split', 'order', a.orderId, { mode: a.mode, invoiceIds: createdIds })
    emit('orders.changed', { orderId: a.orderId })
    emit('invoices.changed')
    return createdIds.map((id) => db.prepare('SELECT * FROM invoices WHERE id=?').get(id))
  })

  // ───────────── Pay an existing (split or partial) invoice ─────────────
  rpc('billing.payInvoice', { perm: 'payment.take' }, async (ctx, a: {
    invoiceId: number; payments: PaymentInput[]; settleAsCredit?: boolean; print?: boolean
  }) => {
    if (a.settleAsCredit) ctx.require('payment.credit')
    tx(() => applyPaymentsToInvoice(ctx, a.invoiceId, a.payments, !!a.settleAsCredit))
    if (a.print) await printInvoiceToBillPrinter(a.invoiceId, false)
    emit('invoices.changed', { invoiceId: a.invoiceId })
    emit('orders.changed')
    emit('tables.changed')
    return getDb().prepare('SELECT * FROM invoices WHERE id=?').get(a.invoiceId)
  })

  rpc('billing.invoices', {}, (_ctx, a: { from?: string; to?: string; status?: string; search?: string; orderId?: number; limit?: number }) => {
    const conds: string[] = []
    const params: unknown[] = []
    if (a?.orderId) { conds.push('i.order_id=?'); params.push(a.orderId) }
    if (a?.from) { conds.push('i.business_date>=?'); params.push(a.from) }
    if (a?.to) { conds.push('i.business_date<=?'); params.push(a.to) }
    if (a?.status && a.status !== 'all') { conds.push('i.status=?'); params.push(a.status) }
    if (a?.search?.trim()) {
      const q = `%${a.search.trim()}%`
      conds.push('(i.invoice_no LIKE ? OR i.customer_name LIKE ? OR i.customer_phone LIKE ?)')
      params.push(q, q, q)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return getDb()
      .prepare(
        `SELECT i.*, u.name cashierName, w.name waiterName,
                (SELECT GROUP_CONCAT(DISTINCT method) FROM payments p WHERE p.invoice_id=i.id AND p.is_refund=0) paymentMethods
         FROM invoices i LEFT JOIN users u ON u.id=i.cashier_id LEFT JOIN users w ON w.id=i.waiter_id
         ${where} ORDER BY i.id DESC LIMIT ?`
      )
      .all(...params, Math.min(a?.limit ?? 100, 500))
  })

  rpc('billing.getInvoice', {}, (_ctx, a: { invoiceId: number }) => getInvoicePrintData(a.invoiceId, false))

  rpc('billing.printInvoice', { perm: ['bill.print', 'bill.reprint'] }, async (ctx, a: { invoiceId: number; duplicate?: boolean }) => {
    const res = await printInvoiceToBillPrinter(a.invoiceId, !!a.duplicate)
    logActivity(ctx.userId, 'invoice.print', 'invoice', a.invoiceId, { duplicate: !!a.duplicate })
    const data = getInvoicePrintData(a.invoiceId, !!a.duplicate)
    const invCfg = getSetting('invoice')
    const html = billHtml(data, invCfg.paperWidth || 80, invCfg.billFormat || 'classic_thermal')
    return { ...res, data, html }
  })

  rpc('billing.previewFormat', {}, (_ctx, a: { format: string; paperWidth?: number }) => {
    const prof = getSetting('profile')
    const invCfg = getSetting('invoice')
    const sample: BillPrintData = {
      restaurant: { name: prof.name, address: prof.address || 'Main Market Road', phone: prof.phone || '9876543210', gstin: prof.gstin || '29AAAAA0000A1Z5', fssai: prof.fssai || '11223344556677', header: invCfg.header, footer: invCfg.footer, currencySymbol: prof.currencySymbol || '₹' },
      invoiceNo: 'INV-2026-27/00108', isGst: true, orderType: 'dine_in', tableLabel: 'T1', waiterName: 'Ravi', cashierName: 'Admin',
      customerName: 'Amit Sharma', customerPhone: '9876500001', createdAt: nowIso(),
      items: [
        { name: 'Paneer Butter Masala', variantName: 'Full', qty: 1, unitPrice: 28000, addonsTotal: 0, total: 28000 },
        { name: 'Garlic Butter Naan', variantName: null, qty: 2, unitPrice: 6500, addonsTotal: 0, total: 13000 },
        { name: 'Fresh Lime Soda', variantName: null, qty: 2, unitPrice: 8000, addonsTotal: 0, total: 16000 }
      ],
      grossAmount: 57000, discountAmount: 2000, taxableAmount: 55000, cgst: 1375, sgst: 1375, igst: 0,
      serviceCharge: 2750, packingCharge: 0, deliveryCharge: 0, roundOff: 0, grandTotal: 60500,
      paidAmount: 60500, dueAmount: 0, payments: [{ method: 'upi', amount: 60500 }]
    }
    return billHtml(sample, a.paperWidth || invCfg.paperWidth || 80, a.format || 'classic_thermal')
  })

  rpc('billing.whatsappShare', {}, (_ctx, a: { invoiceId: number; phone?: string }) => {
    const d = getInvoicePrintData(a.invoiceId, false)
    const lines = [
      `*${d.restaurant.name}*`,
      `Bill: ${d.invoiceNo}`,
      `Date: ${new Date(d.createdAt).toLocaleString('en-IN')}`,
      ...d.items.map((i) => `• ${i.name} x${i.qty} = ${fmtMoney(i.total)}`),
      `*Grand Total: ${fmtMoney(d.grandTotal)}*`,
      d.dueAmount > 0 ? `Balance Due: ${fmtMoney(d.dueAmount)}` : 'Status: PAID',
      d.restaurant.footer || 'Thank you!'
    ]
    const text = lines.join('\n')
    const digits = (a.phone || d.customerPhone || '').replace(/\D/g, '')
    const url = digits ? `https://wa.me/${digits.length === 10 ? '91' + digits : digits}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`
    return { text, url }
  })

  rpc('billing.cancelInvoice', { perm: 'payment.take' }, (ctx, a: { invoiceId: number; reason: string; auth?: AuthOverride }) => {
    const authUid = ctx.authorize('bill.cancel', a.auth)
    const reason = v.str(a.reason, 'Cancellation reason', { max: 200 })
    const db = getDb()
    tx(() => {
      const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(a.invoiceId) as any
      if (!inv) throw new AppError('Invoice not found', 'NOT_FOUND')
      if (inv.status === 'cancelled') throw new AppError('Invoice is already cancelled', 'INVALID_STATE')
      db.prepare("UPDATE invoices SET status='cancelled', cancelled_at=?, cancelled_by=?, cancel_reason=?, authorized_by=? WHERE id=?").run(
        nowIso(), ctx.userId, reason, authUid, inv.id
      )
      if (inv.stock_deducted) reverseStockForInvoice(inv.id, authUid)
      // Reverse due balance if settled on credit
      if (inv.status === 'due' && inv.customer_id && inv.due_amount > 0) {
        db.prepare('UPDATE customers SET outstanding=MAX(0, outstanding-?) WHERE id=?').run(inv.due_amount, inv.customer_id)
      }
    })
    logActivity(authUid, 'invoice.cancel', 'invoice', a.invoiceId, { reason })
    emit('invoices.changed', { invoiceId: a.invoiceId })
    emit('inventory.changed')
    return true
  })
}
