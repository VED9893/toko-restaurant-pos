import { getDb, tx } from '../db/database'
import { rpc, type Ctx } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, businessDate, getSetting, logActivity, nextSeq, notify, nowIso, padNo, uuid, v } from '../core/util'
import { calculateBill, type CalcLineInput, type DiscountType } from '../../shared/calc'
import type { AuthOverride } from '../core/auth'
import { ORDER_TYPES, type OrderType } from '../../shared/types'

export function tableLabelForOrder(orderId: number): string {
  const rows = getDb()
    .prepare(
      `SELECT t.number, f.name floorName FROM order_tables ot
       JOIN dining_tables t ON t.id=ot.table_id JOIN floors f ON f.id=t.floor_id
       WHERE ot.order_id=? ORDER BY ot.is_primary DESC, t.id`
    )
    .all(orderId) as { number: string; floorName: string }[]
  return rows.map((r) => r.number).join('+')
}

export function loadOrderDetail(orderId: number) {
  const db = getDb()
  const o = db
    .prepare(
      `SELECT o.*, w.name waiterName, c.name customerRecordName
       FROM orders o LEFT JOIN users w ON w.id=o.waiter_id LEFT JOIN customers c ON c.id=o.customer_id
       WHERE o.id=?`
    )
    .get(orderId) as any
  if (!o) throw new AppError('Order not found', 'NOT_FOUND')

  const tables = db
    .prepare(
      `SELECT t.id, t.number, t.name, f.name floorName, ot.is_primary isPrimary
       FROM order_tables ot JOIN dining_tables t ON t.id=ot.table_id JOIN floors f ON f.id=t.floor_id
       WHERE ot.order_id=? ORDER BY ot.is_primary DESC, t.id`
    )
    .all(orderId) as any[]

  const items = db
    .prepare(
      `SELECT oi.*, kd.name kitchenDeptName, p.image productImage
       FROM order_items oi
       LEFT JOIN kitchen_departments kd ON kd.id=oi.kitchen_dept_id
       LEFT JOIN products p ON p.id=oi.product_id
       WHERE oi.order_id=? ORDER BY oi.id`
    )
    .all(orderId) as any[]

  const itemIds = items.map((i) => i.id)
  if (itemIds.length) {
    const addons = db
      .prepare(`SELECT id, order_item_id orderItemId, addon_id addonId, name, price, qty FROM order_item_addons WHERE order_item_id IN (${itemIds.map(() => '?').join(',')})`)
      .all(...itemIds) as any[]
    const map = new Map<number, any[]>()
    for (const a of addons) (map.get(a.orderItemId) || map.set(a.orderItemId, []).get(a.orderItemId)!).push(a)
    for (const i of items) i.addons = map.get(i.id) || []
  } else {
    for (const i of items) i.addons = []
  }

  const kots = db.prepare('SELECT * FROM kots WHERE order_id=? ORDER BY id DESC').all(orderId) as any[]
  const invoices = db.prepare('SELECT * FROM invoices WHERE order_id=? ORDER BY id').all(orderId) as any[]

  // Live billing calculation for un-invoiced active items
  const tax = getSetting('tax')
  const activeItems = items.filter((i) => i.status !== 'cancelled' && i.qty > i.invoiced_qty)
  const calcLines: CalcLineInput[] = activeItems.map((i) => ({
    key: i.id,
    qty: i.qty - i.invoiced_qty,
    unitPrice: i.unit_price,
    addonsTotal: i.addons_total,
    discountType: i.discount_type as DiscountType,
    discountValue: i.discount_value,
    taxRate: i.tax_rate,
    complimentary: !!i.is_complimentary
  }))
  const scApplies =
    o.service_charge_enabled &&
    ((o.order_type === 'dine_in' && tax.serviceChargeApplyDineIn) ||
      (o.order_type === 'takeaway' && tax.serviceChargeApplyTakeaway) ||
      (o.order_type === 'delivery' && tax.serviceChargeApplyDelivery))
  const calc = calculateBill(calcLines, {
    isGst: tax.gstEnabled,
    taxInclusive: tax.taxInclusive,
    taxType: tax.taxType,
    billDiscountType: o.discount_type as DiscountType,
    billDiscountValue: o.discount_value,
    serviceChargeRate: scApplies ? tax.serviceChargeRate : 0,
    serviceChargeTaxRate: tax.serviceChargeTaxRate,
    packingCharge: o.packing_charge,
    deliveryCharge: o.delivery_charge,
    otherChargesTaxRate: tax.packingTaxRate,
    roundMode: tax.roundMode,
    roundStep: tax.roundStep
  })

  return { ...o, tableLabel: tables.map((t) => t.number).join('+'), tables, items, kots, invoices, calc }
}

