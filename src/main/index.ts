import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'path'
import { writeFileSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { execFile } from 'child_process'
import { autoUpdater } from 'electron-updater'
import { closeDb, DatabaseCorruptError, initDatabase } from './db/database'
import { dbFile, setDataDir } from './core/paths'
import { ensureSeed } from './core/seed'
import { dispatch } from './core/rpc'
import { subscribe } from './core/events'
import { createBackup, recoverCorruptDatabase, startBackupScheduler, stopBackupScheduler } from './core/backup'
import { setHost } from './core/host'
import { getSetting } from './core/util'
import { registerAllServices } from './services/register'
import { startQrServer, stopQrServer } from './services/qr'

let mainWin: BrowserWindow | null = null
let customerWin: BrowserWindow | null = null

// Single instance lock so two POS windows never fight over backups/ports
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore()
      mainWin.focus()
    }
  })
}

function sendRawWindowsPrinter(printerName: string, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('Windows raw spooler is only available on Windows. Use LAN (IP:9100) or File printer mode.'))
      return
    }
    const tmp = join(tmpdir(), `toko-raw-${Date.now()}.bin`)
    writeFileSync(tmp, data)
    // Use Windows copy /B to shared/local printer or PowerShell Out-Printer fallback
    const ps = `
      $bytes = [System.IO.File]::ReadAllBytes('${tmp.replace(/'/g, "''")}');
      $text = [System.Text.Encoding]::GetEncoding(437).GetString($bytes);
      $text | Out-Printer -Name '${printerName.replace(/'/g, "''")}';
    `
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000 }, (err) => {
      try { unlinkSync(tmp) } catch { /* ignore */ }
      if (err) reject(new Error(`Windows printer error: ${err.message}`))
      else resolve()
    })
  })
}

function wireHost(): void {
  setHost({
    version: () => app.getVersion(),
    isPackaged: () => app.isPackaged,
    pickOpenFile: async (opts) => {
      const r = await dialog.showOpenDialog(mainWin!, { title: opts.title, filters: opts.filters, properties: ['openFile'] })
      return r.canceled ? null : r.filePaths[0] ?? null
    },
    pickSaveFile: async (opts) => {
      const r = await dialog.showSaveDialog(mainWin!, { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters })
      return r.canceled ? null : r.filePath ?? null
    },
    pickDirectory: async (opts) => {
      const r = await dialog.showOpenDialog(mainWin!, { title: opts.title, properties: ['openDirectory'] })
      return r.canceled ? null : r.filePaths[0] ?? null
    },
    openExternal: (url) => shell.openExternal(url),
    openPath: async (p) => { await shell.openPath(p) },
    listSystemPrinters: async () => {
      if (!mainWin) return []
      const list = await mainWin.webContents.getPrintersAsync()
      return list.map((p: any) => ({ name: p.name, displayName: p.displayName, isDefault: !!p.isDefault }))
    },
    printHtml: async (html, opts) => {
      const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
      try {
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
        await new Promise<void>((res, rej) => {
          w.webContents.print(
            { silent: !!opts.printerName, deviceName: opts.printerName, copies: opts.copies || 1, printBackground: true },
            (ok, reason) => (ok ? res() : rej(new Error(reason || 'Print cancelled')))
          )
        })
      } finally {
        w.close()
      }
    },
    htmlToPdf: async (html, dest, opts) => {
      const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
      try {
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
        const buf = await w.webContents.printToPDF({
          landscape: !!opts?.landscape,
          pageSize: opts?.pageSize || 'A4',
          printBackground: true
        })
        writeFileSync(dest, buf)
      } finally {
        w.close()
      }
    },
    printRaw: sendRawWindowsPrinter,
    checkForUpdates: async () => {
      const cfg = getSetting('update')
      if (!app.isPackaged) return { available: false, message: 'Auto-update runs in installed Windows builds.' }
      if (cfg.feedUrl?.trim()) autoUpdater.setFeedURL({ provider: 'generic', url: cfg.feedUrl.trim() })
      try {
        const res = await autoUpdater.checkForUpdates()
        const next = res?.updateInfo?.version
        if (next && next !== app.getVersion()) return { available: true, version: next, message: `Version ${next} is available` }
        return { available: false, message: 'TOKO Restaurant POS is up to date.' }
      } catch (e) {
        return { available: false, message: `Update check failed (offline?): ${(e as Error).message}` }
      }
    },
    installUpdate: () => { if (app.isPackaged) autoUpdater.quitAndInstall() },
    showCustomerDisplay: async (show) => {
      if (!show) { customerWin?.close(); customerWin = null; return }
      if (customerWin && !customerWin.isDestroyed()) { customerWin.focus(); return }
      customerWin = new BrowserWindow({
        width: 800, height: 600, title: 'TOKO Customer Display', autoHideMenuBar: true,
        webPreferences: { sandbox: true }
      })
      const prof = getSetting('profile')
      const msg = getSetting('customerDisplay').message || 'Welcome!'
      await customerWin.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            `<!doctype html><html><body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0f172a;color:#fff;font-family:Segoe UI,sans-serif">
              <div style="font-size:48px;font-weight:800;color:#f97316">${prof.name}</div>
              <div style="font-size:24px;margin-top:16px;opacity:.9">${msg}</div>
            </body></html>`
          )
      )
    },
    relaunch: () => { app.relaunch(); app.exit(0) }
  })
}

