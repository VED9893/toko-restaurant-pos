/**
 * Money helpers. ALL monetary values in TOKO are INTEGER minor units ("paise", 100 paise = 1 rupee).
 */

/** Convert a rupee amount (e.g. 12.5) to paise without binary floating point drift. */
export function toPaise(rupees: number | string | null | undefined): number {
  if (rupees === null || rupees === undefined || rupees === '') return 0
  const n = typeof rupees === 'string' ? Number(rupees.replace(/,/g, '')) : rupees
  if (!Number.isFinite(n)) return 0
  return Math.round(Number((n * 100).toPrecision(15)))
}

/** Convert paise to a rupee number (for editing in inputs). */
export function toRupees(paise: number | null | undefined): number {
  return Math.round(paise ?? 0) / 100
}

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** "1,23,456.50" (no currency symbol). */
export function fmtNum(paise: number | null | undefined): string {
  return inr.format(toRupees(paise))
}

/** "₹1,23,456.50" */
export function fmtMoney(paise: number | null | undefined, symbol = '₹'): string {
  const v = Math.round(paise ?? 0)
  return (v < 0 ? '-' : '') + symbol + inr.format(Math.abs(v) / 100)
}

/** Round half away from zero to an integer – the single rounding rule used in all money math. */
export function roundHalfUp(n: number): number {
  const r = Math.round(Math.abs(n) + 1e-9)
  return n < 0 ? -r : r
}

/** Percent of an amount in paise, rounded half-up. */
export function pct(amount: number, rate: number): number {
  return roundHalfUp((amount * rate) / 100)
}

/**
 * Distribute `total` across `weights` proportionally using the largest-remainder method
 * so the parts ALWAYS sum exactly to `total`.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  const out = weights.map(() => 0)
  if (total === 0 || sum <= 0) return out
  const raw = weights.map((w) => (total * w) / sum)
  const floors = raw.map((r) => Math.floor(r))
  let remainder = total - floors.reduce((a, b) => a + b, 0)
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) floors[order[k].i] += 1
  return floors
}

/** Split `total` equally between `n` payers; extra paise go to the first payers. Sum is exact. */
export function splitEqually(total: number, n: number): number[] {
  if (n <= 0) return []
  const base = Math.floor(total / n)
  let extra = total - base * n
  return Array.from({ length: n }, () => base + (extra-- > 0 ? 1 : 0))
}
