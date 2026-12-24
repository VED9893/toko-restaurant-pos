import { createConnection } from 'net'
import { writeFileSync } from 'fs'
import { fmtNum } from '../../shared/money'
import { host } from '../core/host'

const ESC = 0x1b
const GS = 0x1d

export class EscPosBuilder {
  private chunks: Buffer[] = []
  private width: number

  constructor(charsPerLine = 42) {
    this.width = Math.max(28, charsPerLine)
    this.raw(ESC, 0x40) // initialize
  }

  raw(...bytes: number[]): this {
    this.chunks.push(Buffer.from(bytes))
    return this
  }
  align(mode: 'left' | 'center' | 'right'): this {
    return this.raw(ESC, 0x61, mode === 'center' ? 1 : mode === 'right' ? 2 : 0)
  }
  bold(on: boolean): this {
    return this.raw(ESC, 0x45, on ? 1 : 0)
  }
  size(w: 1 | 2, h: 1 | 2): this {
    return this.raw(GS, 0x21, ((w - 1) << 4) | (h - 1))
  }
  text(s: string): this {
    const clean = s.replace(/₹/g, 'Rs.').replace(/[^\x20-\x7e\n]/g, ' ')
    this.chunks.push(Buffer.from(clean + '\n', 'ascii'))
    return this
  }
  hr(ch = '-'): this {
    return this.text(ch.repeat(this.width))
  }
  lr(left: string, right: string): this {
    const l = left.replace(/₹/g, 'Rs.')
    const r = right.replace(/₹/g, 'Rs.')
    const space = Math.max(1, this.width - l.length - r.length)
    return this.text(l.slice(0, Math.max(1, this.width - r.length - 1)) + ' '.repeat(space) + r)
  }
  feed(lines = 3): this {
    return this.raw(ESC, 0x64, lines)
  }
  cut(): this {
    return this.raw(GS, 0x56, 0x42, 0x00)
  }
  cashDrawer(): this {
    return this.raw(ESC, 0x70, 0x00, 0x19, 0xfa)
  }
  build(): Buffer {
    return Buffer.concat(this.chunks)
  }
}

export interface KotPrintData {
  kotNo: string
  orderNo: string
  departmentName: string
  tableLabel: string
  orderType: string
  waiterName: string
  createdAt: string
  kind: 'new' | 'cancel'
  note?: string | null
  reprint?: boolean
  items: { name: string; variantName?: string | null; qty: number; note?: string | null; addons?: string[] }[]
}

export function buildKotEscPos(d: KotPrintData, charsPerLine = 42, autoCut = true): Buffer {
  const b = new EscPosBuilder(charsPerLine)
  b.align('center').bold(true).size(2, 2).text(d.kind === 'cancel' ? '** CANCEL KOT **' : 'KITCHEN ORDER').size(1, 1)
  if (d.reprint) b.text('--- REPRINT ---')
  b.text(d.departmentName.toUpperCase()).bold(false).hr('=')
  b.align('left')
  b.lr(`KOT: ${d.kotNo}`, `Ord: ${d.orderNo}`)
  b.lr(`Type: ${d.orderType.toUpperCase()}`, d.tableLabel ? `Table: ${d.tableLabel}` : '')
  b.lr(`Waiter: ${d.waiterName || '-'}`, new Date(d.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }))
  b.hr('-')
  b.bold(true).lr('ITEM', 'QTY').bold(false).hr('-')
  for (const it of d.items) {
    const title = it.variantName ? `${it.name} (${it.variantName})` : it.name
    b.bold(true).lr(title, String(it.qty)).bold(false)
    if (it.addons?.length) b.text('  + ' + it.addons.join(', '))
    if (it.note) b.text('  * ' + it.note)
  }
  if (d.note) b.hr('-').text('Note: ' + d.note)
  b.hr('=').feed(4)
  if (autoCut) b.cut()
  return b.build()
}

export interface BillPrintData {
  restaurant: { name: string; address?: string; phone?: string; gstin?: string; fssai?: string; header?: string; footer?: string; currencySymbol?: string }
  invoiceNo: string
  isGst: boolean
  isDuplicate?: boolean
  orderType: string
  tableLabel?: string | null
  waiterName?: string | null
  cashierName?: string | null
  customerName?: string | null
  customerPhone?: string | null
  createdAt: string
  items: { name: string; variantName?: string | null; qty: number; unitPrice: number; addonsTotal: number; total: number }[]
  grossAmount: number
  discountAmount: number
  taxableAmount: number
  cgst: number
  sgst: number
  igst: number
  serviceCharge: number
  packingCharge: number
  deliveryCharge: number
  roundOff: number
  grandTotal: number
  paidAmount: number
  dueAmount: number
  payments: { method: string; amount: number }[]
}

