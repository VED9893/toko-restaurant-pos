import http from 'http'
import { readFileSync, existsSync, mkdirSync } from 'fs'
import { join, extname } from 'path'
import { initDatabase } from '../src/main/db/database'
import { setDataDir, dbFile } from '../src/main/core/paths'
import { ensureSeed } from '../src/main/core/seed'
import { registerAllServices } from '../src/main/services/register'
import { dispatch } from '../src/main/core/rpc'
import { toPaise } from '../src/shared/money'

const PORT = Number(process.env.PORT || 4173)
const RENDERER_DIR = join(process.cwd(), 'out/renderer')
const PREVIEW_DIR = '/tmp/toko-live-preview'

mkdirSync(PREVIEW_DIR, { recursive: true })
setDataDir(PREVIEW_DIR)
initDatabase(dbFile())
ensureSeed()
registerAllServices()

async function call(method: string, args: any = {}, token: string | null = null) {
  const r = await dispatch(method, args, token, 'preview')
  if (!r.ok) throw new Error(`${method}: ${r.error}`)
  return r.data as any
}

async function seedPreviewIfEmpty(): Promise<string> {
  const st = await call('setup.status')
  if (!st.setupComplete) {
    await call('setup.complete', {
      profile: { name: 'TOKO Spice Kitchen', address: 'MG Road, Bengaluru', phone: '9876543210', gstin: '29AAAAA0000A1Z5', fssai: '11223344556677' },
      tax: { gstEnabled: true, serviceChargeRate: 5 },
      admin: { name: 'Admin', username: 'admin', password: 'password123', pin: '1234' }
    })
  }
  const login = await call('auth.loginPin', { pin: '1234', counterId: 1 })
  const tok = login.token as string

  const floors = await call('floors.list', {}, tok)
  if (floors.length === 0) {
    const f1 = await call('floors.save', { name: 'Ground Floor', sort: 0 }, tok)
    const f2 = await call('floors.save', { name: 'AC Dining Hall', sort: 1 }, tok)
    const t1 = await call('tables.save', { floorId: f1, number: 'T1', name: 'Window', capacity: 4 }, tok)
    const t2 = await call('tables.save', { floorId: f1, number: 'T2', capacity: 4 }, tok)
    const t3 = await call('tables.save', { floorId: f1, number: 'T3', capacity: 6 }, tok)
    const t4 = await call('tables.save', { floorId: f2, number: 'A1', name: 'VIP Booth', capacity: 8 }, tok)
    await call('tables.save', { floorId: f2, number: 'A2', capacity: 4 }, tok)
    await call('tables.setReserved', { id: t3, reserved: true, reservedFor: 'Sharma Family', reservedPhone: '9876500001' }, tok)

    const depts = await call('menu.departments', {}, tok)
    const byDept = (n: string) => depts.find((d: any) => d.name === n)?.id
    const cNI = await call('menu.saveCategory', { name: 'North Indian', kitchenDeptId: byDept('North Indian') }, tok)
    const cCh = await call('menu.saveCategory', { name: 'Chinese', kitchenDeptId: byDept('Chinese') }, tok)
    const cTn = await call('menu.saveCategory', { name: 'Tandoor', kitchenDeptId: byDept('Tandoor') }, tok)
    const cBv = await call('menu.saveCategory', { name: 'Beverages', kitchenDeptId: byDept('Beverages') }, tok)

    const ag = await call('menu.saveAddonGroup', { name: 'Extra Toppings', addons: [{ name: 'Extra Butter', price: toPaise(25) }, { name: 'Extra Cheese', price: toPaise(45) }] }, tok)

    const p1 = await call('menu.saveProduct', { code: 'NI01', name: 'Paneer Butter Masala', categoryId: cNI, price: toPaise(280), purchasePrice: toPaise(110), gstRate: 5, vegType: 'veg', isFavorite: true, variants: [{ kind: 'portion', name: 'Half', price: toPaise(180) }, { kind: 'portion', name: 'Full', price: toPaise(280), isDefault: true }], addonGroupIds: [ag] }, tok)
    const p2 = await call('menu.saveProduct', { code: 'NI02', name: 'Butter Chicken', categoryId: cNI, price: toPaise(340), purchasePrice: toPaise(140), gstRate: 5, vegType: 'nonveg', isFavorite: true }, tok)
    const p3 = await call('menu.saveProduct', { code: 'TN01', name: 'Garlic Butter Naan', categoryId: cTn, price: toPaise(65), purchasePrice: toPaise(18), gstRate: 5, vegType: 'veg', isFavorite: true }, tok)
    const p4 = await call('menu.saveProduct', { code: 'CH01', name: 'Veg Hakka Noodles', categoryId: cCh, price: toPaise(210), purchasePrice: toPaise(70), gstRate: 5, vegType: 'veg', isFavorite: true }, tok)
    const p5 = await call('menu.saveProduct', { code: 'CH02', name: 'Chilli Paneer Dry', categoryId: cCh, price: toPaise(240), purchasePrice: toPaise(85), gstRate: 5, vegType: 'veg' }, tok)
    const p6 = await call('menu.saveProduct', { code: 'BV01', name: 'Fresh Lime Soda', categoryId: cBv, price: toPaise(80), purchasePrice: toPaise(15), gstRate: 5, vegType: 'veg', isFavorite: true }, tok)
    await call('menu.saveProduct', { code: 'BV02', name: 'Mango Lassi', categoryId: cBv, price: toPaise(110), purchasePrice: toPaise(30), gstRate: 5, vegType: 'veg' }, tok)

    // Sample settled bill for Dashboard KPIs
    const oDone = await call('orders.create', { orderType: 'dine_in', tableId: t2 }, tok)
    await call('orders.addItem', { orderId: oDone.id, productId: p2, qty: 2 }, tok)
    await call('orders.addItem', { orderId: oDone.id, productId: p3, qty: 4 }, tok)
    await call('orders.addItem', { orderId: oDone.id, productId: p6, qty: 2 }, tok)
    const d1 = await call('orders.get', { orderId: oDone.id }, tok)
    await call('billing.settleOrder', { orderId: oDone.id, payments: [{ method: 'upi', amount: d1.calc.grandTotal }], print: false }, tok)

    // Active running order on Table T1 with KOT sent to kitchen!
    const oLive = await call('orders.create', { orderType: 'dine_in', tableId: t1 }, tok)
    await call('orders.addItem', { orderId: oLive.id, productId: p1, qty: 1 }, tok)
    await call('orders.addItem', { orderId: oLive.id, productId: p3, qty: 2 }, tok)
    await call('orders.addItem', { orderId: oLive.id, productId: p4, qty: 1 }, tok)
    await call('kot.send', { orderId: oLive.id, print: false }, tok)
    await call('orders.addItem', { orderId: oLive.id, productId: p5, qty: 1 }, tok) // 1 unsent item ready for KOT

    // Active order on VIP Booth A1
    const oVip = await call('orders.create', { orderType: 'dine_in', tableId: t4 }, tok)
    await call('orders.addItem', { orderId: oVip.id, productId: p2, qty: 2 }, tok)
    await call('kot.send', { orderId: oVip.id, print: false }, tok)
  }
  return tok
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json'
}

