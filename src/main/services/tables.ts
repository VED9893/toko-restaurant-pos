import { randomBytes } from 'crypto'
import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, logActivity, nowIso, v } from '../core/util'

const newQrToken = () => randomBytes(8).toString('hex')

export function registerTableServices(): void {
  // ───────────── floors ─────────────
  rpc('floors.list', {}, () =>
    getDb().prepare('SELECT id,name,sort,is_active isActive FROM floors WHERE is_active=1 ORDER BY sort,id').all()
  )

  rpc('floors.save', { perm: 'table.manage' }, (ctx, a: { id?: number; name: string; sort?: number }) => {
    const db = getDb()
    const name = v.str(a.name, 'Floor name', { max: 50 })
    const sort = Number.isFinite(Number(a.sort)) ? Number(a.sort) : 0
    if (a.id) {
      db.prepare('UPDATE floors SET name=?, sort=? WHERE id=?').run(name, sort, a.id)
      logActivity(ctx.userId, 'floor.update', 'floor', a.id, { name })
      emit('tables.changed')
      return a.id
    }
    const r = db.prepare('INSERT INTO floors(branch_id,name,sort) VALUES (1,?,?)').run(name, sort)
    logActivity(ctx.userId, 'floor.create', 'floor', Number(r.lastInsertRowid), { name })
    emit('tables.changed')
    return Number(r.lastInsertRowid)
  })

  rpc('floors.delete', { perm: 'table.manage' }, (ctx, a: { id: number }) => {
    const db = getDb()
    const busy = db
      .prepare(
        `SELECT 1 FROM order_tables ot JOIN orders o ON o.id=ot.order_id JOIN dining_tables t ON t.id=ot.table_id
         WHERE t.floor_id=? AND o.status IN ('open','held') LIMIT 1`
      )
      .get(a.id)
    if (busy) throw new AppError('Cannot delete a floor that has active table orders', 'IN_USE')
    tx(() => {
      db.prepare('UPDATE dining_tables SET is_active=0 WHERE floor_id=?').run(a.id)
      db.prepare('UPDATE floors SET is_active=0 WHERE id=?').run(a.id)
    })
    logActivity(ctx.userId, 'floor.delete', 'floor', a.id)
    emit('tables.changed')
    return true
  })

  // ───────────── tables ─────────────
  rpc('tables.list', {}, (_ctx, a: { floorId?: number }) => {
    const db = getDb()
    const where = a?.floorId ? 'AND t.floor_id=?' : ''
    const params = a?.floorId ? [a.floorId] : []
    const rows = db
      .prepare(
        `SELECT t.id, t.floor_id floorId, f.name floorName, t.number, t.name, t.capacity,
                t.is_reserved isReserved, t.reserved_for reservedFor, t.reserved_phone reservedPhone,
                t.reserved_at reservedAt, t.qr_token qrToken, t.sort,
                o.id orderId, o.order_no orderNo, o.status orderStatus, o.opened_at openedAt,
                o.pax, o.waiter_id waiterId, w.name waiterName, o.bill_requested billRequested,
                o.qr_pending qrPending,
                (SELECT COUNT(*) FROM order_tables ot2 WHERE ot2.order_id=o.id) mergedCount,
                (SELECT COALESCE(SUM(CASE WHEN oi.status!='cancelled' AND oi.is_complimentary=0
                  THEN ROUND(oi.qty*(oi.unit_price+oi.addons_total)) ELSE 0 END),0)
                 FROM order_items oi WHERE oi.order_id=o.id) runningSubtotal,
                (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id=o.id AND oi.status!='cancelled') itemCount
         FROM dining_tables t
         JOIN floors f ON f.id=t.floor_id
         LEFT JOIN order_tables ot ON ot.table_id=t.id
           AND ot.order_id = (
             SELECT o2.id FROM order_tables ot3 JOIN orders o2 ON o2.id=ot3.order_id
             WHERE ot3.table_id=t.id AND o2.status IN ('open','held') ORDER BY o2.id DESC LIMIT 1
           )
         LEFT JOIN orders o ON o.id=ot.order_id
         LEFT JOIN users w ON w.id=o.waiter_id
         WHERE t.is_active=1 AND f.is_active=1 ${where}
         ORDER BY f.sort, f.id, t.sort, t.id`
      )
      .all(...params) as any[]

    return rows.map((r) => ({
      ...r,
      status: r.orderId ? 'occupied' : r.isReserved ? 'reserved' : 'available'
    }))
  })

  rpc('tables.save', { perm: 'table.manage' }, (ctx, a: {
    id?: number; floorId: number; number: string; name?: string; capacity?: number; sort?: number
  }) => {
    const db = getDb()
    const floorId = v.int(a.floorId, 'Floor', { min: 1 })
    const number = v.str(a.number, 'Table number', { max: 20 })
    const name = v.str(a.name ?? '', 'Table name', { optional: true, max: 50 }) || null
    const capacity = v.int(a.capacity ?? 4, 'Capacity', { min: 1, max: 50 })
    const sort = Number.isFinite(Number(a.sort)) ? Number(a.sort) : 0
    if (a.id) {
      db.prepare('UPDATE dining_tables SET floor_id=?, number=?, name=?, capacity=?, sort=? WHERE id=?').run(
        floorId, number, name, capacity, sort, a.id
      )
      logActivity(ctx.userId, 'table.update', 'table', a.id, { number, floorId })
      emit('tables.changed')
      return a.id
    }
    const r = db
      .prepare('INSERT INTO dining_tables(branch_id,floor_id,number,name,capacity,qr_token,sort) VALUES (1,?,?,?,?,?,?)')
      .run(floorId, number, name, capacity, newQrToken(), sort)
    logActivity(ctx.userId, 'table.create', 'table', Number(r.lastInsertRowid), { number, floorId })
    emit('tables.changed')
    return Number(r.lastInsertRowid)
  })

  rpc('tables.delete', { perm: 'table.manage' }, (ctx, a: { id: number }) => {
    const db = getDb()
    const busy = db
      .prepare("SELECT 1 FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') LIMIT 1")
      .get(a.id)
    if (busy) throw new AppError('Cannot delete an occupied table', 'IN_USE')
    db.prepare('UPDATE dining_tables SET is_active=0 WHERE id=?').run(a.id)
    logActivity(ctx.userId, 'table.delete', 'table', a.id)
    emit('tables.changed')
    return true
  })

  rpc('tables.setReserved', { perm: ['table.view', 'table.manage'] }, (ctx, a: {
    id: number; reserved: boolean; reservedFor?: string; reservedPhone?: string; reservedAt?: string
  }) => {
    const db = getDb()
    if (a.reserved) {
      const busy = db
        .prepare("SELECT 1 FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') LIMIT 1")
        .get(a.id)
      if (busy) throw new AppError('Table is currently occupied', 'INVALID_STATE')
    }
    db.prepare('UPDATE dining_tables SET is_reserved=?, reserved_for=?, reserved_phone=?, reserved_at=? WHERE id=?').run(
      a.reserved ? 1 : 0,
      a.reserved ? (a.reservedFor?.trim() || 'Reserved') : null,
      a.reserved ? (a.reservedPhone?.trim() || null) : null,
      a.reserved ? (a.reservedAt || nowIso()) : null,
      a.id
    )
    logActivity(ctx.userId, a.reserved ? 'table.reserve' : 'table.unreserve', 'table', a.id)
    emit('tables.changed')
    return true
  })

  rpc('tables.history', { perm: 'table.view' }, (_ctx, a: { tableId: number; limit?: number }) => {
    return getDb()
      .prepare(
        `SELECT o.id, o.order_no orderNo, o.status, o.opened_at openedAt, o.closed_at closedAt,
                o.pax, w.name waiterName, o.customer_name customerName,
                (SELECT COALESCE(SUM(grand_total),0) FROM invoices i WHERE i.order_id=o.id AND i.status!='cancelled') totalBilled,
                (SELECT GROUP_CONCAT(invoice_no, ', ') FROM invoices i WHERE i.order_id=o.id AND i.status!='cancelled') invoiceNos
         FROM orders o
         LEFT JOIN users w ON w.id=o.waiter_id
         WHERE o.table_id=? OR o.id IN (SELECT order_id FROM order_tables WHERE table_id=?)
         ORDER BY o.id DESC LIMIT ?`
      )
      .all(a.tableId, a.tableId, Math.min(a.limit ?? 50, 200))
  })
}
