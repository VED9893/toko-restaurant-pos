import { getDb, tx } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { hashPassword, loadPermissions, pinLookup, validatePassword, validatePin } from '../core/auth'
import { createUser } from '../core/users'
import { AppError, businessDate, logActivity, nowIso, v } from '../core/util'
import { ALL_PERMISSIONS, PERMISSIONS, PERMISSION_GROUPS, type Permission } from '../../shared/permissions'

export function registerStaffServices(): void {
  rpc('staff.roles', {}, () => {
    const db = getDb()
    const roles = db.prepare('SELECT id,code,name,is_system isSystem FROM roles ORDER BY id').all() as any[]
    const perms = db.prepare('SELECT role_id roleId, permission FROM role_permissions').all() as any[]
    return {
      roles: roles.map((r) => ({ ...r, permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.permission) })),
      catalogue: PERMISSIONS,
      groups: PERMISSION_GROUPS
    }
  })

  rpc('staff.setRolePermissions', { perm: 'staff.edit' }, (ctx, a: { roleId: number; permissions: Permission[] }) => {
    const db = getDb()
    const role = db.prepare('SELECT code FROM roles WHERE id=?').get(a.roleId) as { code: string } | undefined
    if (!role) throw new AppError('Role not found', 'NOT_FOUND')
    if (role.code === 'admin') throw new AppError('Admin role always has full permissions', 'FORBIDDEN')
    tx(() => {
      db.prepare('DELETE FROM role_permissions WHERE role_id=?').run(a.roleId)
      const ins = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id,permission) VALUES (?,?)')
      for (const p of a.permissions) if (ALL_PERMISSIONS.includes(p)) ins.run(a.roleId, p)
    })
    logActivity(ctx.userId, 'role.permissions', 'role', a.roleId)
    return true
  })

  rpc('staff.list', { perm: ['staff.view', 'pos.access'] }, () =>
    getDb()
      .prepare(
        `SELECT u.id, u.name, u.username, u.role_id roleId, r.code roleCode, r.name roleName,
                u.phone, u.email, u.address, u.joined_on joinedOn, u.base_salary baseSalary,
                u.is_active isActive, u.last_login_at lastLoginAt, (u.pin_lookup IS NOT NULL) hasPin
         FROM users u JOIN roles r ON r.id=u.role_id
         WHERE u.deleted_at IS NULL ORDER BY r.id, u.name`
      )
      .all()
  )

  rpc('staff.save', { perm: 'staff.edit' }, (ctx, a: {
    id?: number; name: string; username: string; password?: string; pin?: string; roleId?: number; roleCode?: string
    phone?: string; email?: string; address?: string; joinedOn?: string; baseSalary?: number; isActive?: boolean
  }) => {
    const db = getDb()
    if (!a.id) {
      const id = createUser(a, ctx.userId)
      emit('staff.changed')
      return id
    }
    const name = v.str(a.name, 'Name', { max: 80 })
    const pin = a.pin ? validatePin(a.pin) : null
    tx(() => {
      if (pin) {
        const dup = db.prepare('SELECT id FROM users WHERE pin_lookup=? AND id<>?').get(pinLookup(pin), a.id)
        if (dup) throw new AppError('This PIN is already used by another staff member', 'DUPLICATE')
      }
      db.prepare(
        `UPDATE users SET name=?, role_id=COALESCE(?,role_id), phone=?, email=?, address=?, joined_on=?, base_salary=?, is_active=? WHERE id=?`
      ).run(name, a.roleId || null, a.phone || null, a.email || null, a.address || null, a.joinedOn || null, v.money(a.baseSalary ?? 0, 'Salary'), a.isActive === false ? 0 : 1, a.id)
      if (a.password) db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(validatePassword(a.password)), a.id)
      if (pin) db.prepare('UPDATE users SET pin_lookup=? WHERE id=?').run(pinLookup(pin), a.id)
    })
    logActivity(ctx.userId, 'staff.update', 'user', a.id, { name })
    emit('staff.changed')
    return a.id
  })

  rpc('staff.userPermissions', { perm: 'staff.view' }, (_ctx, a: { userId: number }) => ({
    effective: loadPermissions(a.userId),
    overrides: getDb().prepare('SELECT permission, granted FROM user_permissions WHERE user_id=?').all(a.userId)
  }))

  rpc('staff.setUserPermission', { perm: 'staff.edit' }, (ctx, a: { userId: number; permission: Permission; granted: boolean | null }) => {
    const db = getDb()
    if (a.granted === null) db.prepare('DELETE FROM user_permissions WHERE user_id=? AND permission=?').run(a.userId, a.permission)
    else {
      db.prepare(
        'INSERT INTO user_permissions(user_id,permission,granted) VALUES (?,?,?) ON CONFLICT(user_id,permission) DO UPDATE SET granted=excluded.granted'
      ).run(a.userId, a.permission, a.granted ? 1 : 0)
    }
    logActivity(ctx.userId, 'staff.permission_override', 'user', a.userId, a)
    return loadPermissions(a.userId)
  })

  // ───────────── Attendance ─────────────
  rpc('staff.attendance', { perm: 'staff.attendance' }, (_ctx, a: { date?: string; month?: string }) => {
    const db = getDb()
    if (a?.month) {
      return db
        .prepare('SELECT a.*, u.name userName FROM attendance a JOIN users u ON u.id=a.user_id WHERE substr(a.date,1,7)=? ORDER BY a.date DESC, u.name')
        .all(a.month)
    }
    const date = a?.date || businessDate()
    return db
      .prepare(
        `SELECT u.id userId, u.name userName, r.name roleName, a.id, a.date, a.check_in checkIn, a.check_out checkOut,
                COALESCE(a.status, 'absent') status, a.note
         FROM users u JOIN roles r ON r.id=u.role_id
         LEFT JOIN attendance a ON a.user_id=u.id AND a.date=?
         WHERE u.deleted_at IS NULL AND u.is_active=1 ORDER BY u.name`
      )
      .all(date)
  })

  rpc('staff.markAttendance', { perm: 'staff.attendance' }, (ctx, a: {
    userId: number; date?: string; status: 'present' | 'absent' | 'half_day' | 'leave'; checkIn?: string; checkOut?: string; note?: string
  }) => {
    const date = a.date || businessDate()
    const status = v.oneOf(a.status, 'Status', ['present', 'absent', 'half_day', 'leave'] as const)
    getDb()
      .prepare(
        `INSERT INTO attendance(user_id,date,check_in,check_out,status,note) VALUES (?,?,?,?,?,?)
         ON CONFLICT(user_id,date) DO UPDATE SET status=excluded.status, check_in=COALESCE(excluded.check_in,attendance.check_in),
           check_out=COALESCE(excluded.check_out,attendance.check_out), note=excluded.note`
      )
      .run(a.userId, date, a.checkIn || (status === 'present' ? nowIso() : null), a.checkOut || null, status, a.note || null)
    logActivity(ctx.userId, 'staff.attendance', 'user', a.userId, { date, status })
    return true
  })

  // ───────────── Salary ─────────────
  rpc('staff.salaries', { perm: 'staff.salary' }, (_ctx, a: { month?: string }) => {
    const month = a?.month || businessDate().slice(0, 7)
    const db = getDb()
    const users = db.prepare('SELECT id,name,base_salary baseSalary FROM users WHERE deleted_at IS NULL AND is_active=1 ORDER BY name').all() as any[]
    return users.map((u) => {
      const rec = db.prepare('SELECT * FROM salary_records WHERE user_id=? AND month=?').get(u.id, month) as any
      const att = db
        .prepare("SELECT SUM(CASE status WHEN 'present' THEN 1 WHEN 'half_day' THEN 0.5 ELSE 0 END) days FROM attendance WHERE user_id=? AND substr(date,1,7)=?")
        .get(u.id, month) as { days: number | null }
      return {
        userId: u.id, userName: u.name, month, baseSalary: u.baseSalary,
        daysPresent: rec?.days_present ?? (att.days || 0),
        allowances: rec?.allowances ?? 0, bonus: rec?.bonus ?? 0, deductions: rec?.deductions ?? 0,
        netSalary: rec?.net_salary ?? u.baseSalary, status: rec?.status ?? 'pending', paidOn: rec?.paid_on ?? null
      }
    })
  })

  rpc('staff.paySalary', { perm: 'staff.salary' }, (ctx, a: {
    userId: number; month: string; daysPresent: number; allowances?: number; bonus?: number; deductions?: number; netSalary: number; paymentMethod?: string; note?: string
  }) => {
    const db = getDb()
    const net = v.money(a.netSalary, 'Net salary')
    const date = businessDate()
    const now = nowIso()
    tx(() => {
      const u = db.prepare('SELECT name,base_salary FROM users WHERE id=?').get(a.userId) as any
      const cat = db.prepare("SELECT id FROM expense_categories WHERE name='Staff Salary' LIMIT 1").get() as { id: number } | undefined
      let expId: number | null = null
      if (cat && net > 0) {
        expId = Number(
          db
            .prepare("INSERT INTO expenses(branch_id,category_id,date,amount,payment_method,paid_to,description,source,source_id,user_id,created_at) VALUES (1,?,?,?,?,?,?,'salary',?,?,?)")
            .run(cat.id, date, net, a.paymentMethod || 'cash', u.name, `Salary ${a.month} — ${u.name}`, a.userId, ctx.userId, now).lastInsertRowid
        )
      }
      db.prepare(
        `INSERT INTO salary_records(branch_id,user_id,month,base_salary,days_present,allowances,bonus,deductions,net_salary,status,paid_on,payment_method,expense_id,note)
         VALUES (1,?,?,?,?,?,?,?,?,'paid',?,?,?,?)
         ON CONFLICT(user_id,month) DO UPDATE SET days_present=excluded.days_present, allowances=excluded.allowances,
           bonus=excluded.bonus, deductions=excluded.deductions, net_salary=excluded.net_salary, status='paid',
           paid_on=excluded.paid_on, payment_method=excluded.payment_method, expense_id=excluded.expense_id, note=excluded.note`
      ).run(a.userId, a.month, u.base_salary, a.daysPresent, v.money(a.allowances ?? 0, 'Allowances'), v.money(a.bonus ?? 0, 'Bonus'), v.money(a.deductions ?? 0, 'Deductions'), net, date, a.paymentMethod || 'cash', expId, a.note || null)
    })
    logActivity(ctx.userId, 'staff.pay_salary', 'user', a.userId, { month: a.month, net })
    emit('expenses.changed')
    return true
  })

  // ───────────── Activity & Login Logs ─────────────
  rpc('logs.activity', { perm: 'logs.view' }, (_ctx, a: { limit?: number }) =>
    getDb().prepare('SELECT * FROM activity_logs ORDER BY id DESC LIMIT ?').all(Math.min(a?.limit ?? 150, 500))
  )
  rpc('logs.logins', { perm: 'logs.view' }, (_ctx, a: { limit?: number }) =>
    getDb().prepare('SELECT * FROM login_history ORDER BY id DESC LIMIT ?').all(Math.min(a?.limit ?? 150, 500))
  )
}
