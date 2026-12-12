import { networkInterfaces } from 'os'
import { statSync } from 'fs'
import { getDb, getDbPath, tx } from '../db/database'
import { rpc } from '../core/rpc'
import {
  createSession, destroySession, hashPassword, loadPermissions, loginWithPassword, loginWithPin, pinLookup,
  toSessionUser, validatePassword, validatePin, verifyOverride, verifyPassword
} from '../core/auth'
import { AppError, getSetting, logActivity, setSetting, v, businessDate } from '../core/util'
import { createUser } from '../core/users'
import { DEFAULT_SETTINGS, type SettingKey, type SettingsMap } from '../../shared/types'
import type { Permission } from '../../shared/permissions'
import { createBackup, exportDatabase, listBackups, restoreBackup } from '../core/backup'
import { host } from '../core/host'
import { emit } from '../core/events'

export function lanAddresses(): string[] {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) out.push(i.address)
  }
  return out
}

export function registerCoreServices(): void {
  // ───────────── first-run setup ─────────────
  rpc('setup.status', { public: true }, () => {
    const complete = getSetting('setupComplete')
    const users = (getDb().prepare('SELECT COUNT(*) n FROM users WHERE deleted_at IS NULL').get() as { n: number }).n
    return { setupComplete: complete && users > 0, profile: getSetting('profile'), version: host.version() }
  })

  rpc('setup.complete', { public: true }, (_ctx, a: {
    profile: Partial<SettingsMap['profile']>
    admin: { name: string; username: string; password: string; pin?: string }
    tax?: Partial<SettingsMap['tax']>
  }) => {
    const users = (getDb().prepare('SELECT COUNT(*) n FROM users WHERE deleted_at IS NULL').get() as { n: number }).n
    if (getSetting('setupComplete') && users > 0) throw new AppError('Setup has already been completed', 'FORBIDDEN')
    const name = v.str(a?.profile?.name, 'Restaurant name', { max: 100 })
    tx(() => {
      createUser({ name: v.str(a.admin?.name, 'Admin name'), username: a.admin?.username, password: a.admin?.password, pin: a.admin?.pin, roleCode: 'admin' })
      setSetting('profile', { ...getSetting('profile'), ...a.profile, name })
      if (a.tax) setSetting('tax', { ...getSetting('tax'), ...a.tax })
      setSetting('setupComplete', true)
      getDb().prepare('UPDATE branches SET name=?, gstin=?, address=?, phone=? WHERE id=1').run(
        name, a.profile.gstin ?? null, a.profile.address ?? null, a.profile.phone ?? null
      )
    })
    return true
  })

  // ───────────── auth ─────────────
  rpc('auth.counters', { public: true }, () =>
    getDb().prepare('SELECT id,name FROM counters WHERE is_active=1 ORDER BY id').all()
  )
  rpc('auth.login', { public: true }, (ctx, a: { username: string; password: string; counterId?: number }) =>
    loginWithPassword(a.username, a.password, a.counterId ?? null, ctx.client)
  )
  rpc('auth.loginPin', { public: true }, (ctx, a: { pin: string; counterId?: number }) =>
    loginWithPin(a.pin, a.counterId ?? null, ctx.client)
  )
  rpc('auth.logout', {}, (ctx) => {
    logActivity(ctx.userId, 'logout', 'user', ctx.userId)
    if (ctx.token) destroySession(ctx.token)
    return true
  })
  rpc('auth.me', {}, (ctx) => {
    const db = getDb()
    const c = ctx.counterId ? db.prepare('SELECT id,name FROM counters WHERE id=?').get(ctx.counterId) : null
    return { token: ctx.token, user: toSessionUser(ctx.userId), counter: c ?? null }
  })
  rpc('auth.changePassword', {}, (ctx, a: { current: string; next: string }) => {
    const db = getDb()
    const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(ctx.userId) as { password_hash: string | null }
    if (row.password_hash && !verifyPassword(a.current ?? '', row.password_hash)) throw new AppError('Current password is incorrect', 'AUTH_FAILED')
    db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(hashPassword(validatePassword(a.next)), ctx.userId)
    logActivity(ctx.userId, 'password.change', 'user', ctx.userId)
    return true
  })
  rpc('auth.changePin', {}, (ctx, a: { password: string; pin: string }) => {
    const db = getDb()
    const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(ctx.userId) as { password_hash: string | null }
    if (row.password_hash && !verifyPassword(a.password ?? '', row.password_hash)) throw new AppError('Password is incorrect', 'AUTH_FAILED')
    const pin = validatePin(a.pin)
    const dup = db.prepare('SELECT id FROM users WHERE pin_lookup=? AND id<>?').get(pinLookup(pin), ctx.userId)
    if (dup) throw new AppError('This PIN is already used by another user', 'DUPLICATE')
    db.prepare('UPDATE users SET pin_lookup=? WHERE id=?').run(pinLookup(pin), ctx.userId)
    logActivity(ctx.userId, 'pin.change', 'user', ctx.userId)
    return true
  })
  /** Validate manager credentials without performing an action (used by the authorization dialog). */
  rpc('auth.verifyOverride', {}, (ctx, a: { permission: Permission; pin?: string; username?: string; password?: string }) => {
    const uid = ctx.can(a.permission) ? ctx.userId : verifyOverride(a, a.permission, ctx.client)
    const u = getDb().prepare('SELECT name FROM users WHERE id=?').get(uid) as { name: string }
    return { userId: uid, name: u.name }
  })
  void createSession
  void loadPermissions

  // ───────────── settings ─────────────
  rpc('settings.getAll', {}, () => {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(DEFAULT_SETTINGS) as SettingKey[]) out[k] = getSetting(k)
    return out
  })
  rpc('settings.get', {}, (_ctx, a: { key: SettingKey }) => {
    if (!(a.key in DEFAULT_SETTINGS)) throw new AppError('Unknown setting', 'VALIDATION')
    return getSetting(a.key)
  })
  rpc('settings.set', { perm: 'settings.edit' }, (ctx, a: { key: SettingKey; value: unknown }) => {
    if (!(a.key in DEFAULT_SETTINGS)) throw new AppError('Unknown setting', 'VALIDATION')
    if (a.key === 'setupComplete') throw new AppError('This setting cannot be changed', 'FORBIDDEN')
    const def = DEFAULT_SETTINGS[a.key]
    const next = def !== null && typeof def === 'object' && !Array.isArray(def) ? { ...(def as object), ...(getSetting(a.key) as object), ...(a.value as object) } : a.value
    validateSetting(a.key, next)
    setSetting(a.key, next as never)
    logActivity(ctx.userId, 'settings.update', 'settings', a.key)
    emit('settings.changed', { key: a.key })
    return next
  })

  // ───────────── counters ─────────────
  rpc('counters.list', {}, () => getDb().prepare('SELECT id,code,name,is_active isActive FROM counters ORDER BY id').all())
  rpc('counters.save', { perm: 'settings.edit' }, (ctx, a: { id?: number; name: string; isActive?: boolean }) => {
    const db = getDb()
    const name = v.str(a.name, 'Counter name', { max: 40 })
    if (a.id) {
      db.prepare('UPDATE counters SET name=?, is_active=? WHERE id=?').run(name, a.isActive === false ? 0 : 1, a.id)
      return a.id
    }
    const n = (db.prepare('SELECT COALESCE(MAX(id),0)+1 n FROM counters').get() as { n: number }).n
    const r = db.prepare('INSERT INTO counters(branch_id,code,name) VALUES (1,?,?)').run(`C${n}`, name)
    logActivity(ctx.userId, 'counter.create', 'counter', Number(r.lastInsertRowid), { name })
    return Number(r.lastInsertRowid)
  })

  // ───────────── notifications ─────────────
  rpc('notifications.list', {}, (_ctx, a: { unreadOnly?: boolean; limit?: number }) =>
    getDb()
      .prepare(`SELECT id,type,title,body,ref_type refType,ref_id refId,is_read isRead,created_at createdAt FROM notifications
                ${a?.unreadOnly ? 'WHERE is_read=0' : ''} ORDER BY id DESC LIMIT ?`)
      .all(Math.min(a?.limit ?? 50, 500))
  )
  rpc('notifications.markRead', {}, (_ctx, a: { id?: number }) => {
    const db = getDb()
    if (a?.id) db.prepare('UPDATE notifications SET is_read=1 WHERE id=?').run(a.id)
    else db.prepare('UPDATE notifications SET is_read=1').run()
    return true
  })

  // ───────────── system / backup ─────────────
  rpc('app.info', {}, () => ({
    version: host.version(), dbPath: getDbPath(), dbSize: getDbPath() ? safeSize(getDbPath()) : 0,
    lan: lanAddresses(), businessDate: businessDate(), packaged: host.isPackaged()
  }))
  rpc('backup.list', { perm: 'backup.manage' }, () => listBackups())
  rpc('backup.create', { perm: 'backup.manage' }, async (ctx) => {
    const b = await createBackup('manual')
    logActivity(ctx.userId, 'backup.create', 'backup', b.name)
    return b
  })
  rpc('backup.restore', { perm: 'backup.manage' }, async (ctx, a: { path: string }) => {
    await restoreBackup(a.path, ctx.userId)
    return true
  })
  rpc('backup.restoreFromFile', { perm: 'backup.manage' }, async (ctx) => {
    const p = await host.pickOpenFile({ title: 'Select a TOKO backup file', filters: [{ name: 'TOKO database', extensions: ['db', 'sqlite'] }] })
    if (!p) return false
    await restoreBackup(p, ctx.userId)
    return true
  })
  rpc('backup.export', { perm: 'backup.manage' }, async (ctx) => {
    const p = await host.pickSaveFile({ title: 'Export database', defaultPath: `toko-export-${businessDate()}.db`, filters: [{ name: 'SQLite database', extensions: ['db'] }] })
    if (!p) return null
    await exportDatabase(p)
    logActivity(ctx.userId, 'database.export', 'backup', p)
    return p
  })
  rpc('system.checkUpdates', {}, () => host.checkForUpdates())
  rpc('system.installUpdate', { perm: 'settings.edit' }, () => host.installUpdate())
  rpc('system.openPath', {}, (_ctx, a: { path: string }) => host.openPath(a.path))
  rpc('system.openExternal', {}, (_ctx, a: { url: string }) => {
    if (!/^(https?:|mailto:|tel:)/i.test(a.url)) throw new AppError('Unsupported link', 'VALIDATION')
    return host.openExternal(a.url)
  })
}

