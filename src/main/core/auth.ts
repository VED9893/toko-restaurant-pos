import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { getDb } from '../db/database'
import { AppError, logActivity, nowIso, v } from './util'
import { ALL_PERMISSIONS, type Permission } from '../../shared/permissions'
import type { SessionInfo, SessionUser } from '../../shared/types'

// ───────────── password / PIN hashing ─────────────
export function hashPassword(pw: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(pw, salt, 64)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

export function verifyPassword(pw: string, stored: string | null): boolean {
  if (!stored) return false
  const [alg, saltHex, hashHex] = stored.split('$')
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length)
  return timingSafeEqual(expected, actual)
}

function pinSecret(): string {
  const db = getDb()
  const row = db.prepare("SELECT value FROM app_meta WHERE key='pin_secret'").get() as { value: string } | undefined
  if (row) return row.value
  const s = randomBytes(32).toString('hex')
  db.prepare("INSERT INTO app_meta(key,value) VALUES ('pin_secret',?)").run(s)
  return s
}

/** Deterministic keyed hash of a PIN → used for UNIQUE constraint and lookup. */
export const pinLookup = (pin: string): string => createHmac('sha256', pinSecret()).update(pin).digest('hex')

export function validatePin(pin: unknown): string {
  const s = String(pin ?? '')
  if (!/^\d{4,6}$/.test(s)) throw new AppError('PIN must be 4 to 6 digits', 'VALIDATION')
  return s
}

export function validatePassword(pw: unknown): string {
  const s = String(pw ?? '')
  if (s.length < 6) throw new AppError('Password must be at least 6 characters', 'VALIDATION')
  if (s.length > 100) throw new AppError('Password is too long', 'VALIDATION')
  return s
}

// ───────────── user + permission loading ─────────────
interface UserRow {
  id: number; branch_id: number; name: string; username: string; role_code: string; role_name: string
  is_active: number; must_change_password: number
}

export function loadPermissions(userId: number): Permission[] {
  const db = getDb()
  const base = db
    .prepare('SELECT rp.permission p FROM role_permissions rp JOIN users u ON u.role_id=rp.role_id WHERE u.id=?')
    .all(userId) as { p: string }[]
  const set = new Set(base.map((r) => r.p))
  const ov = db.prepare('SELECT permission, granted FROM user_permissions WHERE user_id=?').all(userId) as { permission: string; granted: number }[]
  for (const o of ov) o.granted ? set.add(o.permission) : set.delete(o.permission)
  return ALL_PERMISSIONS.filter((p) => set.has(p))
}

function userRow(id: number): UserRow | undefined {
  return getDb()
    .prepare(
      `SELECT u.id,u.branch_id,u.name,u.username,r.code role_code,r.name role_name,u.is_active,u.must_change_password
       FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=? AND u.deleted_at IS NULL`
    )
    .get(id) as UserRow | undefined
}

export function toSessionUser(id: number): SessionUser {
  const u = userRow(id)
  if (!u) throw new AppError('User not found', 'NOT_FOUND')
  return {
    id: u.id, name: u.name, username: u.username, role: u.role_code, roleName: u.role_name, branchId: u.branch_id,
    permissions: loadPermissions(u.id), mustChangePassword: !!u.must_change_password
  }
}

// ───────────── sessions ─────────────
export interface AuthUser { id: number; name: string; username: string; role: string; branchId: number; permissions: Set<string> }
export interface SessionData { token: string; user: AuthUser; counterId: number | null }

export function createSession(userId: number, counterId: number | null, client: string): SessionInfo {
  const db = getDb()
  const token = randomBytes(32).toString('hex')
  const now = nowIso()
  db.prepare('INSERT INTO sessions(token,user_id,counter_id,created_at,last_seen_at,client) VALUES (?,?,?,?,?,?)').run(
    token, userId, counterId, now, now, client
  )
  db.prepare('UPDATE users SET last_login_at=?, failed_attempts=0, locked_until=NULL WHERE id=?').run(now, userId)
  const counter = counterId
    ? (db.prepare('SELECT id,name FROM counters WHERE id=?').get(counterId) as { id: number; name: string } | undefined) ?? null
    : null
  return { token, user: toSessionUser(userId), counter }
}

export function resolveSession(token: string | null | undefined): SessionData | null {
  if (!token) return null
  const db = getDb()
  const s = db.prepare('SELECT user_id, counter_id FROM sessions WHERE token=?').get(token) as
    | { user_id: number; counter_id: number | null } | undefined
  if (!s) return null
  const u = userRow(s.user_id)
  if (!u || !u.is_active) {
    db.prepare('DELETE FROM sessions WHERE token=?').run(token)
    return null
  }
  return {
    token,
    counterId: s.counter_id,
    user: {
      id: u.id, name: u.name, username: u.username, role: u.role_code, branchId: u.branch_id,
      permissions: new Set(loadPermissions(u.id))
    }
  }
}

export function destroySession(token: string): void {
  getDb().prepare('DELETE FROM sessions WHERE token=?').run(token)
}

