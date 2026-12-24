import { getDb } from '../db/database'
import { rpc } from '../core/rpc'
import { host } from '../core/host'
import { AppError, logActivity, v } from '../core/util'
import { EscPosBuilder, dispatchRawToPrinter } from '../printing/escpos'

export function registerPrinterServices(): void {
  rpc('printers.systemList', {}, () => host.listSystemPrinters())

  rpc('printers.list', {}, () =>
    getDb().prepare('SELECT * FROM printers WHERE is_active=1 ORDER BY is_default_bill DESC, id').all()
  )

  rpc('printers.save', { perm: 'printer.manage' }, (ctx, a: {
    id?: number; name: string; connection: 'usb' | 'bluetooth' | 'wifi' | 'lan' | 'windows' | 'serial' | 'file'; address: string
    paperWidth?: number; charsPerLine?: number; purpose?: 'bill' | 'kot' | 'both'
    isDefaultBill?: boolean; autoCut?: boolean; openDrawer?: boolean; copies?: number
  }) => {
    const db = getDb()
    const name = v.str(a.name, 'Printer name', { max: 60 })
    const connection = v.oneOf(a.connection, 'Connection', ['usb', 'bluetooth', 'wifi', 'lan', 'windows', 'serial', 'file'] as const)
    const address = v.str(a.address, 'Printer address/name', { max: 160 })
    const paperWidth = a.paperWidth === 58 ? 58 : 80
    const chars = a.charsPerLine || (paperWidth === 58 ? 32 : 42)
    const purpose = v.oneOf(a.purpose ?? 'bill', 'Purpose', ['bill', 'kot', 'both'] as const)
    if (a.isDefaultBill) db.prepare('UPDATE printers SET is_default_bill=0').run()
    if (a.id) {
      db.prepare(
        `UPDATE printers SET name=?, connection=?, address=?, paper_width=?, chars_per_line=?, purpose=?,
         is_default_bill=?, auto_cut=?, open_drawer=?, copies=? WHERE id=?`
      ).run(name, connection, address, paperWidth, chars, purpose, a.isDefaultBill ? 1 : 0, a.autoCut !== false ? 1 : 0, a.openDrawer ? 1 : 0, Math.max(1, Number(a.copies || 1)), a.id)
      return a.id
    }
    const r = db
      .prepare(
        `INSERT INTO printers(branch_id,name,connection,address,paper_width,chars_per_line,purpose,is_default_bill,auto_cut,open_drawer,copies)
         VALUES (1,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(name, connection, address, paperWidth, chars, purpose, a.isDefaultBill ? 1 : 0, a.autoCut !== false ? 1 : 0, a.openDrawer ? 1 : 0, Math.max(1, Number(a.copies || 1)))
    logActivity(ctx.userId, 'printer.create', 'printer', Number(r.lastInsertRowid), { name, connection })
    return Number(r.lastInsertRowid)
  })

  rpc('printers.delete', { perm: 'printer.manage' }, (ctx, a: { id: number }) => {
    const db = getDb()
    db.prepare('UPDATE kitchen_departments SET printer_id=NULL WHERE printer_id=?').run(a.id)
    db.prepare('UPDATE printers SET is_active=0 WHERE id=?').run(a.id)
    logActivity(ctx.userId, 'printer.delete', 'printer', a.id)
    return true
  })

  rpc('printers.test', { perm: 'printer.manage' }, async (_ctx, a: { id: number }) => {
    const p = getDb().prepare('SELECT * FROM printers WHERE id=?').get(a.id) as any
    if (!p) throw new AppError('Printer not found', 'NOT_FOUND')
    const b = new EscPosBuilder(p.chars_per_line || 42)
    b.align('center').bold(true).size(2, 1).text('TOKO POS').size(1, 1).bold(false)
    b.text('Printer Test Page').hr('-')
    b.align('left').text(`Printer: ${p.name}`).text(`Mode: ${p.connection} (${p.address})`)
    b.text(`Time: ${new Date().toLocaleString('en-IN')}`).hr('=').feed(4)
    if (p.auto_cut) b.cut()
    await dispatchRawToPrinter(p, b.build())
    return { ok: true }
  })

  rpc('printers.openDrawer', { perm: 'pos.access' }, async () => {
    const p = getDb().prepare("SELECT * FROM printers WHERE is_active=1 AND purpose IN ('bill','both') ORDER BY is_default_bill DESC, id LIMIT 1").get() as any
    if (!p) throw new AppError('No bill printer configured', 'NOT_FOUND')
    const buf = new EscPosBuilder(42).cashDrawer().build()
    await dispatchRawToPrinter({ ...p, copies: 1 }, buf)
    return true
  })

  rpc('printers.jobs', {}, () =>
    getDb()
      .prepare('SELECT j.*, p.name printerName FROM print_jobs j LEFT JOIN printers p ON p.id=j.printer_id ORDER BY j.id DESC LIMIT 50')
      .all()
  )

  rpc('hardware.customerDisplay', { perm: 'pos.access' }, (_ctx, a: { show: boolean }) => host.showCustomerDisplay(!!a.show))
}
