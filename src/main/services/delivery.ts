import { getDb } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { logActivity, nowIso, v } from '../core/util'

const DELIVERY_STATUSES = ['new', 'assigned', 'out_for_delivery', 'delivered', 'failed', 'cancelled'] as const

export function registerDeliveryServices(): void {
  rpc('delivery.boys', { perm: 'delivery.view' }, () =>
    getDb()
      .prepare(
        `SELECT b.*,
                (SELECT COUNT(*) FROM deliveries d WHERE d.delivery_boy_id=b.id AND d.status IN ('assigned','out_for_delivery')) activeCount,
                (SELECT COUNT(*) FROM deliveries d WHERE d.delivery_boy_id=b.id AND d.status='delivered') deliveredCount
         FROM delivery_boys b WHERE b.is_active=1 ORDER BY b.name`
      )
      .all()
  )

  rpc('delivery.saveBoy', { perm: 'delivery.manage' }, (ctx, a: { id?: number; name: string; phone?: string; vehicle?: string; userId?: number | null }) => {
    const db = getDb()
    const name = v.str(a.name, 'Delivery boy name', { max: 80 })
    if (a.id) {
      db.prepare('UPDATE delivery_boys SET name=?, phone=?, vehicle=?, user_id=? WHERE id=?').run(name, a.phone || null, a.vehicle || null, a.userId || null, a.id)
      return a.id
    }
    const r = db.prepare('INSERT INTO delivery_boys(branch_id,name,phone,vehicle,user_id) VALUES (1,?,?,?,?)').run(name, a.phone || null, a.vehicle || null, a.userId || null)
    logActivity(ctx.userId, 'delivery_boy.create', 'delivery_boy', Number(r.lastInsertRowid), { name })
    return Number(r.lastInsertRowid)
  })

  rpc('delivery.list', { perm: 'delivery.view' }, (_ctx, a: { status?: string; from?: string; to?: string }) => {
    const conds: string[] = []
    const params: unknown[] = []
    if (a?.status && a.status !== 'all') { conds.push('d.status=?'); params.push(a.status) }
    if (a?.from) { conds.push('d.business_date>=?'); params.push(a.from) }
    if (a?.to) { conds.push('d.business_date<=?'); params.push(a.to) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return getDb()
      .prepare(
        `SELECT d.*, o.order_no orderNo, i.invoice_no invoiceNo, i.grand_total grandTotal, b.name boyName, b.phone boyPhone
         FROM deliveries d
         JOIN orders o ON o.id=d.order_id
         LEFT JOIN invoices i ON i.id=d.invoice_id
         LEFT JOIN delivery_boys b ON b.id=d.delivery_boy_id
         ${where} ORDER BY d.id DESC LIMIT 200`
      )
      .all(...params)
  })

  rpc('delivery.assign', { perm: 'delivery.manage' }, (ctx, a: { deliveryId: number; deliveryBoyId: number }) => {
    getDb()
      .prepare("UPDATE deliveries SET delivery_boy_id=?, status=CASE WHEN status='new' THEN 'assigned' ELSE status END, assigned_at=? WHERE id=?")
      .run(a.deliveryBoyId, nowIso(), a.deliveryId)
    logActivity(ctx.userId, 'delivery.assign', 'delivery', a.deliveryId, { deliveryBoyId: a.deliveryBoyId })
    emit('delivery.changed')
    return true
  })

  rpc('delivery.updateStatus', { perm: ['delivery.manage', 'delivery.view'] }, (ctx, a: {
    deliveryId: number; status: (typeof DELIVERY_STATUSES)[number]; codCollected?: number; paymentMode?: 'cod' | 'online' | 'prepaid'
  }) => {
    const st = v.oneOf(a.status, 'Delivery status', DELIVERY_STATUSES)
    const now = nowIso()
    const db = getDb()
    db.prepare(
      `UPDATE deliveries SET status=?,
         picked_at=CASE WHEN ?='out_for_delivery' THEN COALESCE(picked_at,?) ELSE picked_at END,
         delivered_at=CASE WHEN ?='delivered' THEN ? ELSE delivered_at END,
         cod_collected=COALESCE(?, cod_collected),
         payment_mode=COALESCE(?, payment_mode)
       WHERE id=?`
    ).run(st, st, now, st, now, a.codCollected !== undefined ? v.money(a.codCollected, 'COD collected') : null, a.paymentMode || null, a.deliveryId)
    logActivity(ctx.userId, 'delivery.status', 'delivery', a.deliveryId, { status: st })
    emit('delivery.changed')
    return true
  })
}
