/**
 * Billing calculation engine – a PURE function shared by the renderer (live cart totals)
 * and the main process (invoice generation). Both MUST use this so totals always agree.
 *
 * Order of operations:
 *  1. line gross       = qty × (unit price + add-ons)
 *  2. item discount    (percent of line, or flat amount for the line; complimentary = 100%)
 *  3. bill discount    (percent or flat) allocated across lines proportionally (largest remainder)
 *  4. GST per line     (exclusive: tax on top; inclusive: tax carved out of the net price)
 *  5. service charge   on the taxable value of food; optionally taxed
 *  6. packing + delivery charges (optionally taxed)
 *  7. round-off        to the configured step
 */
import { allocate, pct, roundHalfUp } from './money'

export type DiscountType = 'percent' | 'flat' | null | undefined
export type RoundMode = 'none' | 'nearest' | 'up' | 'down'

export interface CalcLineInput {
  key: string | number
  qty: number
  unitPrice: number // paise, excluding add-ons
  addonsTotal?: number // paise per unit
  discountType?: DiscountType
  discountValue?: number // percent (0-100) or flat paise for the whole line
  taxRate: number // GST percent for the line (5, 12, 18 …)
  complimentary?: boolean
}

export interface CalcOptions {
  isGst: boolean // false → non-GST invoice, no tax lines
  taxInclusive: boolean // menu prices already include GST
  taxType: 'intra' | 'inter' // intra → CGST+SGST, inter → IGST
  billDiscountType?: DiscountType
  billDiscountValue?: number
  serviceChargeRate?: number // percent, 0 = none
  serviceChargeTaxRate?: number // GST percent applied on the service charge
  packingCharge?: number // paise
  deliveryCharge?: number // paise
  otherChargesTaxRate?: number // GST percent on packing/delivery
  roundMode?: RoundMode
  roundStep?: number // paise step (100 = nearest rupee, 500 = nearest ₹5)
}

export interface CalcLineResult {
  key: string | number
  qty: number
  gross: number
  itemDiscount: number
  billDiscount: number
  discount: number // itemDiscount + billDiscount
  taxable: number
  taxRate: number
  cgst: number
  sgst: number
  igst: number
  tax: number
  total: number // taxable + tax
}

export interface TaxSummaryRow {
  rate: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
  tax: number
}

