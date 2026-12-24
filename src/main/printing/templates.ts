import { fmtMoney } from '../../shared/money'
import type { BillPrintData, KotPrintData } from './escpos'

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

export const BILL_FORMATS = [
  { id: 'classic_thermal', name: '1. Classic Thermal 80mm', desc: 'Standard thermal receipt with dashed dividers' },
  { id: 'compact_58', name: '2. Compact Mini 58mm', desc: 'Paper-saving narrow 58mm thermal roll' },
  { id: 'modern_boxed', name: '3. Modern Boxed Receipt', desc: 'Rounded card borders with shaded total banner' },
  { id: 'gst_detailed', name: '4. Detailed GST Tax Invoice', desc: 'Full CGST/SGST/IGST summary & GSTIN box' },
  { id: 'minimal_clean', name: '5. Minimal Clean Cafe', desc: 'Clean modern cafe-style spacing & light lines' },
  { id: 'bold_header', name: '6. Bold Dark Header Thermal', desc: 'High-contrast inverted dark restaurant banner' },
  { id: 'a4_standard', name: '7. A4 Professional Tax Invoice', desc: 'Full A4 sheet with signature & terms block' },
  { id: 'a5_halfpage', name: '8. A5 Half-Page Invoice', desc: 'Half-page hotel / banquet invoice layout' },
  { id: 'token_fastfood', name: '9. Fast-Food Token & Bill', desc: 'Big Order / Token number box on top' },
  { id: 'luxury_fine_dine', name: '10. Fine-Dine Classic Serif', desc: 'Double-line borders & elegant serif typography' }
] as const