export function createOrderInternal(
  ctx: { userId: number; counterId: number | null },
  a: {
    orderType?: OrderType; tableId?: number | null; customerId?: number | null; customerName?: string; customerPhone?: string
    deliveryAddress?: string; deliveryCharge?: number; waiterId?: number | null; pax?: number; source?: string; notes?: string
  }
): number {
  const db = getDb()
  const orderType = v.oneOf(a.orderType ?? 'dine_in', 'Order type', ORDER_TYPES)
  const invCfg = getSetting('invoice')
  const taxCfg = getSetting('tax')
  const bdate = businessDate()
  const now = nowIso()

  return tx(() => {
    if (orderType === 'dine_in' && a.tableId) {
      // Return existing open order if table already occupied (prevents double-opening a table!)
      const existing = db
        .prepare(
          `SELECT o.id FROM order_tables ot JOIN orders o ON o.id=ot.order_id
           WHERE ot.table_id=? AND o.status IN ('open','held') ORDER BY o.id DESC LIMIT 1`
        )
        .get(a.tableId) as { id: number } | undefined
      if (existing) return existing.id
    }

    const seq = nextSeq('order', bdate)
    const orderNo = `${invCfg.orderPrefix || 'ORD'}-${bdate.replace(/-/g, '').slice(2)}-${padNo(seq, 4)}`
    const packingCharge = orderType !== 'dine_in' ? taxCfg.packingCharge : 0
    const deliveryCharge = orderType === 'delivery' ? v.money(a.deliveryCharge ?? 0, 'Delivery charge') : 0

    const r = db
      .prepare(
        `INSERT INTO orders(uuid,branch_id,counter_id,order_no,order_type,source,status,table_id,customer_id,
         customer_name,customer_phone,delivery_address,waiter_id,created_by,pax,packing_charge,delivery_charge,
         notes,opened_at,updated_at,business_date)
         VALUES (?,1,?,?,?,?,'open',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        uuid(), ctx.counterId, orderNo, orderType, a.source || 'pos', a.tableId || null, a.customerId || null,
        a.customerName?.trim() || null, a.customerPhone?.trim() || null, a.deliveryAddress?.trim() || null,
        a.waiterId ?? (ctx.userId || null), ctx.userId || null, Math.max(1, Number(a.pax || 1)),
        packingCharge, deliveryCharge, a.notes?.trim() || null, now, now, bdate
      )
    const oid = Number(r.lastInsertRowid)

    if (orderType === 'dine_in' && a.tableId) {
      db.prepare('INSERT INTO order_tables(order_id,table_id,is_primary) VALUES (?,?,1)').run(oid, a.tableId)
      db.prepare('UPDATE dining_tables SET is_reserved=0, reserved_for=NULL, reserved_phone=NULL, reserved_at=NULL WHERE id=?').run(a.tableId)
    }

    if (orderType === 'delivery') {
      db.prepare(
        `INSERT INTO deliveries(branch_id,order_id,customer_id,customer_name,phone,address,charge,status,payment_mode,created_at,business_date)
         VALUES (1,?,?,?,?,?,?,'new','cod',?,?)`
      ).run(oid, a.customerId || null, a.customerName?.trim() || 'Guest', a.customerPhone?.trim() || '', a.deliveryAddress?.trim() || '', deliveryCharge, now, bdate)
    }

    logActivity(ctx.userId || null, 'order.create', 'order', oid, { orderNo, orderType, tableId: a.tableId })
    return oid
  })
}

export function addItemToOrderInternal(
  userId: number | null,
  a: {
    orderId: number; productId: number; variantId?: number | null; qty?: number
    addons?: { addonId: number; qty?: number }[]; note?: string; discountType?: DiscountType; discountValue?: number
  }
): number {
  const db = getDb()
  const qty = v.num(a.qty ?? 1, 'Quantity', { min: 0.1, max: 999 })
  const prod = db
    .prepare(
      `SELECT p.*, COALESCE(p.kitchen_dept_id, c.kitchen_dept_id) effectiveDeptId
       FROM products p LEFT JOIN categories c ON c.id=p.category_id
       WHERE p.id=? AND p.deleted_at IS NULL`
    )
    .get(a.productId) as any
  if (!prod) throw new AppError('Product not found', 'NOT_FOUND')
  if (!prod.is_available) throw new AppError(`${prod.name} is currently out of stock`, 'OUT_OF_STOCK')

  let variantName: string | null = null
  let unitPrice = prod.price
  if (a.variantId) {
    const vr = db.prepare('SELECT id,name,price FROM product_variants WHERE id=? AND product_id=?').get(a.variantId, prod.id) as any
    if (!vr) throw new AppError('Selected variant not found', 'NOT_FOUND')
    variantName = vr.name
    unitPrice = vr.price
  }

  const resolvedAddons: { addonId: number; name: string; price: number; qty: number }[] = []
  let addonsTotal = 0
  if (a.addons?.length) {
    for (const ad of a.addons) {
      const row = db.prepare('SELECT id,name,price FROM addons WHERE id=?').get(ad.addonId) as any
      if (!row) continue
      const aq = Math.max(1, Number(ad.qty || 1))
      resolvedAddons.push({ addonId: row.id, name: row.name, price: row.price, qty: aq })
      addonsTotal += row.price * aq
    }
  }

  return tx(() => {
    const o = db.prepare('SELECT id,status FROM orders WHERE id=?').get(a.orderId) as { id: number; status: string } | undefined
    if (!o) throw new AppError('Order not found', 'NOT_FOUND')
    if (o.status === 'settled' || o.status === 'cancelled') throw new AppError('Order is already closed', 'INVALID_STATE')

    // Merge into an existing unsent line if same product + variant + no addons + no note
    if (!resolvedAddons.length && !a.note?.trim() && !a.discountType) {
      const dup = db
        .prepare(
          `SELECT id FROM order_items WHERE order_id=? AND product_id=? AND COALESCE(variant_id,0)=COALESCE(?,0)
           AND status='pending' AND addons_total=0 AND COALESCE(note,'')='' AND COALESCE(discount_value,0)=0 LIMIT 1`
        )
        .get(a.orderId, prod.id, a.variantId || null) as { id: number } | undefined
      if (dup) {
        db.prepare('UPDATE order_items SET qty=qty+? WHERE id=?').run(qty, dup.id)
        db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(nowIso(), a.orderId)
        return dup.id
      }
    }

    const r = db
      .prepare(
        `INSERT INTO order_items(order_id,product_id,variant_id,name,variant_name,code,hsn,veg_type,category_id,
         kitchen_dept_id,qty,unit_price,addons_total,discount_type,discount_value,tax_rate,note,status,added_by,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`
      )
      .run(
        a.orderId, prod.id, a.variantId || null, prod.name, variantName, prod.code, prod.hsn || null, prod.veg_type,
        prod.category_id || null, prod.effectiveDeptId || null, qty, unitPrice, addonsTotal,
        a.discountType || null, Number(a.discountValue || 0), prod.gst_rate, a.note?.trim() || null, userId, nowIso()
      )
    const itemId = Number(r.lastInsertRowid)
    const insA = db.prepare('INSERT INTO order_item_addons(order_item_id,addon_id,name,price,qty) VALUES (?,?,?,?,?)')
    for (const ad of resolvedAddons) insA.run(itemId, ad.addonId, ad.name, ad.price, ad.qty)
    db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(nowIso(), a.orderId)
    return itemId
  })
}

export function registerOrderServices(): void {
  rpc('orders.list', {}, (_ctx, a: { status?: string; orderType?: string; waiterId?: number; businessDate?: string }) => {
    const conds: string[] = []
    const params: unknown[] = []
    if (a?.status === 'active') conds.push("o.status IN ('open','held')")
    else if (a?.status) { conds.push('o.status=?'); params.push(a.status) }
    if (a?.orderType) { conds.push('o.order_type=?'); params.push(a.orderType) }
    if (a?.waiterId) { conds.push('o.waiter_id=?'); params.push(a.waiterId) }
    if (a?.businessDate) { conds.push('o.business_date=?'); params.push(a.businessDate) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return getDb()
      .prepare(
        `SELECT o.id, o.order_no orderNo, o.order_type orderType, o.source, o.status, o.table_id tableId,
                o.customer_name customerName, o.customer_phone customerPhone, o.waiter_id waiterId, w.name waiterName,
                o.pax, o.bill_requested billRequested, o.qr_pending qrPending, o.opened_at openedAt, o.updated_at updatedAt,
                (SELECT GROUP_CONCAT(t.number, '+') FROM order_tables ot JOIN dining_tables t ON t.id=ot.table_id WHERE ot.order_id=o.id) tableLabel,
                (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id=o.id AND oi.status!='cancelled') itemCount,
                (SELECT COALESCE(SUM(CASE WHEN oi.status!='cancelled' AND oi.is_complimentary=0
                  THEN ROUND(oi.qty*(oi.unit_price+oi.addons_total)) ELSE 0 END),0)
                 FROM order_items oi WHERE oi.order_id=o.id) subtotal
         FROM orders o LEFT JOIN users w ON w.id=o.waiter_id
         ${where} ORDER BY o.id DESC LIMIT 200`
      )
      .all(...params)
  })

  rpc('orders.get', {}, (_ctx, a: { orderId: number }) => loadOrderDetail(a.orderId))

  rpc('orders.forTable', {}, (_ctx, a: { tableId: number }) => {
    const row = getDb()
      .prepare("SELECT o.id FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') ORDER BY o.id DESC LIMIT 1")
      .get(a.tableId) as { id: number } | undefined
    return row ? loadOrderDetail(row.id) : null
  })

  rpc('orders.create', { perm: 'order.create' }, (ctx, a: any) => {
    const id = createOrderInternal(ctx, a)
    const detail = loadOrderDetail(id)
    if (detail.tableLabel) {
      notify('table_order', `Table ${detail.tableLabel} — New Order`, `Order ${detail.order_no} opened`, 'order', id)
    }
    emit('orders.changed', { orderId: id, isNew: true, tableLabel: detail.tableLabel, orderNo: detail.order_no })
    emit('tables.changed')
    return detail
  })

  rpc('orders.addItem', { perm: 'order.create' }, (ctx, a: any) => {
    addItemToOrderInternal(ctx.userId, a)
    emit('orders.changed', { orderId: a.orderId })
    emit('tables.changed')
    return loadOrderDetail(a.orderId)
  })

  rpc('orders.updateItem', { perm: 'order.create' }, (ctx, a: {
    orderId: number; itemId: number; qty?: number; unitPrice?: number; discountType?: DiscountType; discountValue?: number
    note?: string; isComplimentary?: boolean; auth?: AuthOverride
  }) => {
    const db = getDb()
    const it = db.prepare('SELECT * FROM order_items WHERE id=? AND order_id=?').get(a.itemId, a.orderId) as any
    if (!it) throw new AppError('Order item not found', 'NOT_FOUND')
    if (it.status === 'cancelled') throw new AppError('Item is already cancelled', 'INVALID_STATE')

    if (a.unitPrice !== undefined && a.unitPrice !== it.unit_price) ctx.authorize('order.price_override', a.auth)
    if (a.isComplimentary && !it.is_complimentary) ctx.authorize('order.complimentary', a.auth)
    if (a.discountValue && a.discountValue > 0) ctx.authorize('order.discount', a.auth)
    if (a.qty !== undefined && a.qty < it.qty && it.status === 'sent') ctx.authorize('order.item_delete', a.auth)

    tx(() => {
      const nextQty = a.qty !== undefined ? v.num(a.qty, 'Quantity', { min: 0.1, max: 999 }) : it.qty
      if (nextQty < it.invoiced_qty) throw new AppError('Quantity cannot be less than already billed quantity', 'VALIDATION')
      db.prepare(
        `UPDATE order_items SET qty=?, unit_price=?, discount_type=?, discount_value=?, note=?, is_complimentary=? WHERE id=?`
      ).run(
        nextQty,
        a.unitPrice !== undefined ? v.money(a.unitPrice, 'Item price') : it.unit_price,
        a.discountType !== undefined ? (a.discountType || null) : it.discount_type,
        a.discountValue !== undefined ? v.num(a.discountValue, 'Discount', { min: 0 }) : it.discount_value,
        a.note !== undefined ? (a.note?.trim() || null) : it.note,
        a.isComplimentary !== undefined ? (a.isComplimentary ? 1 : 0) : it.is_complimentary,
        it.id
      )
      db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(nowIso(), a.orderId)
    })
    emit('orders.changed', { orderId: a.orderId })
    emit('tables.changed')
    return loadOrderDetail(a.orderId)
  })

  rpc('orders.removeItem', { perm: 'order.create' }, (ctx: Ctx, a: { orderId: number; itemId: number; reason?: string; auth?: AuthOverride }) => {
    const db = getDb()
    const it = db.prepare('SELECT * FROM order_items WHERE id=? AND order_id=?').get(a.itemId, a.orderId) as any
    if (!it) throw new AppError('Item not found', 'NOT_FOUND')
    if (it.invoiced_qty > 0) throw new AppError('Cannot delete an item that is already billed', 'INVALID_STATE')

    let authUserId = ctx.userId
    if (it.status === 'sent') {
      authUserId = ctx.authorize('order.item_delete', a.auth)
    }
    tx(() => {
      if (it.status === 'pending') {
        db.prepare('DELETE FROM order_items WHERE id=?').run(it.id)
      } else {
        db.prepare("UPDATE order_items SET status='cancelled', cancel_reason=?, cancelled_by=?, cancelled_at=? WHERE id=?").run(
          a.reason?.trim() || 'Removed by staff', authUserId, nowIso(), it.id
        )
        // Generate a Cancel KOT slip for the kitchen department!
        const o = db.prepare('SELECT order_no, order_type, waiter_id FROM orders WHERE id=?').get(a.orderId) as any
        const dept = it.kitchen_dept_id ? (db.prepare('SELECT name FROM kitchen_departments WHERE id=?').get(it.kitchen_dept_id) as any) : null
        const waiter = o?.waiter_id ? (db.prepare('SELECT name FROM users WHERE id=?').get(o.waiter_id) as any) : null
        const bdate = businessDate()
        const kseq = nextSeq('kot', bdate)
        const kotNo = `CKOT-${padNo(kseq, 4)}`
        db.prepare(
          `INSERT INTO kots(uuid,branch_id,order_id,kot_no,kot_seq,department_id,department_name,table_label,order_type,waiter_name,order_no,status,kind,note,created_by,created_at,business_date)
           VALUES (?,1,?,?,?,?,?,?,?,?,?,'pending','cancel',?,?,?,?)`
        ).run(
          uuid(), a.orderId, kotNo, kseq, it.kitchen_dept_id || null, dept?.name || 'Kitchen',
          tableLabelForOrder(a.orderId), o.order_type, waiter?.name || '', o.order_no,
          `CANCEL ${it.qty}x ${it.name}${a.reason ? ' (' + a.reason + ')' : ''}`, authUserId, nowIso(), bdate
        )
      }
      db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(nowIso(), a.orderId)
    })
    logActivity(authUserId, 'order.remove_item', 'order', a.orderId, { itemId: it.id, name: it.name, wasSent: it.status === 'sent' })
    emit('orders.changed', { orderId: a.orderId })
    emit('kot.changed')
    emit('tables.changed')
    return loadOrderDetail(a.orderId)
  })

  rpc('orders.updateMeta', { perm: 'order.create' }, (ctx, a: {
    orderId: number; discountType?: DiscountType; discountValue?: number; discountReason?: string
    serviceChargeEnabled?: boolean; packingCharge?: number; deliveryCharge?: number; pax?: number
    waiterId?: number | null; customerId?: number | null; customerName?: string; customerPhone?: string
    deliveryAddress?: string; notes?: string; auth?: AuthOverride
  }) => {
    const db = getDb()
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(a.orderId) as any
    if (!o) throw new AppError('Order not found', 'NOT_FOUND')

    if (a.discountValue && a.discountValue > 0) {
      const discCfg = getSetting('discount')
      if (a.discountType === 'percent' && a.discountValue > discCfg.maxDiscountPercentWithoutAuth) {
        ctx.authorize('order.discount', a.auth)
      } else {
        ctx.authorize('order.discount', a.auth)
      }
    }

    db.prepare(
      `UPDATE orders SET discount_type=?, discount_value=?, discount_reason=?, service_charge_enabled=?,
       packing_charge=?, delivery_charge=?, pax=?, waiter_id=?, customer_id=?, customer_name=?,
       customer_phone=?, delivery_address=?, notes=?, updated_at=? WHERE id=?`
    ).run(
      a.discountType !== undefined ? (a.discountType || null) : o.discount_type,
      a.discountValue !== undefined ? v.num(a.discountValue, 'Discount', { min: 0 }) : o.discount_value,
      a.discountReason !== undefined ? (a.discountReason?.trim() || null) : o.discount_reason,
      a.serviceChargeEnabled !== undefined ? (a.serviceChargeEnabled ? 1 : 0) : o.service_charge_enabled,
      a.packingCharge !== undefined ? v.money(a.packingCharge, 'Packing charge') : o.packing_charge,
      a.deliveryCharge !== undefined ? v.money(a.deliveryCharge, 'Delivery charge') : o.delivery_charge,
      a.pax !== undefined ? v.int(a.pax, 'Guests', { min: 1, max: 100 }) : o.pax,
      a.waiterId !== undefined ? a.waiterId : o.waiter_id,
      a.customerId !== undefined ? a.customerId : o.customer_id,
      a.customerName !== undefined ? (a.customerName?.trim() || null) : o.customer_name,
      a.customerPhone !== undefined ? (a.customerPhone?.trim() || null) : o.customer_phone,
      a.deliveryAddress !== undefined ? (a.deliveryAddress?.trim() || null) : o.delivery_address,
      a.notes !== undefined ? (a.notes?.trim() || null) : o.notes,
      nowIso(), a.orderId
    )
    emit('orders.changed', { orderId: a.orderId })
    return loadOrderDetail(a.orderId)
  })

  rpc('orders.hold', { perm: 'order.create' }, (ctx, a: { orderId: number; hold: boolean }) => {
    const db = getDb()
    db.prepare('UPDATE orders SET status=?, updated_at=? WHERE id=? AND status IN (\'open\',\'held\')').run(a.hold ? 'held' : 'open', nowIso(), a.orderId)
    logActivity(ctx.userId, a.hold ? 'order.hold' : 'order.resume', 'order', a.orderId)
    emit('orders.changed', { orderId: a.orderId })
    emit('tables.changed')
    return loadOrderDetail(a.orderId)
  })

  rpc('orders.requestBill', { perm: 'order.create' }, (ctx, a: { orderId: number }) => {
    getDb().prepare('UPDATE orders SET bill_requested=1, bill_requested_at=?, updated_at=? WHERE id=?').run(nowIso(), nowIso(), a.orderId)
    logActivity(ctx.userId, 'order.request_bill', 'order', a.orderId)
    emit('orders.changed', { orderId: a.orderId })
    emit('tables.changed')
    return true
  })

  rpc('orders.cancel', { perm: 'order.create' }, (ctx, a: { orderId: number; reason?: string; auth?: AuthOverride }) => {
    const authUid = ctx.authorize('order.cancel', a.auth)
    const db = getDb()
    tx(() => {
      const paidInv = db.prepare("SELECT 1 FROM invoices WHERE order_id=? AND status!='cancelled' LIMIT 1").get(a.orderId)
      if (paidInv) throw new AppError('Cancel the invoice(s) before cancelling this order', 'INVALID_STATE')
      db.prepare("UPDATE orders SET status='cancelled', cancel_reason=?, cancelled_by=?, closed_at=?, updated_at=? WHERE id=?").run(
        a.reason?.trim() || 'Cancelled', authUid, nowIso(), nowIso(), a.orderId
      )
      db.prepare("UPDATE kots SET status='cancelled' WHERE order_id=? AND status!='served'").run(a.orderId)
      db.prepare('DELETE FROM order_tables WHERE order_id=?').run(a.orderId)
    })
    logActivity(authUid, 'order.cancel', 'order', a.orderId, { reason: a.reason })
    emit('orders.changed', { orderId: a.orderId })
    emit('tables.changed')
    emit('kot.changed')
    return true
  })

  // ───────────── Table Transfer, Change Table, Merge Tables, Transfer Items ─────────────
  rpc('orders.changeTable', { perm: 'table.transfer' }, (ctx, a: { orderId: number; targetTableId: number }) => {
    const db = getDb()
    tx(() => {
      const busy = db
        .prepare("SELECT o.id FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') AND o.id<>?")
        .get(a.targetTableId, a.orderId)
      if (busy) throw new AppError('Target table is already occupied. Use Merge Tables instead.', 'INVALID_STATE')
      db.prepare('DELETE FROM order_tables WHERE order_id=?').run(a.orderId)
      db.prepare('INSERT INTO order_tables(order_id,table_id,is_primary) VALUES (?,?,1)').run(a.orderId, a.targetTableId)
      db.prepare('UPDATE orders SET table_id=?, updated_at=? WHERE id=?').run(a.targetTableId, nowIso(), a.orderId)
      db.prepare('UPDATE dining_tables SET is_reserved=0 WHERE id=?').run(a.targetTableId)
      const label = tableLabelForOrder(a.orderId)
      db.prepare('UPDATE kots SET table_label=? WHERE order_id=?').run(label, a.orderId)
    })
    logActivity(ctx.userId, 'order.change_table', 'order', a.orderId, { targetTableId: a.targetTableId })
    emit('orders.changed', { orderId: a.orderId })
    emit('tables.changed')
    emit('kot.changed')
    return loadOrderDetail(a.orderId)
  })

  rpc('orders.mergeTables', { perm: 'table.transfer' }, (ctx, a: { sourceOrderId: number; targetTableId: number }) => {
    const db = getDb()
    const targetOrderId = tx(() => {
      const target = db
        .prepare("SELECT o.id FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') ORDER BY o.id DESC LIMIT 1")
        .get(a.targetTableId) as { id: number } | undefined

      if (!target) {
        // Target table is empty -> simply attach it to the source order as a merged table!
        db.prepare('INSERT OR IGNORE INTO order_tables(order_id,table_id,is_primary) VALUES (?,?,0)').run(a.sourceOrderId, a.targetTableId)
        db.prepare('UPDATE dining_tables SET is_reserved=0 WHERE id=?').run(a.targetTableId)
        db.prepare('UPDATE kots SET table_label=? WHERE order_id=?').run(tableLabelForOrder(a.sourceOrderId), a.sourceOrderId)
        return a.sourceOrderId
      }
      if (target.id === a.sourceOrderId) throw new AppError('Tables are already merged', 'VALIDATION')

      // Both tables have running orders -> move all items, KOTs, and tables from source into target
      db.prepare('UPDATE order_items SET order_id=? WHERE order_id=?').run(target.id, a.sourceOrderId)
      db.prepare('UPDATE kots SET order_id=? WHERE order_id=?').run(target.id, a.sourceOrderId)
      const srcTables = db.prepare('SELECT table_id FROM order_tables WHERE order_id=?').all(a.sourceOrderId) as { table_id: number }[]
      db.prepare('DELETE FROM order_tables WHERE order_id=?').run(a.sourceOrderId)
      for (const st of srcTables) db.prepare('INSERT OR IGNORE INTO order_tables(order_id,table_id,is_primary) VALUES (?,?,0)').run(target.id, st.table_id)
      db.prepare("UPDATE orders SET status='cancelled', cancel_reason='Merged into another table', closed_at=?, updated_at=? WHERE id=?").run(nowIso(), nowIso(), a.sourceOrderId)
      db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(nowIso(), target.id)
      db.prepare('UPDATE kots SET table_label=? WHERE order_id=?').run(tableLabelForOrder(target.id), target.id)
      return target.id
    })
    logActivity(ctx.userId, 'order.merge_tables', 'order', targetOrderId, { sourceOrderId: a.sourceOrderId, targetTableId: a.targetTableId })
    emit('orders.changed')
    emit('tables.changed')
    emit('kot.changed')
    return loadOrderDetail(targetOrderId)
  })

  rpc('orders.transferItems', { perm: 'table.transfer' }, (ctx, a: {
    sourceOrderId: number; targetTableId: number; itemIds: number[]
  }) => {
    if (!a.itemIds?.length) throw new AppError('Select items to transfer', 'VALIDATION')
    const db = getDb()
    const targetOrderId = tx(() => {
      let target = db
        .prepare("SELECT o.id FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') ORDER BY o.id DESC LIMIT 1")
        .get(a.targetTableId) as { id: number } | undefined
      if (!target) {
        const nid = createOrderInternal(ctx, { orderType: 'dine_in', tableId: a.targetTableId })
        target = { id: nid }
      }
      if (target.id === a.sourceOrderId) throw new AppError('Select a different target table', 'VALIDATION')
      const ph = a.itemIds.map(() => '?').join(',')
      db.prepare(`UPDATE order_items SET order_id=? WHERE order_id=? AND id IN (${ph}) AND invoiced_qty=0`).run(target.id, a.sourceOrderId, ...a.itemIds)
      db.prepare('UPDATE orders SET updated_at=? WHERE id IN (?,?)').run(nowIso(), a.sourceOrderId, target.id)
      return target.id
    })
    logActivity(ctx.userId, 'order.transfer_items', 'order', a.sourceOrderId, { targetOrderId, itemIds: a.itemIds })
    emit('orders.changed')
    emit('tables.changed')
    return { source: loadOrderDetail(a.sourceOrderId), target: loadOrderDetail(targetOrderId) }
  })
}