function shimScript(autoToken: string): string {
  return `<script>
  if (!localStorage.getItem('toko_token')) localStorage.setItem('toko_token', ${JSON.stringify(autoToken)});
  window.toko = {
    call: async (method, args, token) => {
      const r = await fetch('/api/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args, token: token ?? localStorage.getItem('toko_token') })
      });
      return r.json();
    },
    onEvent: () => () => {},
    window: {
      toggleFullscreen: async () => { if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.(); else await document.exitFullscreen?.(); return !!document.fullscreenElement; },
      minimize: async () => {}, maximize: async () => {}, close: async () => {}
    },
    printPreview: async (html) => { const w = window.open('', '_blank', 'width=420,height=640'); if (w) { w.document.write(html); w.document.close(); } }
  };
  </script>`
}

seedPreviewIfEmpty().then((autoToken) => {
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`)
    if (req.method === 'POST' && url.pathname === '/api/rpc') {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', async () => {
        try {
          const { method, args, token } = JSON.parse(body || '{}')
          const out = await dispatch(method, args, token ?? null, 'preview')
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(out))
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: (e as Error).message }))
        }
      })
      return
    }

    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
    const file = join(RENDERER_DIR, rel)
    if (!existsSync(file)) { res.writeHead(404); res.end('Not found'); return }
    const ext = extname(file)
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
    if (rel === 'index.html') {
      const html = readFileSync(file, 'utf8').replace('<head>', '<head>' + shimScript(autoToken))
      res.end(html)
    } else {
      res.end(readFileSync(file))
    }
  })

  srv.listen(PORT, '127.0.0.1', () => {
    console.log(`TOKO POS live preview running at http://localhost:${PORT}`)
  })
})
