import Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { migrations } from './schema'

export type DB = Database.Database

let current: DB | null = null
let currentPath = ''

/** Thrown when the database file is damaged and needs recovery. */
export class DatabaseCorruptError extends Error {}

export function configure(db: DB): DB {
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL') // WAL + NORMAL is crash-safe (no corruption, at worst last tx lost on power cut)
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  db.pragma('temp_store = MEMORY')
  db.pragma('cache_size = -32000')
  return db
}

/** Apply pending migrations inside one transaction each. */
export function migrate(db: DB): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)')
  const done = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r: any) => r.version))
  for (const m of migrations) {
    if (done.has(m.version)) continue
    db.transaction(() => {
      db.exec(m.sql)
      db.prepare('INSERT INTO schema_migrations(version,name,applied_at) VALUES (?,?,?)').run(
        m.version, m.name, new Date().toISOString()
      )
    })()
  }
}

/** Quick structural check; returns 'ok' or the first problem. */
export function integrityCheck(db: DB, quick = true): string {
  try {
    const rows = db.pragma(quick ? 'quick_check' : 'integrity_check') as { [k: string]: string }[]
    const first = rows[0] ? Object.values(rows[0])[0] : 'ok'
    return String(first)
  } catch (e) {
    return (e as Error).message
  }
}

export function openDatabase(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  let db: DB
  try {
    db = configure(new Database(file))
  } catch (e) {
    throw new DatabaseCorruptError((e as Error).message)
  }
  const check = integrityCheck(db)
  if (check !== 'ok') {
    db.close()
    throw new DatabaseCorruptError(check)
  }
  migrate(db)
  return db
}

export function setDb(db: DB, path = ''): DB {
  current = db
  currentPath = path
  return db
}

export function initDatabase(file: string): DB {
  return setDb(openDatabase(file), file)
}

export function getDb(): DB {
  if (!current) throw new Error('Database is not open')
  return current
}

export function getDbPath(): string {
  return currentPath
}

export function closeDb(): void {
  if (current) {
    try {
      current.pragma('wal_checkpoint(TRUNCATE)')
    } catch {
      /* ignore */
    }
    current.close()
    current = null
  }
}

export function dbExists(file: string): boolean {
  return existsSync(file)
}

/**
 * Run `fn` inside an IMMEDIATE transaction (write lock taken up-front, so two counters never
 * interleave a read-modify-write). Nested calls join the outer transaction via savepoints.
 */
export function tx<T>(fn: () => T): T {
  const db = getDb()
  if (db.inTransaction) return db.transaction(fn)() as T // savepoint
  return db.transaction(fn).immediate() as T
}
