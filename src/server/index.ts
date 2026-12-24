import http from 'http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { extname, join, resolve } from 'path'
import { dbFile, setDataDir } from '../main/core/paths'
import { initDatabase } from '../main/db/database'
import { ensureSeed } from '../main/core/seed'
import { dispatch } from '../main/core/rpc'
import { subscribe } from '../main/core/events'
import { setHost } from '../main/core/host'
import { startBackupScheduler, stopBackupScheduler } from '../main/core/backup'
import { registerAllServices } from '../main/services/register'

const PORT = Number(process.env.PORT || 3000)
const HOST = process.env.HOST || '0.0.0.0'
const DATA_DIR = resolve(process.env.DATA_DIR || join(process.cwd(), 'data'))
const RENDERER_DIR = resolve(process.env.RENDERER_DIR || join(process.cwd(), 'out', 'renderer'))
const EXPORTS_DIR = join(DATA_DIR, 'exports')
const VERSION = '1.0.6'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

mkdirSync(DATA_DIR, { recursive: true })
mkdirSync(EXPORTS_DIR, { recursive: true })

setDataDir(DATA_DIR)
setHost({
  version: () => `${VERSION}-web`,
  isPackaged: () => true,
  pickOpenFile: async () => null,
  pickSaveFile: async (opts) => join(EXPORTS_DIR, opts.defaultPath || `toko-export-${Date.now()}.xlsx`),
  pickDirectory: async () => EXPORTS_DIR,
  openExternal: () => { /* handled client-side */ },
  openPath: async () => { /* server-side export saved to EXPORTS_DIR */ },
  listSystemPrinters: async () => [],
  printHtml: async () => { /* browser uses window.print() via printPreview */ },
  htmlToPdf: async (html, dest) => {
    // Save HTML printable file in server exports directory when Chromium is not available
    writeFileSync(dest.endsWith('.pdf') ? dest.replace(/\.pdf$/i, '.html') : dest, html, 'utf-8')
  },
  printRaw: async () => {
    throw new Error('Direct USB printer requires the Windows Desktop app. In Online mode, use Browser Print or LAN IP printer.')
  },
  checkForUpdates: async () => ({ available: false, message: 'Running TOKO Restaurant POS Online Web Edition.' }),
  installUpdate: () => { /* managed by hosting deployment */ },
  openCustomerDisplay: () => { /* open /?display=1 in browser */ }
})

initDatabase(dbFile())
ensureSeed()
registerAllServices()
startBackupScheduler()

const sseClients = new Set<http.ServerResponse>()
subscribe((ev) => {
  const payload = `data: ${JSON.stringify(ev)}\n\n`
  for (const res of sseClients) {
    try { res.write(payload) } catch { sseClients.delete(res) }
  }
})

// Keep SSE connections alive behind reverse proxies (Nginx / Cloudflare / Render)
const pingTimer = setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': ping\n\n') } catch { sseClients.delete(res) }
  }
}, 25000)

function readJsonBody(req: http.IncomingMessage, maxBytes = 25 * 1024 * 1024): Promise<any> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        rejectBody(new Error('Request payload too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8')
        resolveBody(raw ? JSON.parse(raw) : {})
      } catch (e) {
        rejectBody(e)
      }
    })
    req.on('error', rejectBody)
  })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const pathname = decodeURIComponent(url.pathname)

  // Health check endpoint for Render / Railway / Docker / Uptime monitors
  if (pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, app: 'TOKO Restaurant POS', version: VERSION, mode: 'web', uptime: Math.floor(process.uptime()) }))
    return
  }

  // Real-time Server-Sent Events stream
  if (pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
    return
  }

  // Main RPC endpoint
  if (pathname === '/api/rpc' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const result = await dispatch(String(body.method || ''), body.args, body.token ?? null)
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(result))
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: (err as Error).message || 'Invalid request', code: 'BAD_REQUEST' }))
    }
    return
  }

  // Serve static renderer assets with SPA fallback
  const safePath = pathname === '/' ? '/index.html' : pathname
  let filePath = resolve(join(RENDERER_DIR, safePath))
  if (!filePath.startsWith(RENDERER_DIR) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(RENDERER_DIR, 'index.html')
  }

  if (!existsSync(filePath)) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Frontend build not found. Run "npm run build:web" first.')
    return
  }

  const ext = extname(filePath).toLowerCase()
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400'
  })
  res.end(readFileSync(filePath))
})

server.listen(PORT, HOST, () => {
  console.log(`\n✅ TOKO Restaurant POS Online Server v${VERSION} running!`)
  console.log(`   URL      : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`)
  console.log(`   Data Dir : ${DATA_DIR}`)
  console.log(`   Health   : http://localhost:${PORT}/api/health\n`)
})

function shutdown() {
  clearInterval(pingTimer)
  stopBackupScheduler()
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
