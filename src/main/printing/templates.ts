import { fmtMoney } from '../../shared/money'
import type { BillPrintData, KotPrintData } from './escpos'

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

export function billHtml(d: BillPrintData, widthMm = 80): string {
  const sym = d.restaurant.currencySymbol || '₹'
  const m = (v: number) => fmtMoney(v, sym)
  const rows = d.items
    .map(
      (i) => `<tr>
      <td>${esc(i.name)}${i.variantName ? ` <small>(${esc(i.variantName)})</small>` : ''}</td>
      <td class="r">${i.qty}</td>
      <td class="r">${m(i.unitPrice + i.addonsTotal)}</td>
      <td class="r">${m(i.total)}</td>
    </tr>`
    )
    .join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: 2mm; size: ${widthMm}mm auto; }
    body { font-family: 'Segoe UI', Arial, sans-serif; width: ${widthMm - 4}mm; margin: 0 auto; font-size: 11px; color: #111; }
    .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; }
    h2 { margin: 2px 0; font-size: 15px; } hr { border: 0; border-top: 1px dashed #333; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; } th, td { padding: 2px 0; vertical-align: top; }
    th { border-bottom: 1px solid #333; text-align: left; }
    .tot { font-size: 14px; font-weight: 800; border-top: 1px solid #111; border-bottom: 1px solid #111; padding: 4px 0; }
  </style></head><body>
    <div class="c">
      <h2>${esc(d.restaurant.name)}</h2>
      ${d.restaurant.address ? `<div>${esc(d.restaurant.address)}</div>` : ''}
      ${d.restaurant.phone ? `<div>Ph: ${esc(d.restaurant.phone)}</div>` : ''}
      ${d.isGst && d.restaurant.gstin ? `<div>GSTIN: ${esc(d.restaurant.gstin)}</div>` : ''}
      ${d.restaurant.fssai ? `<div>FSSAI: ${esc(d.restaurant.fssai)}</div>` : ''}
      ${d.restaurant.header ? `<div>${esc(d.restaurant.header)}</div>` : ''}
      <div class="b" style="margin-top:4px">${d.isDuplicate ? 'DUPLICATE INVOICE' : d.isGst ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
    </div>
    <hr>
    <div><b>Bill:</b> ${esc(d.invoiceNo)} &nbsp; <b>Date:</b> ${new Date(d.createdAt).toLocaleString('en-IN')}</div>
    <div><b>Mode:</b> ${esc(d.orderType.toUpperCase())}${d.tableLabel ? ` &nbsp; <b>Table:</b> ${esc(d.tableLabel)}` : ''}</div>
    ${d.customerName ? `<div><b>Customer:</b> ${esc(d.customerName)} ${esc(d.customerPhone || '')}</div>` : ''}
    ${d.waiterName ? `<div><b>Waiter:</b> ${esc(d.waiterName)}</div>` : ''}
    <hr>
    <table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amt</th></tr></thead><tbody>${rows}</tbody></table>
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
