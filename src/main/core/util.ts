import { randomUUID } from 'crypto'
import { getDb } from '../db/database'
import { DEFAULT_SETTINGS, type SettingKey, type SettingsMap } from '../../shared/types'

/** Error with a machine code that is shown to the user as a plain message. */
export class AppError extends Error {
  code: string
  data?: unknown
  constructor(message: string, code = 'ERROR', data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

export const uuid = (): string => randomUUID()
export const nowIso = (): string => new Date().toISOString()

const pad2 = (n: number) => String(n).padStart(2, '0')
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

let dayStartHour = 4
export function setBusinessDayStartHour(h: number): void {
  dayStartHour = Math.min(12, Math.max(0, Math.floor(h)))
}

/** Local 'YYYY-MM-DD' business date. Between midnight and `businessDayStartHour` we are still on yesterday's business day. */
export function businessDate(d: Date = new Date()): string {
  if (dayStartHour > 0 && d.getHours() < dayStartHour) {
    const y = new Date(d)
    y.setDate(y.getDate() - 1)
    return localDate(y)
  }
  return localDate(d)
}

// ───────────── settings ─────────────
const settingsCache = new Map<string, unknown>()

export function getSetting<K extends SettingKey>(key: K, branchId = 1): SettingsMap[K] {
  const ck = `${branchId}:${key}`
  if (settingsCache.has(ck)) return settingsCache.get(ck) as SettingsMap[K]
  const row = getDb().prepare('SELECT value FROM settings WHERE branch_id=? AND key=?').get(branchId, key) as
    | { value: string }
    | undefined
  const def = DEFAULT_SETTINGS[key]
  let val: unknown = def
  if (row) {
    try {
      const parsed = JSON.parse(row.value)
      val = def !== null && typeof def === 'object' && !Array.isArray(def) ? { ...(def as object), ...parsed } : parsed
    } catch {
      val = def
    }
  }
  settingsCache.set(ck, val)
  return val as SettingsMap[K]
}

export function setSetting<K extends SettingKey>(key: K, value: SettingsMap[K], branchId = 1): void {
  getDb()
    .prepare(
      `INSERT INTO settings(branch_id,key,value,updated_at) VALUES (?,?,?,?)
       ON CONFLICT(branch_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`
    )
    .run(branchId, key, JSON.stringify(value), nowIso())
  settingsCache.set(`${branchId}:${key}`, value)
  if (key === 'businessDayStartHour') setBusinessDayStartHour(value as number)
}

export function clearSettingsCache(): void {
  settingsCache.clear()
}

// ───────────── sequences ─────────────
/** Atomically allocate the next number of a named sequence (call inside a transaction). */
export function nextSeq(name: string, period = '', branchId = 1): number {
  const db = getDb()
  db.prepare(
    `INSERT INTO sequences(branch_id,name,period,value) VALUES (?,?,?,1)
     ON CONFLICT(branch_id,name,period) DO UPDATE SET value=value+1`
  ).run(branchId, name, period)
  return (db.prepare('SELECT value FROM sequences WHERE branch_id=? AND name=? AND period=?').get(branchId, name, period) as { value: number })
    .value
}

export const padNo = (n: number, len: number): string => String(n).padStart(len, '0')

/** Current financial-year label (e.g. "2025-26") for a business date. Indian FY starts 1 April by default. */
export function financialYearLabel(date: string = businessDate(), branchId = 1): string {
  const fy = getDb()
    .prepare('SELECT label FROM financial_years WHERE branch_id=? AND ? BETWEEN start_date AND end_date ORDER BY id DESC LIMIT 1')
    .get(branchId, date) as { label: string } | undefined
  if (fy) return fy.label
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7))
  const start = m >= 4 ? y : y - 1
  return `${start}-${String(start + 1).slice(2)}`
}

