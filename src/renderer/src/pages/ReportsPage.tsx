import React, { useEffect, useState } from 'react'
import { Download, FileText } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney } from '@shared/money'
import { useAppStore } from '../store/app'

const REPORT_LIST = [
  { id: 'daily_sales', name: 'Daily Sales' },
  { id: 'monthly_sales', name: 'Monthly Sales' },
  { id: 'annual_sales', name: 'Annual Sales' },
  { id: 'item_sales', name: 'Item-wise Sales' },
  { id: 'category_sales', name: 'Category-wise Sales' },
  { id: 'table_sales', name: 'Table-wise Sales' },
  { id: 'waiter_sales', name: 'Waiter-wise Sales' },
  { id: 'cashier_sales', name: 'Cashier-wise Sales' },
  { id: 'payment_wise', name: 'Payment-wise Report' },
  { id: 'gst_report', name: 'GST / HSN Report' },
  { id: 'cancelled_bills', name: 'Cancelled Bills' },
  { id: 'discounts', name: 'Discount Report' },
  { id: 'purchases', name: 'Purchase Report' },
  { id: 'stock', name: 'Current Stock Report' },
  { id: 'expenses', name: 'Expense Report' },
  { id: 'profit_loss', name: 'Profit & Loss' }
]

const MONEY_COLS = new Set([
  'gross', 'discount', 'gst', 'netSales', 'collected', 'due', 'revenue', 'total', 'taxable',
  'cgst', 'sgst', 'igst', 'totalGst', 'amount', 'itemDiscount', 'billDiscount', 'netTotal',
  'subtotal', 'tax', 'paid', 'costPrice', 'stockValue'
])

export function ReportsPage() {
  const today = new Date().toISOString().slice(0, 10)
  const monthStart = today.slice(0, 8) + '01'
  const [type, setType] = useState('daily_sales')
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(today)
  const [rows, setRows] = useState<any[]>([])
  const toast = useAppStore((s) => s.toast)

  async function run() {
    setRows(await rpcCall('reports.run', { type, from, to }))
  }
  useEffect(() => { run() }, [type, from, to])

  const cols = rows.length ? Object.keys(rows[0]) : []
  const currentTitle = REPORT_LIST.find((r) => r.id === type)?.name || type

  async function doExport(format: 'excel' | 'pdf') {
    if (!rows.length) return toast('No data to export', 'err')
    const formatted = rows.map((r) => cols.map((c) => (MONEY_COLS.has(c) ? fmtMoney(Number(r[c] || 0)) : r[c] ?? '')))
    const res = await rpcCall<any>('reports.export', {
      format, title: currentTitle, subtitle: `Period: ${from} to ${to}`, columns: cols.map((c) => c.toUpperCase()), rows: formatted
    })
    if (res?.path) toast(`Exported to ${res.path}`, 'ok')
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row-wrap">
        {REPORT_LIST.map((r) => (
          <button key={r.id} className={`btn btn-sm ${type === r.id ? 'btn-primary' : ''}`} onClick={() => setType(r.id)}>
            {r.name}
          </button>
        ))}
      </div>

      <div className="card between">
        <div className="row">
          <div><label className="label">From</label><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="label">To</label><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <div className="row-wrap">
          <button
            className="btn btn-sm btn-green"
            onClick={async () => {
              const res = await rpcCall<any>('reports.exportFullWorkbook', { from, to })
              if (res?.path) toast(`Complete multi-sheet report saved to ${res.path}`, 'ok')
            }}
          >
            <Download size={14} /> Download Full Report (All Sheets)
          </button>
          <button className="btn btn-sm btn-navy" onClick={() => doExport('excel')}><Download size={14} /> Export Excel</button>
          <button className="btn btn-sm btn-primary" onClick={() => doExport('pdf')}><FileText size={14} /> Export PDF</button>
        </div>
      </div>

      <div className="table-wrap">
        {rows.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--muted)' }}>No records found for {currentTitle} ({from} to {to}).</div>
        ) : (
          <table className="tbl">
            <thead><tr>{cols.map((c) => <th key={c} className={MONEY_COLS.has(c) ? 'r' : ''}>{c.replace(/([A-Z])/g, ' $1').toUpperCase()}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td key={c} className={MONEY_COLS.has(c) ? 'r' : ''}>
                      {MONEY_COLS.has(c) ? <b>{fmtMoney(Number(r[c] || 0))}</b> : String(r[c] ?? '-')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
