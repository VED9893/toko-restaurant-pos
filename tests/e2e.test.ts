import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { initDatabase, closeDb } from '../src/main/db/database'
import { setDataDir, dbFile } from '../src/main/core/paths'
import { ensureSeed } from '../src/main/core/seed'
import { registerAllServices } from '../src/main/services/register'
import { dispatch } from '../src/main/core/rpc'
import { calculateBill } from '../src/shared/calc'
import { toPaise } from '../src/shared/money'

let dir = ''
let adminToken = ''
let waiterToken = ''

async function call<T = any>(method: string, args: any = {}, token: string | null = adminToken): Promise<T> {
  const res = await dispatch(method, args, token, 'test')
  if (!res.ok) throw new Error(`${method} failed [${res.code}]: ${res.error}`)
  return res.data as T
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'toko-e2e-'))
  setDataDir(dir)
  initDatabase(dbFile())
  ensureSeed()
  registerAllServices()
})

afterAll(() => {
  closeDb()
  rmSync(dir, { recursive: true, force: true })
})

describe('TOKO Restaurant POS — Full E2E Suite', () => {
  it('1. Calculates GST, IGST, Tax-Inclusive, Discounts & Round-off accurately', () => {
    const intra = calculateBill(
      [{ key: 1, qty: 2, unitPrice: toPaise(250), taxRate: 5 }],
      { isGst: true, taxInclusive: false, taxType: 'intra', billDiscountType: 'percent', billDiscountValue: 10, roundMode: 'nearest', roundStep: 100 }
    )
    expect(intra.gross).toBe(50000)
    expect(intra.billDiscount).toBe(5000)
    expect(intra.taxableAmount).toBe(45000)
    expect(intra.cgst).toBe(1125)
    expect(intra.sgst).toBe(1125)
    expect(intra.igst).toBe(0)
    expect(intra.grandTotal).toBe(47300) // 472.50 rounded half-up to 473.00

    const inter = calculateBill(
      [{ key: 1, qty: 1, unitPrice: toPaise(1000), taxRate: 18 }],
      { isGst: true, taxInclusive: false, taxType: 'inter', roundMode: 'none' }
    )
    expect(inter.igst).toBe(18000)
    expect(inter.cgst).toBe(0)
    expect(inter.grandTotal).toBe(118000)

    const nonGst = calculateBill(
      [{ key: 1, qty: 1, unitPrice: toPaise(200), taxRate: 18 }],
      { isGst: false, taxInclusive: false, taxType: 'intra', roundMode: 'none' }
    )
    expect(nonGst.tax).toBe(0)
    expect(nonGst.grandTotal).toBe(20000)
  })

  it('2. Completes first-run setup, logins, and enforces role permissions + manager PIN override', async () => {
    await call('setup.complete', {
      profile: { name: 'TOKO Test Bistro', gstin: '27AAAAA0000A1Z5', phone: '9876543210' },
      admin: { name: 'Owner', username: 'admin', password: 'password123', pin: '1234' }
    }, null)

    const s1 = await call('auth.login', { username: 'admin', password: 'password123', counterId: 1 }, null)
    adminToken = s1.token
    expect(s1.user.role).toBe('admin')

    // Create a Waiter with unique PIN
    const roles = await call('staff.roles')
    const waiterRole = roles.roles.find((r: any) => r.code === 'waiter')
    await call('staff.save', { name: 'Ravi Waiter', username: 'ravi', pin: '2222', roleId: waiterRole.id })
    const s2 = await call('auth.loginPin', { pin: '2222', counterId: 1 }, null)
    waiterToken = s2.token
    expect(s2.user.role).toBe('waiter')

    // Waiter cannot edit settings
    const denied = await dispatch('settings.set', { key: 'profile', value: { name: 'Hacked' } }, waiterToken)
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.code).toBe('FORBIDDEN')
  })

  it('3. Manages Floors, Tables, Menu, Inventory, Purchase & Recipe auto-deduction', async () => {
    const floorId = await call<number>('floors.save', { name: 'Ground Floor' })
    const t1 = await call<number>('tables.save', { floorId, number: 'T1', capacity: 4 })
    const t2 = await call<number>('tables.save', { floorId, number: 'T2', capacity: 6 })
    const t3 = await call<number>('tables.save', { floorId, number: 'T3', capacity: 4 })
    expect(t1).toBeGreaterThan(0)
    expect(t2).toBeGreaterThan(0)
    expect(t3).toBeGreaterThan(0)

    const depts = await call<any[]>('menu.departments')
    const chinese = depts.find((d) => d.name === 'Chinese')
    const bev = depts.find((d) => d.name === 'Beverages')

    const catCh = await call<number>('menu.saveCategory', { name: 'Noodles', kitchenDeptId: chinese.id })
    const catBv = await call<number>('menu.saveCategory', { name: 'Drinks', kitchenDeptId: bev.id })

    const pNoodles = await call<number>('menu.saveProduct', {
      code: 'NDL1', barcode: '8901001', name: 'Veg Hakka Noodles', categoryId: catCh,
      price: toPaise(220), purchasePrice: toPaise(80), gstRate: 5, vegType: 'veg', isFavorite: true
    })
    const pCoke = await call<number>('menu.saveProduct', {
      code: 'DRK1', barcode: '8901002', name: 'Fresh Lime Soda', categoryId: catBv,
      price: toPaise(80), purchasePrice: toPaise(20), gstRate: 5, vegType: 'veg'
    })

    const hit = await call<any>('menu.findByBarcode', { barcode: '8901001' })
    expect(hit.product.id).toBe(pNoodles)

    // Raw material + Supplier + Purchase Entry + Recipe
    const matNoodle = await call<number>('inventory.saveMaterial', { name: 'Raw Noodles', unit: 'kg', minStock: 2, openingStock: 5, costPrice: toPaise(100) })
    const supId = await call<number>('purchases.saveSupplier', { name: 'Fresh Foods Wholesale' })
    await call('purchases.create', { supplierId: supId, paid: toPaise(500), items: [{ materialId: matNoodle, qty: 10, unitCost: toPaise(100), taxRate: 0 }] })
    const matsAfterPo = await call<any[]>('inventory.materials')
    expect(matsAfterPo.find((m) => m.id === matNoodle).currentStock).toBe(15)

    // Recipe: 0.25 kg raw noodles per plate
    await call('inventory.saveRecipe', { productId: pNoodles, items: [{ materialId: matNoodle, qty: 0.25 }] })

    // Configure a real file thermal printer to verify ESC/POS generation
    const printOut = join(dir, 'receipt.escpos')
    const prId = await call<number>('printers.save', { name: 'Test Thermal', connection: 'file', address: printOut, purpose: 'both', isDefaultBill: true })
    await call('printers.test', { id: prId })
    expect(existsSync(printOut)).toBe(true)

    // Waiter opens Table T1, adds 2 dishes from 2 different departments -> generates 2 separate KOTs!
    const ord = await call<any>('orders.create', { orderType: 'dine_in', tableId: t1 }, waiterToken)
    await call('orders.addItem', { orderId: ord.id, productId: pNoodles, qty: 2 }, waiterToken)
    await call('orders.addItem', { orderId: ord.id, productId: pCoke, qty: 1 }, waiterToken)

    const kotRes1 = await call<any>('kot.send', { orderId: ord.id, print: true }, waiterToken)
    expect(kotRes1.kots.length).toBe(2) // Separate KOT for Chinese & Beverages!

    // Adding a new item generates a NEW KOT without re-sending old items
    await call('orders.addItem', { orderId: ord.id, productId: pCoke, qty: 1 }, waiterToken)
    const kotRes2 = await call<any>('kot.send', { orderId: ord.id, print: false }, waiterToken)
    expect(kotRes2.kots.length).toBe(1)

    // Waiter deleting a sent KOT item requires Manager PIN override!
    const sentItem = kotRes2.order.items.find((i: any) => i.status === 'sent')
    const needAuth = await dispatch('orders.removeItem', { orderId: ord.id, itemId: sentItem.id }, waiterToken)
    expect(needAuth.ok).toBe(false)
    if (!needAuth.ok) expect(needAuth.code).toBe('AUTH_REQUIRED')

    // KDS status transitions
    await call('kds.updateStatus', { kotId: kotRes1.kots[0].id, status: 'preparing' })
    await call('kds.updateStatus', { kotId: kotRes1.kots[0].id, status: 'ready' })
    await call('kds.updateStatus', { kotId: kotRes1.kots[0].id, status: 'served' })

    // Change table T1 -> T2
    await call('orders.changeTable', { orderId: ord.id, targetTableId: t2 })
    const tablesNow = await call<any[]>('tables.list')
    expect(tablesNow.find((t) => t.id === t1).status).toBe('available')
    expect(tablesNow.find((t) => t.id === t2).status).toBe('occupied')

    // Merge T2 with empty T3
    await call('orders.mergeTables', { sourceOrderId: ord.id, targetTableId: t3 })

    // Settle order with split payment (Cash + UPI) -> auto frees T2 & T3 and deducts 0.5 kg Raw Noodles!
    const refreshed = await call<any>('orders.get', { orderId: ord.id })
    const half = Math.floor(refreshed.calc.grandTotal / 2)
    const settle = await call<any>('billing.settleOrder', {
      orderId: ord.id,
      payments: [
        { method: 'cash', amount: half },
        { method: 'upi', amount: refreshed.calc.grandTotal - half }
      ]
    })
    expect(settle.invoice.status).toBe('paid')
    expect(readFileSync(printOut).length).toBeGreaterThan(50)

    const tablesAfter = await call<any[]>('tables.list')
    expect(tablesAfter.find((t) => t.id === t2).status).toBe('available')
    expect(tablesAfter.find((t) => t.id === t3).status).toBe('available')

    const matsAfterSale = await call<any[]>('inventory.materials')
    expect(matsAfterSale.find((m) => m.id === matNoodle).currentStock).toBe(14.5) // 15 - (2 * 0.25)

    // Split bill test on T1
    const ord2 = await call<any>('orders.create', { orderType: 'dine_in', tableId: t1 })
    await call('orders.addItem', { orderId: ord2.id, productId: pNoodles, qty: 2 })
    const splits = await call<any[]>('billing.splitBill', { orderId: ord2.id, mode: 'equal', parts: 2 })
    expect(splits.length).toBe(2)
    expect(splits[0].grand_total + splits[1].grand_total).toBe((await call<any>('orders.get', { orderId: ord2.id })).invoices.reduce((s: number, i: any) => s + i.grand_total, 0))
    // Pay both splits -> table T1 automatically becomes available
    await call('billing.payInvoice', { invoiceId: splits[0].id, payments: [{ method: 'cash', amount: splits[0].grand_total }] })
    expect((await call<any[]>('tables.list')).find((t) => t.id === t1).status).toBe('occupied') // still 1 unpaid split
    await call('billing.payInvoice', { invoiceId: splits[1].id, payments: [{ method: 'upi', amount: splits[1].grand_total }] })
    expect((await call<any[]>('tables.list')).find((t) => t.id === t1).status).toBe('available')
  })

  it('4. Verifies Dashboard KPIs, Reports, Expenses, and Backup/Restore', async () => {
    const expCats = await call<any[]>('expenses.categories')
    await call('expenses.save', { categoryId: expCats[0].id, amount: toPaise(350), description: 'Vegetables' })

    const dash = await call<any>('dashboard.summary')
    expect(dash.todaySales).toBeGreaterThan(0)
    expect(dash.expenses).toBe(toPaise(350))

    const gstRep = await call<any[]>('reports.run', { type: 'gst_report' })
    expect(gstRep.length).toBeGreaterThan(0)

    const pnl = await call<any[]>('reports.run', { type: 'profit_loss' })
    expect(pnl.length).toBe(7)

    // Backup -> add a dummy floor -> Restore -> verify dummy floor is gone!
    const bkp = await call<any>('backup.create')
    expect(existsSync(bkp.path)).toBe(true)
    await call('floors.save', { name: 'Temporary Roof' })
    expect((await call<any[]>('floors.list')).some((f) => f.name === 'Temporary Roof')).toBe(true)

    await call('backup.restore', { path: bkp.path })
    expect((await call<any[]>('floors.list')).some((f) => f.name === 'Temporary Roof')).toBe(false)
  })
})
