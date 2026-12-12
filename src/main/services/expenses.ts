import { getDb } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { businessDate, logActivity, nowIso, v } from '../core/util'

export function registerExpenseServices(): void {
  rpc('expenses.categories', {}, () =>
    getDb().prepare('SELECT id,name,is_system isSystem FROM expense_categories WHERE is_active=1 ORDER BY id').all()
  )

  rpc('expenses.saveCategory', { perm: 'expense.edit' }, (_ctx, a: { name: string }) => {
    const r = getDb().prepare('INSERT INTO expense_categories(branch_id,name) VALUES (1,?)').run(v.str(a.name, 'Category name', { max: 60 }))
    return Number(r.lastInsertRowid)
  })

  rpc('expenses.list', { perm: 'expense.view' }, (_ctx, a: { from?: string; to?: string; categoryId?: number }) => {
    const conds = ['e.deleted_at IS NULL']
    const params: unknown[] = []
    if (a?.from) { conds.push('e.date>=?'); params.push(a.from) }
    if (a?.to) { conds.push('e.date<=?'); params.push(a.to) }
    if (a?.categoryId) { conds.push('e.category_id=?'); params.push(a.categoryId) }
    return getDb()
      .prepare(
        `SELECT e.*, c.name categoryName, u.name userName
         FROM expenses e JOIN expense_categories c ON c.id=e.category_id LEFT JOIN users u ON u.id=e.user_id
         WHERE ${conds.join(' AND ')} ORDER BY e.date DESC, e.id DESC LIMIT 300`
      )
      .all(...params)
  })

  rpc('expenses.save', { perm: 'expense.edit' }, (ctx, a: {
    id?: number; categoryId: number; date?: string; amount: number; paymentMethod?: string; paidTo?: string; description?: string; reference?: string
  }) => {
    const db = getDb()
    const amount = v.money(a.amount, 'Amount')
    const date = a.date || businessDate()
    if (a.id) {
      db.prepare('UPDATE expenses SET category_id=?, date=?, amount=?, payment_method=?, paid_to=?, description=?, reference=? WHERE id=?').run(
        a.categoryId, date, amount, a.paymentMethod || 'cash', a.paidTo || null, a.description || null, a.reference || null, a.id
      )
      emit('expenses.changed')
      return a.id
    }
    const r = db
      .prepare("INSERT INTO expenses(branch_id,category_id,date,amount,payment_method,paid_to,description,reference,source,user_id,created_at) VALUES (1,?,?,?,?,?,?,?,'manual',?,?)")
      .run(a.categoryId, date, amount, a.paymentMethod || 'cash', a.paidTo || null, a.description || null, a.reference || null, ctx.userId, nowIso())
    logActivity(ctx.userId, 'expense.create', 'expense', Number(r.lastInsertRowid), { amount })
    emit('expenses.changed')
    return Number(r.lastInsertRowid)
  })

  rpc('expenses.delete', { perm: 'expense.edit' }, (ctx, a: { id: number }) => {
    getDb().prepare('UPDATE expenses SET deleted_at=? WHERE id=?').run(nowIso(), a.id)
    logActivity(ctx.userId, 'expense.delete', 'expense', a.id)
    emit('expenses.changed')
    return true
  })

  // ───────────── Cash In / Cash Out / Petty Cash ─────────────
  rpc('cash.entries', { perm: 'expense.view' }, (_ctx, a: { from?: string; to?: string }) => {
    const conds: string[] = []
    const params: unknown[] = []
    if (a?.from) { conds.push('c.business_date>=?'); params.push(a.from) }
    if (a?.to) { conds.push('c.business_date<=?'); params.push(a.to) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return getDb()
      .prepare(`SELECT c.*, u.name userName FROM cash_entries c LEFT JOIN users u ON u.id=c.user_id ${where} ORDER BY c.id DESC LIMIT 200`)
      .all(...params)
  })

  rpc('cash.addEntry', { perm: 'expense.edit' }, (ctx, a: { type: 'cash_in' | 'cash_out' | 'petty_cash' | 'opening'; amount: number; note?: string }) => {
    const type = v.oneOf(a.type, 'Entry type', ['cash_in', 'cash_out', 'petty_cash', 'opening'] as const)
    const amount = v.money(a.amount, 'Amount')
    const r = getDb()
      .prepare('INSERT INTO cash_entries(branch_id,counter_id,type,amount,note,user_id,at,business_date) VALUES (1,?,?,?,?,?,?,?)')
      .run(ctx.counterId, type, amount, a.note?.trim() || null, ctx.userId, nowIso(), businessDate())
    logActivity(ctx.userId, `cash.${type}`, 'cash_entry', Number(r.lastInsertRowid), { amount })
    emit('expenses.changed')
    return Number(r.lastInsertRowid)
  })
}
