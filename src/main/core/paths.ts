import { mkdirSync } from 'fs'
import { join } from 'path'

/** Application data directories. Set once at startup (Electron: app.getPath('userData')). */
let dataDir = ''

export function setDataDir(dir: string): void {
  dataDir = dir
  for (const d of ['', 'backups', 'images', 'exports', 'logs']) mkdirSync(join(dir, d), { recursive: true })
}

export const getDataDir = (): string => {
  if (!dataDir) throw new Error('Data directory not configured')
  return dataDir
}
export const dbFile = (): string => join(getDataDir(), 'toko.db')
export const backupsDir = (): string => join(getDataDir(), 'backups')
export const imagesDir = (): string => join(getDataDir(), 'images')
export const exportsDir = (): string => join(getDataDir(), 'exports')
export const logsDir = (): string => join(getDataDir(), 'logs')
