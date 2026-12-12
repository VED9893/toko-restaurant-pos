import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'fs'
import { basename, join } from 'path'
import { closeDb, getDb, getDbPath, initDatabase, integrityCheck, DatabaseCorruptError } from '../db/database'
import { backupsDir, dbFile } from './paths'
import { emit } from './events'
import { AppError, clearSettingsCache, getSetting, logActivity } from './util'
import { ensureSeed } from './seed'

export interface BackupInfo { name: string; path: string; size: number; createdAt: string; reason: string }

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')

function resolveDir(): string {
  const s = getSetting('backup')
  const dir = s.directory?.trim() || backupsDir()
  mkdirSync(dir, { recursive: true })
  return dir
}

let running = false

/** Online, consistent snapshot using SQLite's backup API (safe while the app is in use). */
export async function createBackup(reason = 'auto'): Promise<BackupInfo> {
  if (running) throw new AppError('A backup is already running', 'BUSY')
  running = true
  try {
    const dir = resolveDir()
    const name = `toko-${stamp()}-${reason}.db`
    const path = join(dir, name)
    await getDb().backup(path)
    const check = new Database(path, { readonly: true })
    try {
      const r = integrityCheck(check, true)
      if (r !== 'ok') throw new AppError(`Backup verification failed: ${r}`, 'BACKUP_FAILED')
    } finally {
      check.close()
    }
    const extra = getSetting('backup').extraDirectory?.trim()
    if (extra) {
      try {
        mkdirSync(extra, { recursive: true })
        copyFileSync(path, join(extra, name))
      } catch (e) {
        console.warn('[backup] could not copy to extra directory:', (e as Error).message)
      }
    }
    prune(dir)
    return info(path)
  } finally {
    running = false
  }
}

function info(path: string): BackupInfo {
  const st = statSync(path)
  const m = basename(path).match(/^toko-.*?-(\w+)\.db$/)
  return { name: basename(path), path, size: st.size, createdAt: st.mtime.toISOString(), reason: m?.[1] ?? 'manual' }
}

export function listBackups(): BackupInfo[] {
  const dir = resolveDir()
  return readdirSync(dir)
    .filter((f) => /^toko-.*\.db$/.test(f))
    .map((f) => info(join(dir, f)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function prune(dir: string): void {
  const keep = Math.max(3, getSetting('backup').keepCount || 30)
  const files = readdirSync(dir).filter((f) => /^toko-.*\.db$/.test(f)).map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  // never prune manual / pre-restore snapshots
  for (const x of files.slice(keep)) if (!/-(manual|prerestore)\.db$/.test(x.f)) rmSync(join(dir, x.f), { force: true })
}

/** Verify a candidate file is a healthy TOKO database. */
export function validateBackupFile(path: string): void {
  if (!existsSync(path)) throw new AppError('Backup file not found', 'NOT_FOUND')
  let db: Database.Database | null = null
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
    const r = integrityCheck(db, false)
    if (r !== 'ok') throw new AppError(`Backup file is damaged: ${r}`, 'BACKUP_INVALID')
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('orders','products','users')").all()
    if (t.length < 3) throw new AppError('This file is not a TOKO database', 'BACKUP_INVALID')
  } catch (e) {
    if (e instanceof AppError) throw e
    throw new AppError('This file is not a valid database: ' + (e as Error).message, 'BACKUP_INVALID')
  } finally {
    db?.close()
  }
}

/** Replace the live database with a backup. A safety snapshot of the current DB is taken first. */
export async function restoreBackup(path: string, userId: number | null = null): Promise<void> {
  validateBackupFile(path)
  try {
    await createBackup('prerestore')
  } catch {
    /* continue – current DB may itself be the problem */
  }
  const target = getDbPath() || dbFile()
  closeDb()
  for (const ext of ['-wal', '-shm']) rmSync(target + ext, { force: true })
  copyFileSync(path, target)
  initDatabase(target)
  clearSettingsCache()
  ensureSeed()
  logActivity(userId, 'backup.restore', 'backup', basename(path))
  emit('db.restored')
}

/** Copy the live database to a user-chosen file (Settings → Export database). */
export async function exportDatabase(dest: string): Promise<void> {
  await getDb().backup(dest)
}

/**
 * Startup recovery: the database failed its integrity check. Quarantine it and restore the newest
 * healthy backup, or start empty if none exists. Returns a human readable description.
 */
export function recoverCorruptDatabase(): { restoredFrom: string | null } {
  const file = dbFile()
  const quarantine = `${file}.corrupt-${stamp()}`
  if (existsSync(file)) renameSync(file, quarantine)
  for (const ext of ['-wal', '-shm']) if (existsSync(file + ext)) renameSync(file + ext, quarantine + ext)
  const dirs = [backupsDir()]
  try {
    const cfg = getSetting('backup').directory
    if (cfg) dirs.unshift(cfg)
  } catch {
    /* settings unreadable */
  }
  const candidates = dirs
    .filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d).filter((f) => /^toko-.*\.db$/.test(f)).map((f) => join(d, f)))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  for (const c of candidates) {
    try {
      validateBackupFile(c)
      copyFileSync(c, file)
      initDatabase(file)
      return { restoredFrom: c }
    } catch (e) {
      if (!(e instanceof AppError || e instanceof DatabaseCorruptError)) throw e
    }
  }
  initDatabase(file)
  return { restoredFrom: null }
}

// ───────────── scheduler ─────────────
let timer: NodeJS.Timeout | null = null

export function startBackupScheduler(): void {
  stopBackupScheduler()
  const tick = async () => {
    try {
      const s = getSetting('backup')
      if (s.autoEnabled) await createBackup('auto')
    } catch (e) {
      console.warn('[backup] scheduled backup failed:', (e as Error).message)
    }
    schedule()
  }
  const schedule = () => {
    const mins = Math.max(5, getSetting('backup').intervalMinutes || 30)
    timer = setTimeout(tick, mins * 60_000)
    timer.unref?.()
  }
  schedule()
}

export function stopBackupScheduler(): void {
  if (timer) clearTimeout(timer)
  timer = null
}