function createMainWindow(): void {
  const iconPath = app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(__dirname, '../../build/icon.png')
  mainWin = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'TOKO Restaurant POS',
    icon: iconPath,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWin.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWin.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWin.on('closed', () => {
    mainWin = null
    customerWin?.close()
  })
}

app.whenReady().then(async () => {
  setDataDir(app.getPath('userData'))
  try {
    initDatabase(dbFile())
  } catch (e) {
    if (e instanceof DatabaseCorruptError) {
      const rec = recoverCorruptDatabase()
      dialog.showErrorBox(
        'TOKO Database Recovered',
        rec.restoredFrom
          ? `Database corruption was detected and automatically restored from backup:\n${rec.restoredFrom}`
          : 'Database corruption was detected. A fresh database was initialized and the damaged file was quarantined.'
      )
    } else {
      throw e
    }
  }

  ensureSeed()
  registerAllServices()
  wireHost()
  startBackupScheduler()
  startQrServer().catch(() => undefined)

  // IPC handlers
  ipcMain.handle('toko:rpc', (_ev, req: { method: string; args?: unknown; token?: string | null }) =>
    dispatch(req.method, req.args, req.token ?? null, 'local')
  )
  ipcMain.handle('toko:win:fullscreen', () => {
    if (!mainWin) return false
    const next = !mainWin.isFullScreen()
    mainWin.setFullScreen(next)
    return next
  })
  ipcMain.handle('toko:win:minimize', () => mainWin?.minimize())
  ipcMain.handle('toko:win:maximize', () => {
    if (!mainWin) return
    if (mainWin.isMaximized()) mainWin.unmaximize()
    else mainWin.maximize()
  })
  ipcMain.handle('toko:win:close', () => mainWin?.close())
  ipcMain.handle('toko:printHtml', async (_ev, html: string) => {
    const w = new BrowserWindow({ width: 420, height: 680, title: 'Print Preview — TOKO POS', autoHideMenuBar: true })
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    w.webContents.print({ silent: false, printBackground: true })
  })

  // Broadcast backend events to renderer
  subscribe((evt) => {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('toko:event', evt)
  })

  createMainWindow()
})

app.on('before-quit', async () => {
  stopBackupScheduler()
  stopQrServer()
  try {
    if (getSetting('backup').backupOnExit) await createBackup('exit')
  } catch { /* ignore */ }
  closeDb()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
