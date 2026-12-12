import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, businessDate, likeArg, logActivity, notify, nowIso, v } from '../core/util'

/** Internal helper: adjust stock of a material (positive = stock in, negative = stock out FIFO). Must be called inside tx(). */
export function adjustMaterialStock(a: {
  materialId: number; qty: number; type: string; unitCost?: number; batchNo?: string | null; expiryDate?: string | null
  refType?: string; refId?: number; reason?: string; note?: string; userId?: number | null; purchaseId?: number | null
}): void {
  const db = getDb()
  const mat = db.prepare('SELECT id,name,current_stock,min_stock,cost_price FROM raw_materials WHERE id=?').get(a.materialId) as any
  if (!mat) throw new AppError('Raw material not found', 'NOT_FOUND')
  const now = nowIso()
  const bdate = businessDate()
  const unitCost = a.unitCost !== undefined ? Math.round(a.unitCost) : mat.cost_price

  if (a.qty > 0) {
    // Stock IN: create a lot and update weighted-average cost
    const r = db
      .prepare(
        `INSERT INTO stock_lots(material_id,batch_no,qty_in,qty_remaining,unit_cost,expiry_date,received_at,source,purchase_id)
         VALUES (?,?,?,?,?,?,?,?,?)`
      )
      .run(mat.id, a.batchNo || null, a.qty, a.qty, unitCost, a.expiryDate || null, now, a.type, a.purchaseId || null)
    const lotId = Number(r.lastInsertRowid)
    const nextStock = Number((mat.current_stock + a.qty).toFixed(4))
    const newAvgCost =
      nextStock > 0 && unitCost > 0
        ? Math.round(((Math.max(0, mat.current_stock) * mat.cost_price) + a.qty * unitCost) / nextStock)
        : mat.cost_price
    db.prepare('UPDATE raw_materials SET current_stock=?, cost_price=? WHERE id=?').run(nextStock, newAvgCost, mat.id)
    db.prepare(
      `INSERT INTO stock_movements(branch_id,material_id,lot_id,type,qty,unit_cost,balance_after,ref_type,ref_id,reason,note,user_id,at,business_date)
       VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(mat.id, lotId, a.type, a.qty, unitCost, nextStock, a.refType || null, a.refId || null, a.reason || null, a.note || null, a.userId || null, now, bdate)
  } else if (a.qty < 0) {
    // Stock OUT: consume FIFO lots (earliest expiry first, then oldest received)
    let rem = Math.abs(a.qty)
    const lots = db
      .prepare('SELECT id,qty_remaining FROM stock_lots WHERE material_id=? AND qty_remaining>0 ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, id ASC')
      .all(mat.id) as { id: number; qty_remaining: number }[]
    for (const lot of lots) {
      if (rem <= 0) break
      const take = Math.min(rem, lot.qty_remaining)
      db.prepare('UPDATE stock_lots SET qty_remaining=ROUND(qty_remaining-?,4) WHERE id=?').run(take, lot.id)
      rem = Number((rem - take).toFixed(4))
    }
    const nextStock = Number((mat.current_stock + a.qty).toFixed(4))
    db.prepare('UPDATE raw_materials SET current_stock=? WHERE id=?').run(nextStock, mat.id)
    db.prepare(
      `INSERT INTO stock_movements(branch_id,material_id,lot_id,type,qty,unit_cost,balance_after,ref_type,ref_id,reason,note,user_id,at,business_date)
       VALUES (1,?,NULL,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(mat.id, a.type, a.qty, unitCost, nextStock, a.refType || null, a.refId || null, a.reason || null, a.note || null, a.userId || null, now, bdate)

    if (mat.min_stock > 0 && nextStock <= mat.min_stock) {
      notify('low_stock', `Low Stock: ${mat.name}`, `Remaining: ${nextStock} (min ${mat.min_stock})`, 'raw_material', mat.id)
    }
  }
}

/** Deduct raw materials automatically based on product recipes when an invoice is created. */
export function deductStockForInvoice(invoiceId: number, userId: number | null): void {
  const db = getDb()
  const items = db.prepare('SELECT product_id,variant_id,qty FROM invoice_items WHERE invoice_id=?').all(invoiceId) as any[]
  for (const it of items) {
    if (!it.product_id) continue
    // Check variant-specific recipe first, fallback to product-level recipe
    const recipe =
      (it.variant_id
        ? db.prepare('SELECT id FROM recipes WHERE product_id=? AND variant_id=?').get(it.product_id, it.variant_id)
        : null) || db.prepare('SELECT id FROM recipes WHERE product_id=? AND variant_id IS NULL').get(it.product_id)
    if (!recipe) continue
    const rItems = db.prepare('SELECT material_id, qty FROM recipe_items WHERE recipe_id=?').all((recipe as any).id) as { material_id: number; qty: number }[]
    for (const ri of rItems) {
      const consume = Number((ri.qty * it.qty).toFixed(4))
      if (consume > 0) {
        adjustMaterialStock({
          materialId: ri.material_id,
          qty: -consume,
          type: 'sale',
          refType: 'invoice',
          refId: invoiceId,
          userId
        })
      }
    }
  }
  db.prepare('UPDATE invoices SET stock_deducted=1 WHERE id=?').run(invoiceId)
}

/** Reverse recipe deduction when an invoice is cancelled. */
export function reverseStockForInvoice(invoiceId: number, userId: number | null): void {
  const db = getDb()
  const movs = db.prepare("SELECT material_id, qty, unit_cost FROM stock_movements WHERE ref_type='invoice' AND ref_id=? AND type='sale'").all(invoiceId) as any[]
  for (const m of movs) {
    adjustMaterialStock({
      materialId: m.material_id,
      qty: Math.abs(m.qty),
      type: 'sale_reversal',
      unitCost: m.unit_cost,
      refType: 'invoice',
      refId: invoiceId,
      reason: 'Invoice cancelled',
      userId
    })
  }
}

export function registerInventoryServices(): void {
  rpc('inventory.materials', { perm: 'inventory.view' }, (_ctx, a: { search?: string; lowStockOnly?: boolean }) => {
    const conds = ['m.is_active=1']
    const params: unknown[] = []
    if (a?.lowStockOnly) conds.push('m.min_stock>0 AND m.current_stock<=m.min_stock')
    if (a?.search?.trim()) {
      const q = likeArg(a.search.trim())
      conds.push("(m.name LIKE ? ESCAPE '\\' OR m.code LIKE ? ESCAPE '\\' OR m.category LIKE ? ESCAPE '\\')")
      params.push(q, q, q)
    }
    return getDb()
      .prepare(
        `SELECT m.id, m.code, m.name, m.category, m.unit, m.min_stock minStock, m.reorder_qty reorderQty,
                m.cost_price costPrice, m.current_stock currentStock, m.track_expiry trackExpiry,
                m.shelf_life_days shelfLifeDays, m.supplier_id supplierId, s.name supplierName,
                (SELECT MIN(expiry_date) FROM stock_lots l WHERE l.material_id=m.id AND l.qty_remaining>0 AND l.expiry_date IS NOT NULL) nearestExpiry
         FROM raw_materials m LEFT JOIN suppliers s ON s.id=m.supplier_id
         WHERE ${conds.join(' AND ')} ORDER BY m.name COLLATE NOCASE`
      )
      .all(...params)
  })

  rpc('inventory.saveMaterial', { perm: 'inventory.edit' }, (ctx, a: {
    id?: number; code?: string; name: string; category?: string; unit: string; minStock?: number; reorderQty?: number
    costPrice?: number; openingStock?: number; trackExpiry?: boolean; shelfLifeDays?: number; supplierId?: number | null
  }) => {
    const db = getDb()
    const name = v.str(a.name, 'Material name', { max: 100 })
    const unit = v.str(a.unit || 'kg', 'Unit', { max: 20 })
    const minStock = v.num(a.minStock ?? 0, 'Minimum stock', { min: 0 })
    const reorderQty = v.num(a.reorderQty ?? 0, 'Reorder qty', { min: 0 })
    const costPrice = v.money(a.costPrice ?? 0, 'Cost price')

    const id = tx(() => {
      if (a.id) {
        db.prepare(
          `UPDATE raw_materials SET code=?, name=?, category=?, unit=?, min_stock=?, reorder_qty=?,
           cost_price=?, track_expiry=?, shelf_life_days=?, supplier_id=? WHERE id=?`
        ).run(a.code?.trim() || null, name, a.category?.trim() || null, unit, minStock, reorderQty, costPrice, a.trackExpiry ? 1 : 0, a.shelfLifeDays || null, a.supplierId || null, a.id)
        return a.id
      }
      const r = db
        .prepare(
          `INSERT INTO raw_materials(branch_id,code,name,category,unit,min_stock,reorder_qty,cost_price,track_expiry,shelf_life_days,supplier_id,created_at)
           VALUES (1,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(a.code?.trim() || null, name, a.category?.trim() || null, unit, minStock, reorderQty, costPrice, a.trackExpiry ? 1 : 0, a.shelfLifeDays || null, a.supplierId || null, nowIso())
      const mid = Number(r.lastInsertRowid)
      if (a.openingStock && a.openingStock > 0) {
        adjustMaterialStock({ materialId: mid, qty: Number(a.openingStock), type: 'opening', unitCost: costPrice, userId: ctx.userId })
      }
      return mid
    })
    logActivity(ctx.userId, a.id ? 'material.update' : 'material.create', 'raw_material', id, { name })
    emit('inventory.changed')
    return id
  })

  rpc('inventory.deleteMaterial', { perm: 'inventory.edit' }, (ctx, a: { id: number }) => {
    getDb().prepare('UPDATE raw_materials SET is_active=0 WHERE id=?').run(a.id)
    logActivity(ctx.userId, 'material.delete', 'raw_material', a.id)
    emit('inventory.changed')
    return true
  })

  rpc('inventory.move', { perm: 'inventory.edit' }, (ctx, a: {
    materialId: number; type: 'stock_in' | 'stock_out' | 'wastage' | 'adjustment'; qty: number
    unitCost?: number; batchNo?: string; expiryDate?: string; reason?: string; note?: string
  }) => {
    const qtyRaw = v.num(a.qty, 'Quantity')
    if (qtyRaw === 0) throw new AppError('Quantity cannot be zero', 'VALIDATION')
    const signed = a.type === 'stock_in' ? Math.abs(qtyRaw) : a.type === 'stock_out' || a.type === 'wastage' ? -Math.abs(qtyRaw) : qtyRaw
    tx(() =>
      adjustMaterialStock({
        materialId: a.materialId, qty: signed, type: a.type, unitCost: a.unitCost,
        batchNo: a.batchNo, expiryDate: a.expiryDate, reason: a.reason, note: a.note, userId: ctx.userId
      })
    )
    logActivity(ctx.userId, `inventory.${a.type}`, 'raw_material', a.materialId, { qty: signed })
    emit('inventory.changed')
    return true
  })

  rpc('inventory.movements', { perm: 'inventory.view' }, (_ctx, a: { materialId?: number; type?: string; from?: string; to?: string; limit?: number }) => {
    const conds: string[] = []
    const params: unknown[] = []
    if (a?.materialId) { conds.push('sm.material_id=?'); params.push(a.materialId) }
    if (a?.type) { conds.push('sm.type=?'); params.push(a.type) }
    if (a?.from) { conds.push('sm.business_date>=?'); params.push(a.from) }
    if (a?.to) { conds.push('sm.business_date<=?'); params.push(a.to) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return getDb()
      .prepare(
        `SELECT sm.id, sm.material_id materialId, m.name materialName, m.unit, sm.type, sm.qty,
                sm.unit_cost unitCost, sm.balance_after balanceAfter, sm.reason, sm.note,
                u.name userName, sm.at, sm.business_date businessDate
         FROM stock_movements sm JOIN raw_materials m ON m.id=sm.material_id LEFT JOIN users u ON u.id=sm.user_id
         ${where} ORDER BY sm.id DESC LIMIT ?`
      )
      .all(...params, Math.min(a?.limit ?? 100, 500))
  })

  rpc('inventory.expiring', { perm: 'inventory.view' }, (_ctx, a: { withinDays?: number }) => {
    const days = Math.max(1, Number(a?.withinDays ?? 14))
    const cutoff = new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10)
    return getDb()
      .prepare(
        `SELECT l.id, l.material_id materialId, m.name materialName, m.unit, l.batch_no batchNo,
                l.qty_remaining qtyRemaining, l.expiry_date expiryDate, l.unit_cost unitCost
         FROM stock_lots l JOIN raw_materials m ON m.id=l.material_id
         WHERE l.qty_remaining>0 AND l.expiry_date IS NOT NULL AND l.expiry_date<=?
         ORDER BY l.expiry_date ASC`
      )
      .all(cutoff)
  })

  // ───────────── recipes ─────────────
  rpc('inventory.recipes', { perm: 'inventory.view' }, () => {
    const db = getDb()
    const recs = db
      .prepare(
        `SELECT r.id, r.product_id productId, p.name productName, r.variant_id variantId, pv.name variantName, r.notes
         FROM recipes r JOIN products p ON p.id=r.product_id LEFT JOIN product_variants pv ON pv.id=r.variant_id
         ORDER BY p.name`
      )
      .all() as any[]
    const items = db
      .prepare(
        `SELECT ri.recipe_id recipeId, ri.material_id materialId, m.name materialName, m.unit, m.cost_price costPrice, ri.qty
         FROM recipe_items ri JOIN raw_materials m ON m.id=ri.material_id`
      )
      .all() as any[]
    return recs.map((r) => ({ ...r, items: items.filter((i) => i.recipeId === r.id) }))
  })

  rpc('inventory.saveRecipe', { perm: 'inventory.edit' }, (ctx, a: {
    productId: number; variantId?: number | null; notes?: string; items: { materialId: number; qty: number }[]
  }) => {
    const db = getDb()
    const id = tx(() => {
      const ex = db
        .prepare('SELECT id FROM recipes WHERE product_id=? AND COALESCE(variant_id,0)=COALESCE(?,0)')
        .get(a.productId, a.variantId || null) as { id: number } | undefined
      const rid = ex
        ? (db.prepare('UPDATE recipes SET notes=? WHERE id=?').run(a.notes || null, ex.id), ex.id)
        : Number(db.prepare('INSERT INTO recipes(product_id,variant_id,notes) VALUES (?,?,?)').run(a.productId, a.variantId || null, a.notes || null).lastInsertRowid)
      db.prepare('DELETE FROM recipe_items WHERE recipe_id=?').run(rid)
      const ins = db.prepare('INSERT INTO recipe_items(recipe_id,material_id,qty) VALUES (?,?,?)')
      for (const it of a.items || []) ins.run(rid, it.materialId, v.num(it.qty, 'Ingredient qty', { min: 0.0001 }))
      return rid
    })
    logActivity(ctx.userId, 'recipe.save', 'recipe', id, { productId: a.productId })
    emit('inventory.changed')
    return id
  })

  // ───────────── physical stock audit ─────────────
  rpc('inventory.audits', { perm: 'inventory.view' }, () =>
    getDb().prepare('SELECT a.*, u.name userName FROM stock_audits a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 50').all()
  )

  rpc('inventory.commitAudit', { perm: 'inventory.edit' }, (ctx, a: {
    name: string; note?: string; items: { materialId: number; countedQty: number }[]
  }) => {
    const db = getDb()
    const aid = tx(() => {
      const now = nowIso()
      const r = db
        .prepare("INSERT INTO stock_audits(branch_id,name,status,started_at,completed_at,user_id,note) VALUES (1,?,'completed',?,?,?,?)")
        .run(v.str(a.name, 'Audit name'), now, now, ctx.userId, a.note || null)
      const id = Number(r.lastInsertRowid)
      for (const it of a.items || []) {
        const m = db.prepare('SELECT current_stock,cost_price FROM raw_materials WHERE id=?').get(it.materialId) as any
        if (!m) continue
        const diff = Number((it.countedQty - m.current_stock).toFixed(4))
        db.prepare('INSERT INTO stock_audit_items(audit_id,material_id,system_qty,counted_qty,diff_qty,unit_cost) VALUES (?,?,?,?,?,?)').run(
          id, it.materialId, m.current_stock, it.countedQty, diff, m.cost_price
        )
        if (diff !== 0) {
          adjustMaterialStock({ materialId: it.materialId, qty: diff, type: 'audit', refType: 'audit', refId: id, reason: a.name, userId: ctx.userId })
        }
      }
      return id
    })
    logActivity(ctx.userId, 'inventory.audit', 'stock_audit', aid)
    emit('inventory.changed')
    return aid
  })
}