// ───────────── activity log ─────────────
export function logActivity(
  userId: number | null,
  action: string,
  entity?: string,
  entityId?: string | number | null,
  details?: unknown,
  branchId = 1
): void {
  try {
    const db = getDb()
    const u = userId ? (db.prepare('SELECT name FROM users WHERE id=?').get(userId) as { name: string } | undefined) : undefined
    db.prepare(
      'INSERT INTO activity_logs(branch_id,user_id,user_name,action,entity,entity_id,details,at) VALUES (?,?,?,?,?,?,?,?)'
    ).run(
      branchId, userId, u?.name ?? null, action, entity ?? null, entityId == null ? null : String(entityId),
      details === undefined ? null : typeof details === 'string' ? details : JSON.stringify(details), nowIso()
    )
  } catch {
    /* logging must never break a transaction */
  }
}

export function notify(type: string, title: string, body?: string, refType?: string, refId?: number, branchId = 1): void {
  getDb()
    .prepare('INSERT INTO notifications(branch_id,type,title,body,ref_type,ref_id,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(branchId, type, title, body ?? null, refType ?? null, refId ?? null, nowIso())
}

// ───────────── validation helpers ─────────────
export const v = {
  str(x: unknown, name: string, opt: { min?: number; max?: number; optional?: boolean } = {}): string {
    if (x === undefined || x === null || x === '') {
      if (opt.optional) return ''
      throw new AppError(`${name} is required`, 'VALIDATION')
    }
    const s = String(x).trim()
    if (!s && !opt.optional) throw new AppError(`${name} is required`, 'VALIDATION')
    if (opt.min && s.length < opt.min) throw new AppError(`${name} must be at least ${opt.min} characters`, 'VALIDATION')
    if (s.length > (opt.max ?? 500)) throw new AppError(`${name} is too long`, 'VALIDATION')
    return s
  },
  int(x: unknown, name: string, opt: { min?: number; max?: number } = {}): number {
    const n = Number(x)
    if (!Number.isInteger(n)) throw new AppError(`${name} must be a whole number`, 'VALIDATION')
    if (opt.min !== undefined && n < opt.min) throw new AppError(`${name} must be at least ${opt.min}`, 'VALIDATION')
    if (opt.max !== undefined && n > opt.max) throw new AppError(`${name} must be at most ${opt.max}`, 'VALIDATION')
    return n
  },
  num(x: unknown, name: string, opt: { min?: number; max?: number } = {}): number {
    const n = Number(x)
    if (!Number.isFinite(n)) throw new AppError(`${name} must be a number`, 'VALIDATION')
    if (opt.min !== undefined && n < opt.min) throw new AppError(`${name} must be at least ${opt.min}`, 'VALIDATION')
    if (opt.max !== undefined && n > opt.max) throw new AppError(`${name} must be at most ${opt.max}`, 'VALIDATION')
    return n
  },
  /** Money in paise: integer ≥ 0 unless allowNegative. */
  money(x: unknown, name: string, opt: { allowNegative?: boolean; max?: number } = {}): number {
    const n = Number(x)
    if (!Number.isFinite(n) || !Number.isInteger(Math.round(n))) throw new AppError(`${name} is not a valid amount`, 'VALIDATION')
    const r = Math.round(n)
    if (!opt.allowNegative && r < 0) throw new AppError(`${name} cannot be negative`, 'VALIDATION')
    if (r > (opt.max ?? 100_000_000_00)) throw new AppError(`${name} is too large`, 'VALIDATION')
    return r
  },
  oneOf<T extends string>(x: unknown, name: string, allowed: readonly T[]): T {
    if (!allowed.includes(x as T)) throw new AppError(`${name} must be one of: ${allowed.join(', ')}`, 'VALIDATION')
    return x as T
  },
  bool(x: unknown): number {
    return x === true || x === 1 || x === '1' || x === 'true' ? 1 : 0
  },
  date(x: unknown, name: string): string {
    const s = String(x ?? '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new AppError(`${name} must be a date (YYYY-MM-DD)`, 'VALIDATION')
    return s
  },
  phone(x: unknown, name = 'Mobile number', optional = true): string {
    const s = String(x ?? '').replace(/[\s-]/g, '')
    if (!s) {
      if (optional) return ''
      throw new AppError(`${name} is required`, 'VALIDATION')
    }
    if (!/^\+?\d{7,15}$/.test(s)) throw new AppError(`${name} is not valid`, 'VALIDATION')
    return s
  }
}

/** Escape a user string for LIKE queries (use with ESCAPE '\\'). */
export const likeArg = (s: string): string => `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`
