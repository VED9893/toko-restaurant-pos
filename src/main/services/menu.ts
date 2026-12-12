import ExcelJS from 'exceljs'
import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { host } from '../core/host'
import { AppError, likeArg, logActivity, nowIso, uuid, v } from '../core/util'
import { toPaise, toRupees, fmtMoney } from '../../shared/money'
import { reportHtml } from '../printing/templates'

export interface ProductSaveInput {
  id?: number
  code: string
  barcode?: string
  name: string
  categoryId?: number | null
  subcategoryId?: number | null
  kitchenDeptId?: number | null
  description?: string
  image?: string
  purchasePrice?: number
  price: number
  gstRate?: number
  hsn?: string
  vegType?: 'veg' | 'nonveg' | 'egg'
  isAvailable?: boolean
  isActive?: boolean
  isFavorite?: boolean
  isCombo?: boolean
  sort?: number
  prepMinutes?: number | null
  variants?: { id?: number; kind: string; name: string; price: number; purchasePrice?: number; code?: string; barcode?: string; isDefault?: boolean }[]
  addonGroupIds?: number[]
  comboItems?: { productId: number; variantId?: number | null; qty: number }[]
}

export function registerMenuServices(): void {
  // ───────────── kitchen departments ─────────────
  rpc('menu.departments', {}, () =>
    getDb()
      .prepare(
        `SELECT kd.id, kd.name, kd.color, kd.printer_id printerId, p.name printerName, kd.sort, kd.is_active isActive
         FROM kitchen_departments kd LEFT JOIN printers p ON p.id=kd.printer_id
         WHERE kd.is_active=1 ORDER BY kd.sort, kd.id`
      )
      .all()
  )

  rpc('menu.saveDepartment', { perm: ['menu.edit', 'printer.manage'] }, (ctx, a: { id?: number; name: string; color?: string; printerId?: number | null }) => {
    const db = getDb()
    const name = v.str(a.name, 'Department name', { max: 50 })
    if (a.id) {
      db.prepare('UPDATE kitchen_departments SET name=?, color=?, printer_id=? WHERE id=?').run(name, a.color || '#f97316', a.printerId || null, a.id)
      emit('menu.changed')
      return a.id
    }
    const r = db.prepare('INSERT INTO kitchen_departments(branch_id,name,color,printer_id) VALUES (1,?,?,?)').run(name, a.color || '#f97316', a.printerId || null)
    logActivity(ctx.userId, 'department.create', 'kitchen_department', Number(r.lastInsertRowid), { name })
    emit('menu.changed')
    return Number(r.lastInsertRowid)
  })

  // ───────────── categories ─────────────
  rpc('menu.categories', {}, (_ctx, a: { includeInactive?: boolean }) =>
    getDb()
      .prepare(
        `SELECT c.id, c.parent_id parentId, c.name, c.color, c.image, c.sort,
                c.kitchen_dept_id kitchenDeptId, kd.name kitchenDeptName, c.is_active isActive,
                (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.deleted_at IS NULL AND p.is_active=1) productCount
         FROM categories c LEFT JOIN kitchen_departments kd ON kd.id=c.kitchen_dept_id
         ${a?.includeInactive ? '' : 'WHERE c.is_active=1'}
         ORDER BY c.sort, c.name`
      )
      .all()
  )

  rpc('menu.saveCategory', { perm: 'menu.edit' }, (ctx, a: {
    id?: number; name: string; parentId?: number | null; kitchenDeptId?: number | null; color?: string; sort?: number; isActive?: boolean
  }) => {
    const db = getDb()
    const name = v.str(a.name, 'Category name', { max: 60 })
    if (a.id) {
      db.prepare('UPDATE categories SET name=?, parent_id=?, kitchen_dept_id=?, color=?, sort=?, is_active=? WHERE id=?').run(
        name, a.parentId || null, a.kitchenDeptId || null, a.color || '#f97316', Number(a.sort || 0), a.isActive === false ? 0 : 1, a.id
      )
      emit('menu.changed')
      return a.id
    }
    const r = db
      .prepare('INSERT INTO categories(branch_id,parent_id,name,kitchen_dept_id,color,sort) VALUES (1,?,?,?,?,?)')
      .run(a.parentId || null, name, a.kitchenDeptId || null, a.color || '#f97316', Number(a.sort || 0))
    logActivity(ctx.userId, 'category.create', 'category', Number(r.lastInsertRowid), { name })
    emit('menu.changed')
    return Number(r.lastInsertRowid)
  })

  rpc('menu.deleteCategory', { perm: 'menu.edit' }, (ctx, a: { id: number }) => {
    getDb().prepare('UPDATE categories SET is_active=0 WHERE id=?').run(a.id)
    logActivity(ctx.userId, 'category.delete', 'category', a.id)
    emit('menu.changed')
    return true
  })

  // ───────────── addon groups ─────────────
  rpc('menu.addonGroups', {}, () => {
    const db = getDb()
    const groups = db.prepare('SELECT id,name,min_select minSelect,max_select maxSelect,is_active isActive FROM addon_groups WHERE is_active=1 ORDER BY id').all() as any[]
    const addons = db.prepare('SELECT id,group_id groupId,name,price,veg_type vegType,is_active isActive,sort FROM addons WHERE is_active=1 ORDER BY sort,id').all() as any[]
    return groups.map((g) => ({ ...g, addons: addons.filter((x) => x.groupId === g.id) }))
  })

  rpc('menu.saveAddonGroup', { perm: 'menu.edit' }, (ctx, a: {
    id?: number; name: string; minSelect?: number; maxSelect?: number
    addons: { id?: number; name: string; price: number; vegType?: string }[]
  }) => {
    const db = getDb()
    const name = v.str(a.name, 'Add-on group name', { max: 60 })
    const id = tx(() => {
      let gid = a.id
      if (gid) {
        db.prepare('UPDATE addon_groups SET name=?, min_select=?, max_select=? WHERE id=?').run(name, Number(a.minSelect || 0), Number(a.maxSelect || 0), gid)
        db.prepare('DELETE FROM addons WHERE group_id=?').run(gid)
      } else {
        gid = Number(db.prepare('INSERT INTO addon_groups(branch_id,name,min_select,max_select) VALUES (1,?,?,?)').run(name, Number(a.minSelect || 0), Number(a.maxSelect || 0)).lastInsertRowid)
      }
      const ins = db.prepare('INSERT INTO addons(group_id,name,price,veg_type,sort) VALUES (?,?,?,?,?)')
      ;(a.addons || []).forEach((ad, i) => ins.run(gid, v.str(ad.name, 'Add-on name'), v.money(ad.price, 'Add-on price'), ad.vegType || 'veg', i))
      return gid
    })
    logActivity(ctx.userId, 'addon_group.save', 'addon_group', id, { name })
    emit('menu.changed')
    return id
  })

  // ───────────── products (fast paginated for 50,000+ items) ─────────────
  rpc('menu.products', {}, (_ctx, a: {
    search?: string; categoryId?: number; vegType?: string; favoritesOnly?: boolean; availableOnly?: boolean
    includeInactive?: boolean; page?: number; pageSize?: number
  }) => {
    const db = getDb()
    const conds = ['p.deleted_at IS NULL']
    const params: unknown[] = []
    if (!a?.includeInactive) conds.push('p.is_active=1')
    if (a?.availableOnly) conds.push('p.is_available=1')
    if (a?.favoritesOnly) conds.push('p.is_favorite=1')
    if (a?.categoryId) { conds.push('(p.category_id=? OR p.subcategory_id=?)'); params.push(a.categoryId, a.categoryId) }
    if (a?.vegType && a.vegType !== 'all') { conds.push('p.veg_type=?'); params.push(a.vegType) }
    if (a?.search?.trim()) {
      const q = likeArg(a.search.trim())
      conds.push("(p.name LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\')")
      params.push(q, q, q)
    }
    const where = conds.join(' AND ')
    const page = Math.max(1, Number(a?.page || 1))
    const pageSize = Math.min(200, Math.max(10, Number(a?.pageSize || 60)))
    const offset = (page - 1) * pageSize

    const total = (db.prepare(`SELECT COUNT(*) n FROM products p WHERE ${where}`).get(...params) as { n: number }).n
    const rows = db
      .prepare(
        `SELECT p.id, p.code, p.barcode, p.name, p.category_id categoryId, c.name categoryName,
                p.subcategory_id subcategoryId, p.kitchen_dept_id kitchenDeptId,
                COALESCE(p.kitchen_dept_id, c.kitchen_dept_id) effectiveDeptId,
                kd.name kitchenDeptName, p.description, p.image, p.purchase_price purchasePrice,
                p.price, p.gst_rate gstRate, p.hsn, p.veg_type vegType,
                p.is_available isAvailable, p.is_active isActive, p.is_favorite isFavorite,
                p.is_combo isCombo, p.sort, p.prep_minutes prepMinutes
         FROM products p
         LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN kitchen_departments kd ON kd.id=COALESCE(p.kitchen_dept_id, c.kitchen_dept_id)
         WHERE ${where}
         ORDER BY p.is_favorite DESC, p.sort, p.name COLLATE NOCASE
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as any[]

    if (rows.length > 0) {
      const ids = rows.map((r) => r.id)
      const ph = ids.map(() => '?').join(',')
      const variants = db
        .prepare(`SELECT id,product_id productId,kind,name,price,purchase_price purchasePrice,code,barcode,is_default isDefault FROM product_variants WHERE product_id IN (${ph}) AND is_active=1 ORDER BY sort,id`)
        .all(...ids) as any[]
      const pag = db
        .prepare(`SELECT product_id productId, group_id groupId FROM product_addon_groups WHERE product_id IN (${ph})`)
        .all(...ids) as any[]
      const vMap = new Map<number, any[]>()
      for (const vr of variants) (vMap.get(vr.productId) || vMap.set(vr.productId, []).get(vr.productId)!).push(vr)
      const aMap = new Map<number, number[]>()
      for (const pg of pag) (aMap.get(pg.productId) || aMap.set(pg.productId, []).get(pg.productId)!).push(pg.groupId)
      for (const r of rows) {
        r.variants = vMap.get(r.id) || []
        r.addonGroupIds = aMap.get(r.id) || []
      }
    }
    return { items: rows, total, page, pageSize }
  })

  rpc('menu.findByBarcode', {}, (_ctx, a: { barcode: string }) => {
    const db = getDb()
    const bc = String(a.barcode ?? '').trim()
    if (!bc) return null
    const vr = db.prepare('SELECT id,product_id productId,name,price FROM product_variants WHERE barcode=? AND is_active=1 LIMIT 1').get(bc) as any
    const prod = vr
      ? db.prepare('SELECT * FROM products WHERE id=? AND deleted_at IS NULL AND is_active=1').get(vr.productId)
      : db.prepare('SELECT * FROM products WHERE (barcode=? OR code=?) AND deleted_at IS NULL AND is_active=1 LIMIT 1').get(bc, bc)
    return prod ? { product: prod, variant: vr ?? null } : null
  })

  rpc('menu.saveProduct', { perm: 'menu.edit' }, (ctx, a: ProductSaveInput) => {
    const db = getDb()
    const name = v.str(a.name, 'Product name', { max: 120 })
    const code = v.str(a.code, 'Product code', { max: 40 }).toUpperCase()
    const price = v.money(a.price, 'Selling price')
    const purchasePrice = v.money(a.purchasePrice ?? 0, 'Purchase price')
    const gstRate = v.num(a.gstRate ?? 5, 'GST %', { min: 0, max: 50 })
    const vegType = v.oneOf(a.vegType ?? 'veg', 'Veg/Non-Veg', ['veg', 'nonveg', 'egg'] as const)

    const id = tx(() => {
      let pid = a.id
      if (pid) {
        db.prepare(
          `UPDATE products SET code=?, barcode=?, name=?, category_id=?, subcategory_id=?, kitchen_dept_id=?,
           description=?, image=?, purchase_price=?, price=?, gst_rate=?, hsn=?, veg_type=?,
           is_available=?, is_active=?, is_favorite=?, is_combo=?, sort=?, prep_minutes=?, updated_at=?
           WHERE id=?`
        ).run(
          code, a.barcode?.trim() || null, name, a.categoryId || null, a.subcategoryId || null, a.kitchenDeptId || null,
          a.description?.trim() || null, a.image || null, purchasePrice, price, gstRate, a.hsn?.trim() || null, vegType,
          a.isAvailable === false ? 0 : 1, a.isActive === false ? 0 : 1, a.isFavorite ? 1 : 0, a.isCombo ? 1 : 0,
          Number(a.sort || 0), a.prepMinutes ?? null, nowIso(), pid
        )
      } else {
        pid = Number(
          db
            .prepare(
              `INSERT INTO products(uuid,branch_id,code,barcode,name,category_id,subcategory_id,kitchen_dept_id,
               description,image,purchase_price,price,gst_rate,hsn,veg_type,is_available,is_active,is_favorite,is_combo,sort,prep_minutes,created_at)
               VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
            )
            .run(
              uuid(), code, a.barcode?.trim() || null, name, a.categoryId || null, a.subcategoryId || null, a.kitchenDeptId || null,
              a.description?.trim() || null, a.image || null, purchasePrice, price, gstRate, a.hsn?.trim() || null, vegType,
              a.isAvailable === false ? 0 : 1, a.isActive === false ? 0 : 1, a.isFavorite ? 1 : 0, a.isCombo ? 1 : 0,
              Number(a.sort || 0), a.prepMinutes ?? null, nowIso()
            ).lastInsertRowid
        )
      }

      if (Array.isArray(a.variants)) {
        db.prepare('DELETE FROM product_variants WHERE product_id=?').run(pid)
        const insV = db.prepare(
          'INSERT INTO product_variants(product_id,kind,name,price,purchase_price,code,barcode,is_default,sort) VALUES (?,?,?,?,?,?,?,?,?)'
        )
        a.variants.forEach((vr, i) =>
          insV.run(pid, vr.kind || 'portion', v.str(vr.name, 'Variant name'), v.money(vr.price, 'Variant price'), v.money(vr.purchasePrice ?? 0, 'Purchase price'), vr.code || null, vr.barcode || null, vr.isDefault ? 1 : 0, i)
        )
      }
      if (Array.isArray(a.addonGroupIds)) {
        db.prepare('DELETE FROM product_addon_groups WHERE product_id=?').run(pid)
        const insA = db.prepare('INSERT OR IGNORE INTO product_addon_groups(product_id,group_id) VALUES (?,?)')
        for (const gid of a.addonGroupIds) insA.run(pid, gid)
      }
      if (Array.isArray(a.comboItems)) {
        db.prepare('DELETE FROM combo_items WHERE combo_product_id=?').run(pid)
        const insC = db.prepare('INSERT INTO combo_items(combo_product_id,product_id,variant_id,qty) VALUES (?,?,?,?)')
        for (const ci of a.comboItems) insC.run(pid, ci.productId, ci.variantId || null, v.num(ci.qty, 'Combo qty', { min: 0.1 }))
      }
      return pid
    })

    logActivity(ctx.userId, a.id ? 'product.update' : 'product.create', 'product', id, { code, name })
    emit('menu.changed')
    return id
  })

  rpc('menu.deleteProduct', { perm: 'menu.edit' }, (ctx, a: { id: number }) => {
    getDb().prepare('UPDATE products SET is_active=0, deleted_at=? WHERE id=?').run(nowIso(), a.id)
    logActivity(ctx.userId, 'product.delete', 'product', a.id)
    emit('menu.changed')
    return true
  })

  rpc('menu.bulkUpdate', { perm: 'menu.edit' }, (ctx, a: {
    ids: number[]; isAvailable?: boolean; isActive?: boolean; gstRate?: number; categoryId?: number; priceAdjustPercent?: number
  }) => {
    if (!a.ids?.length) throw new AppError('Select at least one product', 'VALIDATION')
    const db = getDb()
    tx(() => {
      for (const id of a.ids) {
        if (a.isAvailable !== undefined) db.prepare('UPDATE products SET is_available=? WHERE id=?').run(a.isAvailable ? 1 : 0, id)
        if (a.isActive !== undefined) db.prepare('UPDATE products SET is_active=? WHERE id=?').run(a.isActive ? 1 : 0, id)
        if (a.gstRate !== undefined) db.prepare('UPDATE products SET gst_rate=? WHERE id=?').run(v.num(a.gstRate, 'GST %', { min: 0, max: 50 }), id)
        if (a.categoryId !== undefined) db.prepare('UPDATE products SET category_id=? WHERE id=?').run(a.categoryId, id)
        if (a.priceAdjustPercent) {
          db.prepare('UPDATE products SET price=MAX(0, ROUND(price * (1 + ?/100.0))) WHERE id=?').run(a.priceAdjustPercent, id)
        }
      }
    })
    logActivity(ctx.userId, 'product.bulk_update', 'product', String(a.ids.length))
    emit('menu.changed')
    return a.ids.length
  })

  // ───────────── Excel export / import / PDF export ─────────────
  rpc('menu.exportExcel', { perm: 'menu.import' }, async (_ctx, a: { path?: string }) => {
    const dest = a?.path || (await host.pickSaveFile({ title: 'Export Menu to Excel', defaultPath: 'toko-menu.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] }))
    if (!dest) return null
    const rows = getDb()
      .prepare(
        `SELECT p.code, p.barcode, p.name, c.name category, kd.name department,
                p.purchase_price, p.price, p.gst_rate, p.hsn, p.veg_type, p.is_available, p.is_favorite
         FROM products p LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN kitchen_departments kd ON kd.id=COALESCE(p.kitchen_dept_id, c.kitchen_dept_id)
         WHERE p.deleted_at IS NULL ORDER BY p.id`
      )
      .all() as any[]
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Products')
    ws.addRow(['Code', 'Barcode', 'Name', 'Category', 'Department', 'Purchase Price', 'Selling Price', 'GST %', 'HSN', 'Veg/NonVeg', 'Available', 'Favorite'])
    for (const r of rows) {
      ws.addRow([r.code, r.barcode || '', r.name, r.category || '', r.department || '', toRupees(r.purchase_price), toRupees(r.price), r.gst_rate, r.hsn || '', r.veg_type, r.is_available ? 'Yes' : 'No', r.is_favorite ? 'Yes' : 'No'])
    }
    await wb.xlsx.writeFile(dest)
    return { path: dest, count: rows.length }
  })

  rpc('menu.importExcel', { perm: 'menu.import' }, async (ctx, a: { path?: string }) => {
    const src = a?.path || (await host.pickOpenFile({ title: 'Import Menu from Excel', filters: [{ name: 'Excel', extensions: ['xlsx'] }] }))
    if (!src) return null
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(src)
    const ws = wb.worksheets[0]
    if (!ws) throw new AppError('Excel file has no worksheet', 'VALIDATION')
    const db = getDb()
    let imported = 0
    tx(() => {
      const catCache = new Map<string, number>()
      const getCat = (name: string) => {
        const key = name.trim().toLowerCase()
        if (!key) return null
        if (catCache.has(key)) return catCache.get(key)!
        const ex = db.prepare('SELECT id FROM categories WHERE lower(name)=? AND parent_id IS NULL LIMIT 1').get(key) as { id: number } | undefined
        if (ex) { catCache.set(key, ex.id); return ex.id }
        const nid = Number(db.prepare('INSERT INTO categories(branch_id,name) VALUES (1,?)').run(name.trim()).lastInsertRowid)
        catCache.set(key, nid)
        return nid
      }
      const upsert = db.prepare(
        `INSERT INTO products(uuid,branch_id,code,barcode,name,category_id,purchase_price,price,gst_rate,hsn,veg_type,is_available,is_favorite,created_at)
         VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(branch_id, code) WHERE deleted_at IS NULL DO UPDATE SET
           barcode=excluded.barcode, name=excluded.name, category_id=excluded.category_id,
           purchase_price=excluded.purchase_price, price=excluded.price, gst_rate=excluded.gst_rate,
           hsn=excluded.hsn, veg_type=excluded.veg_type, is_available=excluded.is_available, updated_at=excluded.created_at`
      )
      ws.eachRow((row, idx) => {
        if (idx === 1) return
        const code = String(row.getCell(1).value ?? '').trim().toUpperCase()
        const name = String(row.getCell(3).value ?? '').trim()
        if (!code || !name) return
        const barcode = String(row.getCell(2).value ?? '').trim() || null
        const catId = getCat(String(row.getCell(4).value ?? ''))
        const pp = toPaise(Number(row.getCell(6).value ?? 0))
        const sp = toPaise(Number(row.getCell(7).value ?? 0))
        const gst = Number(row.getCell(8).value ?? 5) || 0
        const hsn = String(row.getCell(9).value ?? '').trim() || null
        const vtRaw = String(row.getCell(10).value ?? 'veg').toLowerCase()
        const vt = vtRaw.includes('non') ? 'nonveg' : vtRaw.includes('egg') ? 'egg' : 'veg'
        const avail = String(row.getCell(11).value ?? 'Yes').toLowerCase() === 'no' ? 0 : 1
        const fav = String(row.getCell(12).value ?? 'No').toLowerCase() === 'yes' ? 1 : 0
        upsert.run(uuid(), code, barcode, name, catId, pp, sp, gst, hsn, vt, avail, fav, nowIso())
        imported++
      })
    })
    logActivity(ctx.userId, 'menu.import_excel', 'product', String(imported))
    emit('menu.changed')
    return { imported }
  })

  rpc('menu.exportPdf', { perm: 'menu.import' }, async (_ctx, a: { path?: string }) => {
    const dest = a?.path || (await host.pickSaveFile({ title: 'Export Menu to PDF', defaultPath: 'toko-menu.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] }))
    if (!dest) return null
    const rows = getDb()
      .prepare(
        `SELECT p.code, p.name, COALESCE(c.name,'-') category, p.veg_type, p.price, p.gst_rate, p.is_available
         FROM products p LEFT JOIN categories c ON c.id=p.category_id
         WHERE p.deleted_at IS NULL AND p.is_active=1 ORDER BY category, p.name`
      )
      .all() as any[]
    const html = reportHtml(
      'Menu & Product Catalogue',
      `${rows.length} active products`,
      ['Code', 'Product', 'Category', 'Type', 'Price', 'GST %', 'Status'],
      rows.map((r) => [r.code, r.name, r.category, r.veg_type.toUpperCase(), fmtMoney(r.price), `${r.gst_rate}%`, r.is_available ? 'Available' : 'Out of Stock'])
    )
    await host.htmlToPdf(html, dest)
    return { path: dest, count: rows.length }
  })
}
