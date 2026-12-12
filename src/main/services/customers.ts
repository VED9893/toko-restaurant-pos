import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, businessDate, likeArg, logActivity, nowIso, uuid, v } from '../core/util'

export function registerCustomerServices(): void {
  rpc('customers.list', { perm: 'customer.view' }, (_ctx, a: { search?: string; withDueOnly?: boolean; limit?: number }) => {
    const conds = ['is_active=1']
    const params: unknown[] = []
    if (a?.withDueOnly) conds.push('outstanding>0')
    if (a?.search?.trim()) {
      const q = likeArg(a.search.trim())
      conds.push("(name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')")
      params.push(q, q, q)
    }
    return getDb()
      .prepare(`SELECT * FROM customers WHERE ${conds.join(' AND ')} ORDER BY last_visit_at DESC, name COLLATE NOCASE LIMIT ?`)
      .all(...params, Math.min(a?.limit ?? 100, 500))
  })

  rpc('customers.save', { perm: 'customer.edit' }, (ctx, a: {
    id?: number; name: string; phone?: string; email?: string; address?: string; city?: string; pincode?: string
    landmark?: string; gstin?: string; birthday?: string; anniversary?: string; notes?: string
  }) => {
    const db = getDb()
    const name = v.str(a.name, 'Customer name', { max: 100 })
    const phone = v.phone(a.phone, 'Mobile number', true) || null
    if (a.id) {
      db.prepare(
        `UPDATE customers SET name=?, phone=?, email=?, address=?, city=?, pincode=?, landmark=?, gstin=?, birthday=?, anniversary=?, notes=? WHERE id=?`
      ).run(name, phone, a.email || null, a.address || null, a.city || null, a.pincode || null, a.landmark || null, a.gstin || null, a.birthday || null, a.anniversary || null, a.notes || null, a.id)
      emit('customers.changed')
      return a.id
    }
    const r = db
      .prepare(
        `INSERT INTO customers(uuid,branch_id,name,phone,email,address,city,pincode,landmark,gstin,birthday,anniversary,notes,created_at)
         VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(uuid(), name, phone, a.email || null, a.address || null, a.city || null, a.pincode || null, a.landmark || null, a.gstin || null, a.birthday || null, a.anniversary || null, a.notes || null, nowIso())
    logActivity(ctx.userId, 'customer.create', 'customer', Number(r.lastInsertRowid), { name, phone })
    emit('customers.changed')
    return Number(r.lastInsertRowid)
  })

  rpc('customers.history', { perm: 'customer.view' }, (_ctx, a: { customerId: number }) => {
    const db = getDb()
    const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(a.customerId)
    const invoices = db.prepare('SELECT * FROM invoices WHERE customer_id=? ORDER BY id DESC LIMIT 100').all(a.customerId)
    const ledger = db.prepare('SELECT * FROM customer_ledger WHERE customer_id=? ORDER BY id DESC LIMIT 100').all(a.customerId)
    const feedback = db.prepare('SELECT * FROM customer_feedback WHERE customer_id=? ORDER BY id DESC LIMIT 50').all(a.customerId)
    return { customer, invoices, ledger, feedback }
  })

  rpc('customers.adjustWallet', { perm: 'customer.edit' }, (ctx, a: { customerId: number; amount: number; reason?: string }) => {
    const amt = v.money(a.amount, 'Amount', { allowNegative: true })
    if (amt === 0) throw new AppError('Amount cannot be zero', 'VALIDATION')
    const db = getDb()
    tx(() => {
      const c = db.prepare('SELECT wallet_balance FROM customers WHERE id=?').get(a.customerId) as { wallet_balance: number } | undefined
      if (!c) throw new AppError('Customer not found', 'NOT_FOUND')
      const next = c.wallet_balance + amt
      if (next < 0) throw new AppError('Wallet balance cannot go negative', 'VALIDATION')
      db.prepare('UPDATE customers SET wallet_balance=? WHERE id=?').run(next, a.customerId)
      db.prepare("INSERT INTO customer_ledger(customer_id,kind,amount,balance_after,reason,user_id,at,business_date) VALUES (?,'wallet',?,?,?,?,?,?)").run(
        a.customerId, amt, next, a.reason?.trim() || (amt > 0 ? 'Wallet recharge' : 'Wallet deduction'), ctx.userId, nowIso(), businessDate()
      )
    })
    logActivity(ctx.userId, 'customer.wallet', 'customer', a.customerId, { amount: amt })
    emit('customers.changed')
    return true
  })

  rpc('customers.settleDue', { perm: 'payment.take' }, (ctx, a: { customerId: number; amount: number; method?: string; note?: string }) => {
    const amt = v.money(a.amount, 'Amount')
    if (amt <= 0) throw new AppError('Amount must be greater than zero', 'VALIDATION')
    const db = getDb()
    tx(() => {
      const c = db.prepare('SELECT outstanding FROM customers WHERE id=?').get(a.customerId) as { outstanding: number } | undefined
      if (!c) throw new AppError('Customer not found', 'NOT_FOUND')
      const pay = Math.min(amt, c.outstanding)
      const next = c.outstanding - pay
      db.prepare('UPDATE customers SET outstanding=? WHERE id=?').run(next, a.customerId)
      db.prepare("INSERT INTO customer_ledger(customer_id,kind,amount,balance_after,reason,user_id,note,at,business_date) VALUES (?,'due',?,?,?,?,?,?,?)").run(
        a.customerId, -pay, next, `Due payment (${a.method || 'cash'})`, ctx.userId, a.note || null, nowIso(), businessDate()
      )
    })
    logActivity(ctx.userId, 'customer.settle_due', 'customer', a.customerId, { amount: amt })
    emit('customers.changed')
    return true
  })

  rpc('customers.addFeedback', {}, (_ctx, a: {
    customerId?: number; invoiceId?: number; customerName?: string; rating: number; foodRating?: number; serviceRating?: number; comment?: string
  }) => {
    const r = getDb()
      .prepare('INSERT INTO customer_feedback(customer_id,invoice_id,customer_name,rating,food_rating,service_rating,comment,at) VALUES (?,?,?,?,?,?,?,?)')
      .run(a.customerId || null, a.invoiceId || null, a.customerName || null, v.int(a.rating, 'Rating', { min: 1, max: 5 }), a.foodRating || null, a.serviceRating || null, a.comment || null, nowIso())
    return Number(r.lastInsertRowid)
  })
}
