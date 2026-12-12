import React, { useEffect, useState } from 'react'
import { QrCode, RefreshCw, CheckCircle } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { useAppStore } from '../store/app'

export function QrOrderingPage() {
  const [info, setInfo] = useState<any>(null)
  const [pendingQr, setPendingQr] = useState<any[]>([])
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [i, ords] = await Promise.all([rpcCall<any>('qr.info'), rpcCall<any[]>('orders.list', { status: 'active' })])
    setInfo(i)
    setPendingQr(ords.filter((o) => o.qrPending))
  }
  useEffect(() => { load() }, [])

  if (!info) return <div className="card">Loading QR ordering...</div>

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="card between">
        <div>
          <div className="row"><QrCode size={18} color="#f97316" /><b>QR Self-Ordering Server</b> <span className={`badge ${info.running ? 'b-green' : 'b-red'}`}>{info.running ? `LIVE on port ${info.port}` : 'STOPPED'}</span></div>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>Connect customers to restaurant Wi-Fi. Base URL: <code>{info.baseUrl}</code></div>
        </div>
        <button className="btn btn-sm btn-primary" onClick={async () => { await rpcCall('qr.restart'); toast('QR server restarted', 'ok'); load() }}><RefreshCw size={14} /> Restart Server</button>
      </div>

      {pendingQr.length > 0 && (
        <div className="card col" style={{ background: '#fff7ed', borderColor: '#f97316' }}>
          <b>Pending QR Orders Waiting Confirmation ({pendingQr.length})</b>
          {pendingQr.map((o) => (
            <div key={o.id} className="between" style={{ background: '#fff', padding: 10, borderRadius: 8 }}>
              <div><b>{o.orderNo}</b> — Table <b>{o.tableLabel}</b> ({o.itemCount} items)</div>
              <button className="btn btn-sm btn-green" onClick={async () => { await rpcCall('qr.acceptOrder', { orderId: o.id }); toast('QR order sent to kitchen!', 'ok'); load() }}><CheckCircle size={14} /> Accept & Send KOT</button>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-4">
        {info.tables.map((t: any) => (
          <div key={t.id} className="card col" style={{ alignItems: 'center', textAlign: 'center' }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Table {t.number}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t.floorName}</div>
            <img src={t.qrDataUrl} alt={`QR ${t.number}`} style={{ width: 170, height: 170, border: '1px solid var(--border)', borderRadius: 8 }} />
            <code style={{ fontSize: 10.5, wordBreak: 'break-all', color: 'var(--muted)' }}>{t.url}</code>
            <button className="btn btn-sm btn-navy" onClick={() => window.toko.printPreview(`<html><body style="text-align:center;font-family:Segoe UI,sans-serif;padding:24px"><h2>Scan to Order</h2><h1>Table ${t.number}</h1><img src="${t.qrDataUrl}" width="260"/><p>${t.url}</p></body></html>`)}>
              Print Table QR
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