export interface CalcResult {
  lines: CalcLineResult[]
  gross: number // sum of line gross (before any discount)
  itemDiscount: number
  billDiscount: number
  taxableAmount: number // taxable value of food lines
  cgst: number // all CGST incl. on charges
  sgst: number
  igst: number
  tax: number // cgst + sgst + igst (all)
  serviceCharge: number
  serviceChargeTax: number
  packingCharge: number
  deliveryCharge: number
  chargesTax: number // tax on packing + delivery
  totalBeforeRound: number
  roundOff: number
  grandTotal: number
  taxSummary: TaxSummaryRow[]
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

function splitTax(tax: number, taxType: 'intra' | 'inter') {
  if (taxType === 'inter') return { cgst: 0, sgst: 0, igst: tax }
  const cgst = roundHalfUp(tax / 2)
  return { cgst, sgst: tax - cgst, igst: 0 }
}

export function discountAmount(base: number, type: DiscountType, value: number | undefined): number {
  if (!type || !value || value <= 0 || base <= 0) return 0
  if (type === 'percent') return clamp(pct(base, Math.min(value, 100)), 0, base)
  return clamp(Math.round(value), 0, base)
}

export function applyRounding(total: number, mode: RoundMode = 'nearest', step = 100): number {
  if (mode === 'none' || step <= 0) return total
  const q = total / step
  const r = mode === 'up' ? Math.ceil(q - 1e-9) : mode === 'down' ? Math.floor(q + 1e-9) : roundHalfUp(q)
  return r * step
}

export function calculateBill(lines: CalcLineInput[], opt: CalcOptions): CalcResult {
  const gstOn = opt.isGst
  // 1–2: gross & item discount
  const base = lines.map((l) => {
    const gross = roundHalfUp(l.qty * (l.unitPrice + (l.addonsTotal ?? 0)))
    const itemDiscount = l.complimentary ? gross : discountAmount(gross, l.discountType, l.discountValue)
    return { l, gross, itemDiscount, afterItem: gross - itemDiscount }
  })
  const afterItemSum = base.reduce((a, b) => a + b.afterItem, 0)

  // 3: bill discount, allocated by value
  const billDiscountTotal = discountAmount(afterItemSum, opt.billDiscountType, opt.billDiscountValue)
  const shares = allocate(
    billDiscountTotal,
    base.map((b) => b.afterItem)
  )

  // 4: tax per line
  const resLines: CalcLineResult[] = base.map((b, i) => {
    const billDiscount = shares[i]
    const net = b.afterItem - billDiscount
    const rate = gstOn ? b.l.taxRate : 0
    let taxable = net
    let tax = 0
    if (rate > 0) {
      if (opt.taxInclusive) {
        taxable = roundHalfUp((net * 100) / (100 + rate))
        tax = net - taxable
      } else {
        tax = pct(net, rate)
      }
    }
    const s = splitTax(tax, opt.taxType)
    return {
      key: b.l.key,
      qty: b.l.qty,
      gross: b.gross,
      itemDiscount: b.itemDiscount,
      billDiscount,
      discount: b.itemDiscount + billDiscount,
      taxable,
      taxRate: rate,
      ...s,
      tax,
      total: taxable + tax
    }
  })

  const sum = (f: (l: CalcLineResult) => number) => resLines.reduce((a, l) => a + f(l), 0)
  const taxableAmount = sum((l) => l.taxable)
  let cgst = sum((l) => l.cgst)
  let sgst = sum((l) => l.sgst)
  let igst = sum((l) => l.igst)

  // 5: service charge (on taxable food value)
  const serviceCharge = opt.serviceChargeRate ? pct(taxableAmount, opt.serviceChargeRate) : 0
  const scTaxRate = gstOn ? (opt.serviceChargeTaxRate ?? 0) : 0
  const serviceChargeTax = scTaxRate > 0 ? pct(serviceCharge, scTaxRate) : 0

  // 6: packing + delivery
  const packingCharge = Math.max(0, Math.round(opt.packingCharge ?? 0))
  const deliveryCharge = Math.max(0, Math.round(opt.deliveryCharge ?? 0))
  const otherRate = gstOn ? (opt.otherChargesTaxRate ?? 0) : 0
  const chargesTax = otherRate > 0 ? pct(packingCharge + deliveryCharge, otherRate) : 0

  const extraTax = splitTax(serviceChargeTax + chargesTax, opt.taxType)
  cgst += extraTax.cgst
  sgst += extraTax.sgst
  igst += extraTax.igst

  const totalBeforeRound =
    sum((l) => l.total) + serviceCharge + serviceChargeTax + packingCharge + deliveryCharge + chargesTax
  const grandTotal = applyRounding(totalBeforeRound, opt.roundMode ?? 'nearest', opt.roundStep ?? 100)

  // tax summary per rate (food lines; charges tax listed under their own rate rows)
  const map = new Map<number, TaxSummaryRow>()
  const row = (rate: number) => {
    let r = map.get(rate)
    if (!r) map.set(rate, (r = { rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 }))
    return r
  }
  for (const l of resLines) {
    const r = row(l.taxRate)
    r.taxable += l.taxable
    r.cgst += l.cgst
    r.sgst += l.sgst
    r.igst += l.igst
    r.tax += l.tax
  }
  if (serviceChargeTax > 0) {
    const r = row(scTaxRate)
    const s = splitTax(serviceChargeTax, opt.taxType)
    r.taxable += serviceCharge
    r.cgst += s.cgst
    r.sgst += s.sgst
    r.igst += s.igst
    r.tax += serviceChargeTax
  }
  if (chargesTax > 0) {
    const r = row(otherRate)
    const s = splitTax(chargesTax, opt.taxType)
    r.taxable += packingCharge + deliveryCharge
    r.cgst += s.cgst
    r.sgst += s.sgst
    r.igst += s.igst
    r.tax += chargesTax
  }

  return {
    lines: resLines,
    gross: base.reduce((a, b) => a + b.gross, 0),
    itemDiscount: base.reduce((a, b) => a + b.itemDiscount, 0),
    billDiscount: billDiscountTotal,
    taxableAmount,
    cgst,
    sgst,
    igst,
    tax: cgst + sgst + igst,
    serviceCharge,
    serviceChargeTax,
    packingCharge,
    deliveryCharge,
    chargesTax,
    totalBeforeRound,
    roundOff: grandTotal - totalBeforeRound,
    grandTotal,
    taxSummary: [...map.values()].sort((a, b) => a.rate - b.rate)
  }
}