export function buildBillEscPos(d: BillPrintData, charsPerLine = 42, autoCut = true, openDrawer = false): Buffer {
  const b = new EscPosBuilder(charsPerLine)
  b.align('center').bold(true).size(2, 1).text(d.restaurant.name).size(1, 1).bold(false)
  if (d.restaurant.address) b.text(d.restaurant.address)
  if (d.restaurant.phone) b.text(`Ph: ${d.restaurant.phone}`)
  if (d.isGst && d.restaurant.gstin) b.text(`GSTIN: ${d.restaurant.gstin}`)
  if (d.restaurant.fssai) b.text(`FSSAI: ${d.restaurant.fssai}`)
  if (d.restaurant.header) b.text(d.restaurant.header)
  b.hr('=')
  b.bold(true).text(d.isDuplicate ? 'DUPLICATE BILL' : d.isGst ? 'TAX INVOICE' : 'BILL OF SUPPLY').bold(false)
  b.align('left')
  b.lr(`Bill: ${d.invoiceNo}`, new Date(d.createdAt).toLocaleDateString('en-IN'))
  b.lr(`Mode: ${d.orderType.toUpperCase()}`, d.tableLabel ? `Table: ${d.tableLabel}` : '')
  if (d.customerName) b.text(`Customer: ${d.customerName}${d.customerPhone ? ' (' + d.customerPhone + ')' : ''}`)
  if (d.waiterName) b.lr(`Waiter: ${d.waiterName}`, d.cashierName ? `Cashier: ${d.cashierName}` : '')
  b.hr('-')
  b.bold(true).lr('ITEM (QTY x RATE)', 'AMT').bold(false).hr('-')
  for (const it of d.items) {
    const label = it.variantName ? `${it.name} (${it.variantName})` : it.name
    b.text(label)
    b.lr(`  ${it.qty} x ${fmtNum(it.unitPrice + it.addonsTotal)}`, fmtNum(it.total))
  }
  b.hr('-')
  b.lr('Subtotal', fmtNum(d.grossAmount))
  if (d.discountAmount > 0) b.lr('Discount', '-' + fmtNum(d.discountAmount))
  if (d.serviceCharge > 0) b.lr('Service Charge', fmtNum(d.serviceCharge))
  if (d.packingCharge > 0) b.lr('Packing Charge', fmtNum(d.packingCharge))
  if (d.deliveryCharge > 0) b.lr('Delivery Charge', fmtNum(d.deliveryCharge))
  if (d.cgst > 0) b.lr('CGST', fmtNum(d.cgst))
  if (d.sgst > 0) b.lr('SGST', fmtNum(d.sgst))
  if (d.igst > 0) b.lr('IGST', fmtNum(d.igst))
  if (d.roundOff !== 0) b.lr('Round Off', (d.roundOff > 0 ? '+' : '') + fmtNum(d.roundOff))
  b.hr('=')
  b.bold(true).size(1, 2).lr('GRAND TOTAL', 'Rs.' + fmtNum(d.grandTotal)).size(1, 1).bold(false)
  b.hr('=')
  if (d.payments.length > 0) {
    for (const p of d.payments) b.lr(`Paid (${p.method.toUpperCase()})`, fmtNum(p.amount))
  }
  if (d.dueAmount > 0) b.bold(true).lr('BALANCE DUE', fmtNum(d.dueAmount)).bold(false)
  b.align('center').text('').text(d.restaurant.footer || 'Thank you! Visit again.').feed(4)
  if (openDrawer) b.cashDrawer()
  if (autoCut) b.cut()
  return b.build()
}

export function sendTcpRaw(address: string, data: Buffer, timeoutMs = 4000): Promise<void> {
  const [hostAddr, portStr] = address.split(':')
  const port = Number(portStr) || 9100
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: hostAddr, port })
    const timer = setTimeout(() => {
      sock.destroy()
      reject(new Error(`Printer ${hostAddr}:${port} timed out`))
    }, timeoutMs)
    sock.on('connect', () => {
      sock.write(data, () => {
        clearTimeout(timer)
        sock.end()
        resolve()
      })
    })
    sock.on('error', (err) => {
      clearTimeout(timer)
      reject(new Error(`Printer connection failed (${hostAddr}:${port}): ${err.message}`))
    })
  })
}

export async function dispatchRawToPrinter(
  printer: { connection: string; address: string; copies?: number },
  data: Buffer
): Promise<void> {
  const copies = Math.max(1, Math.min(5, printer.copies ?? 1))
  for (let i = 0; i < copies; i++) {
    if (printer.connection === 'lan' || printer.connection === 'wifi') {
      await sendTcpRaw(printer.address, data)
    } else if (printer.connection === 'file') {
      writeFileSync(printer.address, data)
    } else {
      // 'usb' | 'bluetooth' | 'windows' | 'serial' -> route through Windows spooler / host raw printer
      await host.printRaw(printer.address, data)
    }
  }
}