export function billHtml(d: BillPrintData, widthMm = 80, format = 'classic_thermal'): string {
  const sym = d.restaurant.currencySymbol || '₹'
  const m = (v: number) => fmtMoney(v, sym)
  const isWide = format === 'a4_standard' || format === 'a5_halfpage'
  const effWidth = format === 'compact_58' ? 58 : format === 'a4_standard' ? 190 : format === 'a5_halfpage' ? 135 : widthMm
  const font = format === 'luxury_fine_dine' ? "Georgia, 'Times New Roman', serif" : "'Segoe UI', Arial, sans-serif"
  const baseFontSize = format === 'compact_58' ? '10px' : isWide ? '12px' : '11px'

  const headerStyle =
    format === 'bold_header'
      ? 'background:#0f172a;color:#fff;padding:8px 6px;border-radius:4px;margin-bottom:6px;'
      : format === 'modern_boxed'
        ? 'background:#fff7ed;border:1.5px solid #f97316;padding:8px;border-radius:8px;margin-bottom:6px;'
        : format === 'luxury_fine_dine'
          ? 'border-top:3px double #111;border-bottom:3px double #111;padding:6px 0;margin-bottom:6px;'
          : ''

  const totStyle =
    format === 'modern_boxed'
      ? 'background:#0f172a;color:#fff;font-size:14px;font-weight:800;'
      : format === 'bold_header'
        ? 'background:#111;color:#fff;font-size:14px;font-weight:800;'
        : 'font-size:14px;font-weight:800;border-top:1.5px solid #111;border-bottom:1.5px solid #111;'

  const tokenBanner =
    format === 'token_fastfood'
      ? `<div style="border:2px solid #111;border-radius:6px;padding:6px;text-align:center;margin:6px 0">
           <div style="font-size:10px;letter-spacing:1px">ORDER / TOKEN NO</div>
           <div style="font-size:22px;font-weight:900">${esc(d.invoiceNo.split('/').pop() || d.invoiceNo)}</div>
         </div>`
      : ''

  const rows = d.items
    .map(
      (i, idx) => `<tr>
      ${isWide ? `<td>${idx + 1}</td>` : ''}
      <td>${esc(i.name)}${i.variantName ? ` <small>(${esc(i.variantName)})</small>` : ''}</td>
      <td class="r">${i.qty}</td>
      <td class="r">${m(i.unitPrice + i.addonsTotal)}</td>
      <td class="r">${m(i.total)}</td>
    </tr>`
    )
    .join('')

  const gstBox =
    format === 'gst_detailed' && d.isGst
      ? `<div style="border:1px solid #333;padding:5px;margin:6px 0;font-size:10.5px">
           <div class="b">GST Tax Breakup</div>
           <div>Taxable Value: ${m(d.taxableAmount)} | CGST: ${m(d.cgst)} | SGST: ${m(d.sgst)}${d.igst > 0 ? ` | IGST: ${m(d.igst)}` : ''}</div>
         </div>`
      : ''

  const signBlock = isWide
    ? `<div style="display:flex;justify-content:space-between;margin-top:26px;font-size:11px">
         <div>Customer Signature</div>
         <div class="b">For ${esc(d.restaurant.name)}<br><br>Authorised Signatory</div>
       </div>`
    : ''

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: ${isWide ? '10mm' : '2mm'}; size: ${isWide ? (format === 'a4_standard' ? 'A4' : 'A5') : `${effWidth}mm auto`}; }
    body { font-family: ${font}; width: ${isWide ? '100%' : `${effWidth - 4}mm`}; max-width: ${effWidth}mm; margin: 0 auto; font-size: ${baseFontSize}; color: #111; ${format === 'modern_boxed' ? 'border:1px solid #cbd5e1;padding:10px;border-radius:10px;' : ''} }
    .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; }
    h2 { margin: 2px 0; font-size: ${isWide ? '20px' : '15px'}; }
    hr { border: 0; border-top: ${format === 'minimal_clean' ? '1px solid #e2e8f0' : '1px dashed #333'}; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; } th, td { padding: ${isWide ? '5px 6px' : '2.5px 2px'}; vertical-align: top; }
    th { border-bottom: 1.5px solid #333; text-align: left; ${isWide ? 'background:#f1f5f9;' : ''} }
    .tot td { ${totStyle} padding: 5px 4px; }
  </style></head><body>
    <div class="c" style="${headerStyle}">
      <h2>${esc(d.restaurant.name)}</h2>
      ${d.restaurant.address ? `<div>${esc(d.restaurant.address)}</div>` : ''}
      ${d.restaurant.phone ? `<div>Ph: ${esc(d.restaurant.phone)}</div>` : ''}
      ${d.isGst && d.restaurant.gstin ? `<div>GSTIN: ${esc(d.restaurant.gstin)}</div>` : ''}
      ${d.restaurant.fssai ? `<div>FSSAI: ${esc(d.restaurant.fssai)}</div>` : ''}
      ${d.restaurant.header ? `<div>${esc(d.restaurant.header)}</div>` : ''}
      <div class="b" style="margin-top:4px">${d.isDuplicate ? 'DUPLICATE INVOICE' : d.isGst ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
    </div>
    ${tokenBanner}
    <hr>
    <div><b>Bill:</b> ${esc(d.invoiceNo)} &nbsp; <b>Date:</b> ${new Date(d.createdAt).toLocaleString('en-IN')}</div>
    <div><b>Mode:</b> ${esc(d.orderType.toUpperCase())}${d.tableLabel ? ` &nbsp; <b>Table:</b> ${esc(d.tableLabel)}` : ''}</div>
    ${d.customerName ? `<div><b>Customer:</b> ${esc(d.customerName)} ${esc(d.customerPhone || '')}</div>` : ''}
    ${d.waiterName ? `<div><b>Waiter:</b> ${esc(d.waiterName)}</div>` : ''}
    <hr>
    <table><thead><tr>${isWide ? '<th>#</th>' : ''}<th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amt</th></tr></thead><tbody>${rows}</tbody></table>
    <hr>
    <table>
      <tr><td>Subtotal</td><td class="r">${m(d.grossAmount)}</td></tr>
      ${d.discountAmount > 0 ? `<tr><td>Discount</td><td class="r">-${m(d.discountAmount)}</td></tr>` : ''}
      ${d.serviceCharge > 0 ? `<tr><td>Service Charge</td><td class="r">${m(d.serviceCharge)}</td></tr>` : ''}
      ${d.packingCharge > 0 ? `<tr><td>Packing Charge</td><td class="r">${m(d.packingCharge)}</td></tr>` : ''}
      ${d.deliveryCharge > 0 ? `<tr><td>Delivery Charge</td><td class="r">${m(d.deliveryCharge)}</td></tr>` : ''}
      ${d.cgst > 0 ? `<tr><td>CGST</td><td class="r">${m(d.cgst)}</td></tr>` : ''}
      ${d.sgst > 0 ? `<tr><td>SGST</td><td class="r">${m(d.sgst)}</td></tr>` : ''}
      ${d.igst > 0 ? `<tr><td>IGST</td><td class="r">${m(d.igst)}</td></tr>` : ''}
      ${d.roundOff !== 0 ? `<tr><td>Round Off</td><td class="r">${d.roundOff > 0 ? '+' : ''}${m(d.roundOff)}</td></tr>` : ''}
      <tr class="tot"><td>GRAND TOTAL</td><td class="r">${m(d.grandTotal)}</td></tr>
      ${d.payments.map((p) => `<tr><td>Paid (${esc(p.method.toUpperCase())})</td><td class="r">${m(p.amount)}</td></tr>`).join('')}
      ${d.dueAmount > 0 ? `<tr class="b"><td>BALANCE DUE</td><td class="r">${m(d.dueAmount)}</td></tr>` : ''}
    </table>
    ${gstBox}
    ${signBlock}
    <hr><div class="c">${esc(d.restaurant.footer || 'Thank you! Visit again.')}</div>
  </body></html>`
}

export function kotHtml(d: KotPrintData, widthMm = 80): string {
  const rows = d.items
    .map(
      (i) => `<tr>
      <td><b>${esc(i.name)}</b>${i.variantName ? ` (${esc(i.variantName)})` : ''}
        ${i.addons?.length ? `<div style="font-size:10px">+ ${esc(i.addons.join(', '))}</div>` : ''}
        ${i.note ? `<div style="font-size:10px;font-style:italic">* ${esc(i.note)}</div>` : ''}
      </td>
      <td class="r b" style="font-size:14px">${i.qty}</td>
    </tr>`
    )
    .join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: 2mm; size: ${widthMm}mm auto; }
    body { font-family: 'Segoe UI', Arial, sans-serif; width: ${widthMm - 4}mm; margin: 0 auto; font-size: 12px; color: #111; }
    .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; }
    hr { border: 0; border-top: 1px dashed #333; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; } td { padding: 3px 0; border-bottom: 1px dotted #ccc; }
  </style></head><body>
    <div class="c b" style="font-size:16px">${d.kind === 'cancel' ? '*** CANCEL KOT ***' : 'KITCHEN ORDER TICKET'}</div>
    ${d.reprint ? '<div class="c b">[REPRINT]</div>' : ''}
    <div class="c b">${esc(d.departmentName.toUpperCase())}</div>
    <hr>
    <div><b>KOT:</b> ${esc(d.kotNo)} &nbsp; <b>Ord:</b> ${esc(d.orderNo)}</div>
    <div><b>${esc(d.orderType.toUpperCase())}</b> ${d.tableLabel ? `| <b>Table: ${esc(d.tableLabel)}</b>` : ''}</div>
    <div><b>Waiter:</b> ${esc(d.waiterName || '-')} | ${new Date(d.createdAt).toLocaleTimeString('en-IN')}</div>
    <hr>
    <table>${rows}</table>
    ${d.note ? `<hr><div><b>Note:</b> ${esc(d.note)}</div>` : ''}
  </body></html>`
}

export function reportHtml(title: string, subtitle: string, columns: string[], rows: (string | number)[][]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #0f172a; margin: 16px; }
    h1 { margin: 0; font-size: 18px; color: #0f172a; } .sub { color: #64748b; margin: 4px 0 12px; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #0f172a; color: #fff; text-align: left; padding: 6px 8px; font-size: 11px; }
    td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; }
    tr:nth-child(even) td { background: #f8fafc; }
  </style></head><body>
    <h1>TOKO Restaurant POS — ${esc(title)}</h1>
    <div class="sub">${esc(subtitle)} | Generated ${new Date().toLocaleString('en-IN')}</div>
    <table><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
  </body></html>`
}