function safeSize(p: string): number {
  try { return statSync(p).size } catch { return 0 }
}

function validateSetting(key: SettingKey, val: any): void {
  switch (key) {
    case 'tax': {
      const t = val as SettingsMap['tax']
      v.num(t.serviceChargeRate, 'Service charge', { min: 0, max: 100 })
      v.num(t.serviceChargeTaxRate, 'Service charge GST', { min: 0, max: 100 })
      v.num(t.packingTaxRate, 'Packing GST', { min: 0, max: 100 })
      v.money(t.packingCharge, 'Packing charge')
      v.num(t.roundStep, 'Round-off step', { min: 1, max: 10000 })
      break
    }
    case 'profile': {
      const p = val as SettingsMap['profile']
      v.str(p.name, 'Restaurant name', { max: 100 })
      if (p.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(p.gstin.trim()))
        throw new AppError('GSTIN format is invalid (expected 15 characters, e.g. 22AAAAA0000A1Z5)', 'VALIDATION')
      break
    }
    case 'discount': {
      const d = val as SettingsMap['discount']
      v.num(d.maxDiscountPercent, 'Maximum discount', { min: 0, max: 100 })
      v.num(d.maxDiscountPercentWithoutAuth, 'Discount without approval', { min: 0, max: 100 })
      break
    }
    case 'backup': {
      const b = val as SettingsMap['backup']
      v.int(b.intervalMinutes, 'Backup interval', { min: 5, max: 1440 })
      v.int(b.keepCount, 'Backups to keep', { min: 3, max: 1000 })
      break
    }
    case 'qr':
      v.int((val as SettingsMap['qr']).port, 'QR server port', { min: 1024, max: 65535 })
      break
    case 'businessDayStartHour':
      v.int(val, 'Business day start hour', { min: 0, max: 12 })
      break
    default:
  }
}