// ───────────── login ─────────────
const MAX_FAILS = 5
const LOCK_MINUTES = 5
const pinFails = new Map<string, { n: number; until: number }>() // brute-force guard for PIN login, per client

function recordLogin(userId: number | null, username: string | null, success: boolean, method: string, counterId: number | null, client: string, note?: string) {
  getDb()
    .prepare('INSERT INTO login_history(user_id,username,success,method,counter_id,client,note,at) VALUES (?,?,?,?,?,?,?,?)')
    .run(userId, username, success ? 1 : 0, method, counterId, client, note ?? null, nowIso())
}

export function loginWithPassword(username: string, password: string, counterId: number | null, client: string): SessionInfo {
  const db = getDb()
  const uname = v.str(username, 'Username', { max: 60 }).toLowerCase()
  const row = db.prepare('SELECT id,password_hash,is_active,failed_attempts,locked_until FROM users WHERE lower(username)=? AND deleted_at IS NULL').get(uname) as
    | { id: number; password_hash: string | null; is_active: number; failed_attempts: number; locked_until: string | null } | undefined
  if (!row) {
    recordLogin(null, uname, false, 'password', counterId, client, 'unknown user')
    throw new AppError('Invalid username or password', 'AUTH_FAILED')
  }
  if (!row.is_active) throw new AppError('This account is disabled', 'AUTH_FAILED')
  if (row.locked_until && row.locked_until > nowIso()) {
    throw new AppError('Account locked after too many failed attempts. Try again in a few minutes.', 'AUTH_LOCKED')
  }
  if (!verifyPassword(String(password ?? ''), row.password_hash)) {
    const fails = row.failed_attempts + 1
    db.prepare('UPDATE users SET failed_attempts=?, locked_until=? WHERE id=?').run(
      fails, fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null, row.id
    )
    recordLogin(row.id, uname, false, 'password', counterId, client, 'bad password')
    throw new AppError('Invalid username or password', 'AUTH_FAILED')
  }
  recordLogin(row.id, uname, true, 'password', counterId, client)
  const s = createSession(row.id, counterId, client)
  logActivity(row.id, 'login', 'user', row.id)
  return s
}

export function loginWithPin(pin: string, counterId: number | null, client: string): SessionInfo {
  const f = pinFails.get(client)
  if (f && f.until > Date.now()) throw new AppError('Too many wrong PIN attempts. Please wait a minute.', 'AUTH_LOCKED')
  const p = String(pin ?? '')
  const row = /^\d{4,6}$/.test(p)
    ? (getDb().prepare('SELECT id,username,is_active FROM users WHERE pin_lookup=? AND deleted_at IS NULL').get(pinLookup(p)) as
        | { id: number; username: string; is_active: number } | undefined)
    : undefined
  if (!row || !row.is_active) {
    const n = (f?.n ?? 0) + 1
    pinFails.set(client, { n, until: n >= MAX_FAILS ? Date.now() + 60_000 : 0 })
    recordLogin(null, null, false, 'pin', counterId, client, 'bad pin')
    throw new AppError('Invalid PIN', 'AUTH_FAILED')
  }
  pinFails.delete(client)
  recordLogin(row.id, row.username, true, 'pin', counterId, client)
  const s = createSession(row.id, counterId, client)
  logActivity(row.id, 'login', 'user', row.id, { method: 'pin' })
  return s
}

/**
 * Manager override: validate credentials of someone who HAS `perm`.
 * Accepts { pin } or { username, password }. Returns the authorising user id.
 */
export interface AuthOverride { pin?: string; username?: string; password?: string }

export function verifyOverride(auth: AuthOverride | undefined, perm: Permission, client = 'override'): number {
  if (!auth) throw new AppError('Authorization required', 'AUTH_REQUIRED', { permission: perm })
  const db = getDb()
  let uid: number | null = null
  if (auth.pin) {
    const f = pinFails.get(client + ':ov')
    if (f && f.until > Date.now()) throw new AppError('Too many wrong attempts. Please wait a minute.', 'AUTH_LOCKED')
    const r = db.prepare('SELECT id,is_active FROM users WHERE pin_lookup=? AND deleted_at IS NULL').get(pinLookup(String(auth.pin))) as
      | { id: number; is_active: number } | undefined
    if (r?.is_active) uid = r.id
    else {
      const n = (f?.n ?? 0) + 1
      pinFails.set(client + ':ov', { n, until: n >= MAX_FAILS ? Date.now() + 60_000 : 0 })
    }
  } else if (auth.username) {
    const r = db.prepare('SELECT id,password_hash,is_active FROM users WHERE lower(username)=? AND deleted_at IS NULL').get(String(auth.username).toLowerCase()) as
      | { id: number; password_hash: string | null; is_active: number } | undefined
    if (r?.is_active && verifyPassword(String(auth.password ?? ''), r.password_hash)) uid = r.id
  }
  if (uid === null) throw new AppError('Invalid authorization credentials', 'AUTH_FAILED', { permission: perm })
  if (!loadPermissions(uid).includes(perm)) throw new AppError('That user is not allowed to approve this action', 'AUTH_DENIED', { permission: perm })
  pinFails.delete(client + ':ov')
  return uid
}
