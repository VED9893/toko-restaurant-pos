import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, businessDate, getSetting, logActivity, nextSeq, nowIso, padNo, uuid, v } from '../core/util'
import { tableLabelForOrder, loadOrderDetail } from './orders'
import { buildKotEscPos, dispatchRawToPrinter, type KotPrintData } from '../printing/escpos'
import { KITCHEN_STATUSES, type KitchenStatus } from '../../shared/types'

export function getKotPrintData(kotId: number, reprint = false): KotPrintData {
  const db = getDb()
  const k = db.prepare('SELECT * FROM kots WHERE id=?').get(kotId) as any
  if (!k) throw new AppError('KOT not found', 'NOT_FOUND')
  const items = db.prepare('SELECT id,name,variant_name variantName,qty,note FROM order_items WHERE kot_id=? ORDER BY id').all(kotId) as any[]
  for (const it of items) {
    const ads = db.prepare('SELECT name,qty FROM order_item_addons WHERE order_item_id=?').all(it.id) as { name: string; qty: number }[]
    it.addons = ads.map((a) => (a.qty > 1 ? `${a.qty}x ${a.name}` : a.name))
  }
  return {
    kotNo: k.kot_no,
    orderNo: k.order_no || '',
    departmentName: k.department_name || 'Kitchen',
    tableLabel: k.table_label || '',
    orderType: k.order_type || 'dine_in',
    waiterName: k.waiter_name || '',
    createdAt: k.created_at,
    kind: k.kind === 'cancel' ? 'cancel' : 'new',
    note: k.note,
    reprint,
    items
  }
}

export async function printKotToDepartmentPrinter(kotId: number, reprint = false): Promise<{ printed: boolean; error?: string }> {
  const db = getDb()
  const k = db.prepare('SELECT id,department_id FROM kots WHERE id=?').get(kotId) as { id: number; department_id: number | null } | undefined
  if (!k) return { printed: false, error: 'KOT not found' }

  // Find department printer, else any active KOT printer
  const printer =
    (k.department_id
      ? db
          .prepare('SELECT p.* FROM kitchen_departments kd JOIN printers p ON p.id=kd.printer_id WHERE kd.id=? AND p.is_active=1')
          .get(k.department_id)
      : null) ||
    db.prepare("SELECT * FROM printers WHERE is_active=1 AND purpose IN ('kot','both') ORDER BY id LIMIT 1").get()

  if (!printer) return { printed: false, error: 'No kitchen printer configured' }
  const p = printer as any
  try {
    const data = getKotPrintData(kotId, reprint)
    const buf = buildKotEscPos(data, p.chars_per_line || 42, !!p.auto_cut)
    await dispatchRawToPrinter(p, buf)
    db.prepare('UPDATE kots SET print_count=print_count+1 WHERE id=?').run(kotId)
    db.prepare("INSERT INTO print_jobs(printer_id,type,ref_id,status,attempts,created_at) VALUES (?,'kot',?,'done',1,?)").run(p.id, kotId, nowIso())
    return { printed: true }
  } catch (e) {
    const msg = (e as Error).message
    db.prepare("INSERT INTO print_jobs(printer_id,type,ref_id,status,error,attempts,created_at) VALUES (?,'kot',?,'failed',?,1,?)").run(p.id, kotId, msg, nowIso())
    return { printed: false, error: msg }
  }
}

