import React, { useEffect, useState } from 'react'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { RefreshCw, AlertTriangle } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toRupees } from '@shared/money'
import { useAppStore } from '../store/app'

export function DashboardPage() {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const [data, setData] = useState<any>(null)
  const setPage = useAppStore((s) => s.setPage)

  async function load(p = period) {
    const res = await rpcCall('dashboard.summary', { period: p })
    setData(res)
  }

  useEffect(() => {
    load()
    const off = window.toko.onEvent((e) => {
      if (['invoices.changed', 'orders.changed', 'tables.changed', 'expenses.changed'].includes(e.type)) load()
    })
    return off
  }, [period])

  if (!data) return <div className="card">Loading dashboard...</div>

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="between">
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>Restaurant Dashboard</h2>
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Business Date: {data.today}</div>
        </div>
        <div className="row">
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <button key={p} className={`btn btn-sm ${period === p ? 'btn-primary' : ''}`} onClick={() => setPeriod(p)}>
              {p[0].toUpperCase() + p.slice(1)}
            </button>
          ))}
          <button className="btn btn-sm" onClick={() => load()}><RefreshCw size={14} /> Refresh</button>
        </div>
      </div>

      {data.lowStockCount > 0 && (
        <div className="card between" style={{ background: '#fff7ed', borderColor: '#fdba74' }}>
          <div className="row" style={{ color: '#9a3412', fontWeight: 700 }}>
            <AlertTriangle size={18} /> {data.lowStockCount} raw material(s) are below minimum stock level!
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => setPage('inventory')}>View Inventory</button>
        </div>
      )}

      <div className="grid grid-4">
        <div className="kpi"><div className="kpi-label">Today's Total Sales</div><div className="kpi-val">{fmtMoney(data.todaySales)}</div></div>
        <div className="kpi" style={{ borderTopColor: '#2563eb' }}><div className="kpi-label">Total Orders (Billed / Active)</div><div className="kpi-val">{data.totalOrders} / {data.activeOrders}</div></div>
        <div className="kpi" style={{ borderTopColor: '#16a34a' }}><div className="kpi-label">Running / Available Tables</div><div className="kpi-val">{data.runningTables} / {data.availableTables}</div></div>
        <div className="kpi" style={{ borderTopColor: '#dc2626' }}><div className="kpi-label">Pending Bills ({data.pendingBillsCount})</div><div className="kpi-val">{fmtMoney(data.pendingBillsAmount)}</div></div>
      </div>

      <div className="grid grid-4">
        <div className="kpi" style={{ borderTopColor: '#0f172a' }}><div className="kpi-label">Cash Collection</div><div className="kpi-val">{fmtMoney(data.cashCollection)}</div></div>
        <div className="kpi" style={{ borderTopColor: '#7c3aed' }}><div className="kpi-label">UPI Collection</div><div className="kpi-val">{fmtMoney(data.upiCollection)}</div></div>
        <div className="kpi" style={{ borderTopColor: '#0284c7' }}><div className="kpi-label">Card / Online Payments</div><div className="kpi-val">{fmtMoney(data.onlineCollection)}</div></div>
        <div className="kpi" style={{ borderTopColor: '#d97706' }}><div className="kpi-label">Today's Expenses</div><div className="kpi-val">{fmtMoney(data.expenses)}</div></div>
      </div>

      <div className="grid grid-3" style={{ gridTemplateColumns: '2fr 1fr' }}>
        <div className="card">
          <div className="between" style={{ marginBottom: 10 }}>
            <b>Sales Trend</b>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>Revenue in ₹</span>
          </div>
          <div style={{ width: '100%', height: 260 }}>
            <ResponsiveContainer>
              <AreaChart data={(data.salesGraph || []).map((g: any) => ({ ...g, amount: toRupees(g.sales) }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val: any) => [`₹${Number(val).toFixed(2)}`, 'Sales']} />
                <Area type="monotone" dataKey="amount" stroke="#f97316" fill="#ffedd5" strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <b>Top Selling Items (30 Days)</b>
          <div className="col" style={{ marginTop: 10, gap: 6 }}>
            {data.topItems.length === 0 && <div style={{ color: 'var(--muted)', fontSize: 13 }}>No sales recorded yet.</div>}
            {data.topItems.map((it: any, idx: number) => (
              <div key={it.name} className="between" style={{ padding: '6px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
                <div><b>{idx + 1}.</b> {it.name} <span style={{ color: 'var(--muted)' }}>×{it.qty}</span></div>
                <b>{fmtMoney(it.revenue)}</b>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
