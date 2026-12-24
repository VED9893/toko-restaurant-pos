import http, { type Server } from 'http'
import QRCode from 'qrcode'
import { getDb } from '../db/database'
import { rpc } from '../core/rpc'
import { emit } from '../core/events'
import { AppError, getSetting, notify, nowIso } from '../core/util'
import { lanAddresses } from './core'
import { addItemToOrderInternal, createOrderInternal, loadOrderDetail } from './orders'
import { sendKotForOrder } from './kot'

let qrServer: Server | null = null
let activePort = 0

export function qrBaseUrl(): string {
  const cfg = getSetting('qr')
  if (cfg.baseUrl?.trim()) return cfg.baseUrl.replace(/\/$/, '')
  const ip = lanAddresses()[0] || '127.0.0.1'
  return `http://${ip}:${activePort || cfg.port || 4545}`
}

function readJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (c) => {
      body += c
      if (body.length > 256_000) reject(new Error('Body too large'))
    })
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}) } catch { reject(new Error('Invalid JSON')) }
    })
    req.on('error', reject)
  })
}

const qrPageHtml = (token: string, restaurantName: string, tableNumber: string, welcome: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${restaurantName} — Table ${tableNumber}</title>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding-bottom:84px}
  header{background:#0f172a;color:#fff;padding:14px 16px;position:sticky;top:0;z-index:10;display:flex;justify-content:space-between;align-items:center}
  .badge{background:#f97316;color:#fff;padding:4px 10px;border-radius:999px;font-weight:700;font-size:13px}
  .tabs{display:flex;gap:8px;overflow-x:auto;padding:10px 12px;background:#fff;border-bottom:1px solid #e2e8f0}
  .tab{border:1px solid #cbd5e1;background:#fff;padding:6px 12px;border-radius:999px;white-space:nowrap;font-size:13px;cursor:pointer}
  .tab.on{background:#f97316;color:#fff;border-color:#f97316}
  .grid{padding:12px;display:grid;gap:10px}
  .card{background:#fff;border-radius:12px;padding:12px;border:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;gap:10px}
  .veg{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
  .btn{background:#f97316;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer}
  .bar{position:fixed;left:0;right:0;bottom:0;background:#0f172a;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center}
  .status{margin:12px;background:#fff7ed;border:1px solid #fed7aa;padding:10px 12px;border-radius:10px;font-size:13px}
</style></head><body>
<header><div><div style="font-weight:800;font-size:17px">${restaurantName}</div><div style="font-size:12px;opacity:.8">${welcome}</div></div><span class="badge">Table ${tableNumber}</span></header>
<div id="statusBox"></div>
<div class="tabs" id="cats"></div>
<div class="grid" id="list"></div>
<div class="bar"><div id="cartInfo">Cart empty</div><button class="btn" id="submitBtn" onclick="submitOrder()">Place Order</button></div>
<script>
const TOKEN=${JSON.stringify(token)};
let MENU=[], CATS=[], SEL_CAT=0, CART={};
async function load(){
  const r=await fetch('/api/menu/'+TOKEN).then(x=>x.json());
  MENU=r.products; CATS=[{id:0,name:'All'},...r.categories];
  renderCats(); renderList(); loadStatus();
}
function renderCats(){
  document.getElementById('cats').innerHTML=CATS.map(c=>'<button class="tab '+(c.id===SEL_CAT?'on':'')+'" onclick="SEL_CAT='+c.id+';renderCats();renderList()">'+c.name+'</button>').join('');
}
function renderList(){
  const items=SEL_CAT?MENU.filter(p=>p.categoryId===SEL_CAT):MENU;
  document.getElementById('list').innerHTML=items.map(p=>{
    const q=CART[p.id]?.qty||0;
    const col=p.vegType==='nonveg'?'#dc2626':p.vegType==='egg'?'#d97706':'#16a34a';
    const img = p.image ? '<img src="'+p.image+'" style="width:52px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0" />' : '';
    return '<div class="card"><div style="display:flex;align-items:center;gap:10px">'+img+'<div><div style="font-weight:700"><span class="veg" style="background:'+col+'"></span>'+p.name+'</div><div style="color:#64748b;font-size:13px">₹'+(p.price/100).toFixed(2)+'</div></div></div>'
      +(q?'<div style="display:flex;align-items:center;gap:8px"><button class="btn" onclick="adj('+p.id+',-1)">-</button><b>'+q+'</b><button class="btn" onclick="adj('+p.id+',1)">+</button></div>'
         :'<button class="btn" onclick="adj('+p.id+',1)">+ Add</button>')+'</div>';
  }).join('');
  updateBar();
}
function adj(id,d){
  const p=MENU.find(x=>x.id===id); if(!p)return;
  const n=(CART[id]?.qty||0)+d;
  if(n<=0) delete CART[id]; else CART[id]={productId:id,qty:n,price:p.price,name:p.name};
  renderList();
}
function updateBar(){
  const list=Object.values(CART);
  const qty=list.reduce((s,x)=>s+x.qty,0), amt=list.reduce((s,x)=>s+x.qty*x.price,0);
  document.getElementById('cartInfo').textContent=qty?qty+' items • ₹'+(amt/100).toFixed(2):'Cart empty';
}
async function submitOrder(){
  const items=Object.values(CART); if(!items.length) return alert('Add items first');
  const note=prompt('Any special instructions? (optional)')||'';
  const res=await fetch('/api/order/'+TOKEN,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items,note})}).then(x=>x.json());
  if(res.error) return alert(res.error);
  CART={}; renderList(); loadStatus(); alert('Order sent! Order #'+res.orderNo);
}
async function loadStatus(){
  const s=await fetch('/api/status/'+TOKEN).then(x=>x.json());
  const box=document.getElementById('statusBox');
  if(!s.orderNo){box.innerHTML='';return;}
  box.innerHTML='<div class="status"><b>Active Order '+s.orderNo+'</b> — Kitchen: '+(s.kots.map(k=>k.kotNo+' ('+k.status+')').join(', ')||'Pending confirmation')+'</div>';
}
load(); setInterval(loadStatus, 10000);
</script></body></html>`

export function startQrServer(): Promise<number> {
  return new Promise((resolve) => {
    const cfg = getSetting('qr')
    if (!cfg.enabled) { resolve(0); return }
    stopQrServer()
    const port = cfg.port || 4545
    const srv = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost')
        const parts = url.pathname.split('/').filter(Boolean)
        const db = getDb()

        // GET /t/<token> -> customer digital menu page
        if (req.method === 'GET' && parts[0] === 't' && parts[1]) {
          const tbl = db.prepare('SELECT id,number,name FROM dining_tables WHERE qr_token=? AND is_active=1').get(parts[1]) as any
          if (!tbl) { res.writeHead(404); res.end('Table not found'); return }
          const prof = getSetting('profile')
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(qrPageHtml(parts[1], prof.name, tbl.number, getSetting('qr').welcomeText))
          return
        }

        // GET /api/menu/<token>
        if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'menu' && parts[2]) {
          const tbl = db.prepare('SELECT id,number FROM dining_tables WHERE qr_token=? AND is_active=1').get(parts[2]) as any
          if (!tbl) { res.writeHead(404); res.end(JSON.stringify({ error: 'Invalid table QR' })); return }
          const categories = db.prepare('SELECT id,name FROM categories WHERE is_active=1 ORDER BY sort,name').all()
          const products = db
            .prepare('SELECT id,name,category_id categoryId,price,veg_type vegType,description,image FROM products WHERE deleted_at IS NULL AND is_active=1 AND is_available=1 ORDER BY sort,name')
            .all()
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ table: tbl, categories, products }))
          return
        }

        // POST /api/order/<token>
        if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'order' && parts[2]) {
          const tbl = db.prepare('SELECT id,number FROM dining_tables WHERE qr_token=? AND is_active=1').get(parts[2]) as any
          if (!tbl) { res.writeHead(404); res.end(JSON.stringify({ error: 'Invalid table QR' })); return }
          const body = await readJson(req)
          if (!Array.isArray(body.items) || !body.items.length) {
            res.writeHead(400); res.end(JSON.stringify({ error: 'Cart is empty' })); return
          }
          const oid = createOrderInternal({ userId: 0, counterId: null }, { orderType: 'dine_in', tableId: tbl.id, source: 'qr', notes: body.note })
          for (const it of body.items) {
            addItemToOrderInternal(null, { orderId: oid, productId: Number(it.productId), qty: Number(it.qty || 1), note: body.note })
          }
          const qrCfg = getSetting('qr')
          if (qrCfg.autoAccept) {
            await sendKotForOrder(null, oid, 'QR Order', true)
          } else {
            db.prepare('UPDATE orders SET qr_pending=1, updated_at=? WHERE id=?').run(nowIso(), oid)
          }
          const detail = loadOrderDetail(oid)
          notify('qr_order', `QR Order — Table ${tbl.number}`, `${body.items.length} item(s) ordered via QR`, 'order', oid)
          emit('orders.changed', { orderId: oid, qr: true, isNew: true, tableLabel: tbl.number, orderNo: detail.order_no, itemCount: body.items.length })
          emit('tables.changed')
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, orderId: oid, orderNo: detail.order_no }))
          return
        }

        // GET /api/status/<token>
        if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'status' && parts[2]) {
          const tbl = db.prepare('SELECT id FROM dining_tables WHERE qr_token=?').get(parts[2]) as { id: number } | undefined
          if (!tbl) { res.writeHead(404); res.end(JSON.stringify({})); return }
          const ord = db
            .prepare("SELECT o.id,o.order_no FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE ot.table_id=? AND o.status IN ('open','held') ORDER BY o.id DESC LIMIT 1")
            .get(tbl.id) as { id: number; order_no: string } | undefined
          if (!ord) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({})); return }
          const kots = db.prepare('SELECT kot_no kotNo, department_name dept, status FROM kots WHERE order_id=?').all(ord.id)
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ orderNo: ord.order_no, kots }))
          return
        }

        res.writeHead(404); res.end('Not found')
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: (e as Error).message }))
      }
    })
    srv.on('error', () => resolve(0))
    srv.listen(port, '0.0.0.0', () => {
      qrServer = srv
      activePort = port
      resolve(port)
    })
  })
}

export function stopQrServer(): void {
  if (qrServer) { try { qrServer.close() } catch { /* ignore */ } qrServer = null; activePort = 0 }
}

export function registerQrServices(): void {
  rpc('qr.info', {}, async () => {
    const cfg = getSetting('qr')
    const tables = getDb()
      .prepare(
        `SELECT t.id, t.number, t.name, f.name floorName, t.qr_token qrToken
         FROM dining_tables t JOIN floors f ON f.id=t.floor_id WHERE t.is_active=1 ORDER BY f.sort, t.sort, t.id`
      )
      .all() as any[]
    const base = qrBaseUrl()
    const withQr = await Promise.all(
      tables.map(async (t) => {
        const url = `${base}/t/${t.qrToken}`
        return { ...t, url, qrDataUrl: await QRCode.toDataURL(url, { width: 220, margin: 1 }) }
      })
    )
    return { running: !!qrServer, port: activePort || cfg.port, baseUrl: base, tables: withQr }
  })

  rpc('qr.acceptOrder', { perm: 'qr.accept' }, async (ctx, a: { orderId: number }) => {
    return sendKotForOrder(ctx.userId, a.orderId, 'QR Order', true)
  })

  rpc('qr.restart', { perm: 'qr.manage' }, async () => {
    const port = await startQrServer()
    if (!port && getSetting('qr').enabled) throw new AppError('Could not start QR server on configured port', 'ERROR')
    return { running: !!qrServer, port }
  })
}