/** Generate separate KOTs per kitchen department for all unsent ('pending') items in an order. */
export async function sendKotForOrder(userId: number | null, orderId: number, note?: string, autoPrint = true) {
  const db = getDb()
  const invCfg = getSetting('invoice')
  const bdate = businessDate()
  const now = nowIso()

  const createdKots = tx(() => {
    const o = db.prepare('SELECT o.*, w.name waiterName FROM orders o LEFT JOIN users w ON w.id=o.waiter_id WHERE o.id=?').get(orderId) as any
    if (!o) throw new AppError('Order not found', 'NOT_FOUND')
    const pending = db.prepare("SELECT * FROM order_items WHERE order_id=? AND status='pending' ORDER BY id").all(orderId) as any[]
    if (!pending.length) throw new AppError('No new items to send to kitchen', 'VALIDATION')

    // Group items by kitchen department
    const groups = new Map<number, any[]>()
    for (const it of pending) {
      const did = it.kitchen_dept_id || 0
      ;(groups.get(did) || groups.set(did, []).get(did)!).push(it)
    }

    const tableLabel = tableLabelForOrder(orderId)
    const kots: { id: number; kotNo: string; departmentName: string }[] = []

    for (const [deptId, items] of groups.entries()) {
      const dept = deptId ? (db.prepare('SELECT id,name FROM kitchen_departments WHERE id=?').get(deptId) as { id: number; name: string } | undefined) : undefined
      const kseq = nextSeq('kot', bdate)
      const kotNo = `${invCfg.kotPrefix || 'KOT'}-${padNo(kseq, 4)}`
      const r = db
        .prepare(
          `INSERT INTO kots(uuid,branch_id,order_id,kot_no,kot_seq,department_id,department_name,table_label,
           order_type,waiter_name,order_no,status,kind,note,created_by,created_at,business_date)
           VALUES (?,1,?,?,?,?,?,?,?,?,?,'pending','new',?,?,?,?)`
        )
        .run(
          uuid(), orderId, kotNo, kseq, dept?.id || null, dept?.name || 'General Kitchen',
          tableLabel, o.order_type, o.waiterName || '', o.order_no, note?.trim() || null, userId, now, bdate
        )
      const kotId = Number(r.lastInsertRowid)
      const upd = db.prepare("UPDATE order_items SET status='sent', kot_id=? WHERE id=?")
      for (const it of items) upd.run(kotId, it.id)
      kots.push({ id: kotId, kotNo, departmentName: dept?.name || 'General Kitchen' })
    }
    db.prepare('UPDATE orders SET qr_pending=0, updated_at=? WHERE id=?').run(now, orderId)
    return kots
  })

  const printResults: { kotId: number; kotNo: string; printed: boolean; error?: string }[] = []
  if (autoPrint && invCfg.autoPrintKot) {
    for (const k of createdKots) {
      const pr = await printKotToDepartmentPrinter(k.id, false)
      printResults.push({ kotId: k.id, kotNo: k.kotNo, ...pr })
    }
  }

  logActivity(userId, 'kot.send', 'order', orderId, { kots: createdKots.map((k) => k.kotNo) })
  emit('kot.changed', { orderId, newKots: createdKots })
  emit('orders.changed', { orderId })
  emit('tables.changed')
  return { kots: createdKots, printResults, order: loadOrderDetail(orderId) }
}

export function registerKotServices(): void {
  rpc('kot.send', { perm: 'kot.print' }, (ctx, a: { orderId: number; note?: string; print?: boolean }) =>
    sendKotForOrder(ctx.userId, a.orderId, a.note, a.print !== false)
  )

  rpc('kot.reprint', { perm: 'kot.print' }, async (ctx, a: { kotId: number }) => {
    const res = await printKotToDepartmentPrinter(a.kotId, true)
    logActivity(ctx.userId, 'kot.reprint', 'kot', a.kotId)
    return { ...res, data: getKotPrintData(a.kotId, true) }
  })

  rpc('kot.preview', {}, (_ctx, a: { kotId: number }) => getKotPrintData(a.kotId, false))

  // Live Kitchen Display System (KDS)
  rpc('kds.list', { perm: 'kds.view' }, (_ctx, a: { departmentId?: number; status?: string; includeServed?: boolean }) => {
    const db = getDb()
    const conds = ["k.status != 'cancelled'"]
    const params: unknown[] = []
    if (!a?.includeServed) conds.push("k.status != 'served'")
    if (a?.departmentId) { conds.push('k.department_id=?'); params.push(a.departmentId) }
    if (a?.status && a.status !== 'all') { conds.push('k.status=?'); params.push(a.status) }
    const kots = db
      .prepare(`SELECT k.* FROM kots k WHERE ${conds.join(' AND ')} ORDER BY CASE k.status WHEN 'pending' THEN 1 WHEN 'preparing' THEN 2 WHEN 'ready' THEN 3 ELSE 4 END, k.id ASC LIMIT 120`)
      .all(...params) as any[]

    if (kots.length) {
      const ids = kots.map((k) => k.id)
      const items = db
        .prepare(`SELECT id,kot_id kotId,name,variant_name variantName,qty,note,status FROM order_items WHERE kot_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`)
        .all(...ids) as any[]
      const map = new Map<number, any[]>()
      for (const it of items) (map.get(it.kotId) || map.set(it.kotId, []).get(it.kotId)!).push(it)
      for (const k of kots) k.items = map.get(k.id) || []
    }
    return kots
  })

  rpc('kds.updateStatus', { perm: 'kds.update' }, (ctx, a: { kotId: number; status: KitchenStatus }) => {
    const status = v.oneOf(a.status, 'Kitchen status', KITCHEN_STATUSES)
    const now = nowIso()
    const db = getDb()
    const col = status === 'preparing' ? ', started_at=COALESCE(started_at,?)' : status === 'ready' ? ', ready_at=?' : status === 'served' ? ', served_at=?' : ''
    if (col) db.prepare(`UPDATE kots SET status=? ${col} WHERE id=?`).run(status, now, a.kotId)
    else db.prepare('UPDATE kots SET status=? WHERE id=?').run(status, a.kotId)
    logActivity(ctx.userId, 'kds.status', 'kot', a.kotId, { status })
    emit('kot.changed', { kotId: a.kotId, status })
    return true
  })
}
