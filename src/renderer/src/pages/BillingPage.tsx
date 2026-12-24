import React, { useEffect, useState } from 'react'
import { Printer, Share2, CreditCard, XCircle } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise, toRupees } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function BillingPage() {
  const [invoices, setInvoices] = useState<any[]>([])
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const [payInv, setPayInv] = useState<any>(null)
  const [payMethod, setPayMethod] = useState('cash')
  const [payAmt, setPayAmt] = useState('')
  const [cancelInv, setCancelInv] = useState<any>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [billPreview, setBillPreview] = useState<{ invoiceNo: string; html: string } | null>(null)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    setInvoices(await rpcCall('billing.invoices', { status, search }))
  }
  useEffect(() => { load() }, [status, search])

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="row">
          <input className="input" style={{ width: 280 }} placeholder="Search bill #, customer, phone..." value={search} onChange={(e) => setSearch(e.target.value)} />
          {['all', 'paid', 'unpaid', 'partial', 'due', 'cancelled'].map((s) => (
            <button key={s} className={`btn btn-sm ${status === s ? 'btn-primary' : ''}`} onClick={() => setStatus(s)}>{s.toUpperCase()}</button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Invoice #</th><th>Date</th><th>Type / Table</th><th>Customer</th><th>Payment</th><th className="r">Total</th><th className="r">Due</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.id}>
                <td><b>{i.invoice_no}</b>{i.split_label ? <div style={{ fontSize: 11, color: 'var(--muted)' }}>{i.split_label}</div> : null}</td>
                <td>{new Date(i.created_at).toLocaleString('en-IN')}</td>
                <td>{i.order_type.toUpperCase()} {i.table_label ? `(${i.table_label})` : ''}</td>
                <td>{i.customer_name || 'Walk-in'}</td>
                <td>{i.paymentMethods?.toUpperCase() || '-'}</td>
                <td className="r"><b>{fmtMoney(i.grand_total)}</b></td>
                <td className="r" style={{ color: i.due_amount > 0 ? 'var(--red)' : 'inherit' }}>{fmtMoney(i.due_amount)}</td>
                <td><span className={`badge ${i.status === 'paid' ? 'b-green' : i.status === 'cancelled' ? 'b-red' : 'b-orange'}`}>{i.status.toUpperCase()}</span></td>
                <td>
                  <div className="row">
                    {(i.status === 'unpaid' || i.status === 'partial') && (
                      <button className="btn btn-sm btn-green" title="Take Payment" onClick={() => { setPayInv(i); setPayAmt(String(toRupees(i.due_amount))) }}><CreditCard size={13} /></button>
                    )}
                    <button className="btn btn-sm" title="Print Duplicate" onClick={async () => {
                      const pr = await rpcCall<any>('billing.printInvoice', { invoiceId: i.id, duplicate: true })
                      if (pr?.html) setBillPreview({ invoiceNo: i.invoice_no, html: pr.html })
                      toast('Duplicate invoice ready to print', 'ok')
                    }}><Printer size={13} /></button>
                    <button className="btn btn-sm" title="Share on WhatsApp" onClick={async () => { const w = await rpcCall<any>('billing.whatsappShare', { invoiceId: i.id }); await rpcCall('system.openExternal', { url: w.url }) }}><Share2 size={13} /></button>
                    {i.status !== 'cancelled' && (
                      <button className="btn btn-sm btn-danger" title="Cancel Bill" onClick={() => { setCancelInv(i); setCancelReason('') }}><XCircle size={13} /></button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {billPreview && (
        <Modal
          title={`Bill Print Preview — ${billPreview.invoiceNo}`}
          onClose={() => setBillPreview(null)}
          footer={
            <>
              <button className="btn" onClick={() => setBillPreview(null)}>Close</button>
              <button className="btn btn-primary" onClick={() => window.toko.printPreview(billPreview.html)}>
                <Printer size={14} /> Print Bill
              </button>
            </>
          }
        >
          <div style={{ display: 'flex', justifyContent: 'center', background: '#f1f5f9', padding: 12, borderRadius: 10 }}>
            <iframe title="Duplicate Bill Preview" srcDoc={billPreview.html} style={{ width: 340, height: 470, border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff' }} />
          </div>
        </Modal>
      )}

      {payInv && (
        <Modal title={`Pay Invoice ${payInv.invoice_no}`} onClose={() => setPayInv(null)}
          footer={<><button className="btn" onClick={() => setPayInv(null)}>Cancel</button><button className="btn btn-green" onClick={async () => {
            await rpcCall('billing.payInvoice', { invoiceId: payInv.id, payments: [{ method: payMethod, amount: toPaise(payAmt) }], print: true })
            toast('Payment recorded', 'ok'); setPayInv(null); load()
          }}>Record Payment</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Method</label><select className="select" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="online">Online</option></select></div>
            <div><label className="label">Amount (₹)</label><input className="input" type="number" step="0.01" value={payAmt} onChange={(e) => setPayAmt(e.target.value)} /></div>
          </div>
        </Modal>
      )}

      {cancelInv && (
        <Modal title={`Cancel Invoice ${cancelInv.invoice_no}`} onClose={() => setCancelInv(null)}
          footer={<><button className="btn" onClick={() => setCancelInv(null)}>Close</button><button className="btn btn-danger" onClick={async () => {
            await rpcCall('billing.cancelInvoice', { invoiceId: cancelInv.id, reason: cancelReason })
            toast('Invoice cancelled & stock reversed', 'ok'); setCancelInv(null); load()
          }}>Confirm Cancel</button></>}
        >
          <label className="label">Cancellation Reason *</label>
          <input className="input" autoFocus value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Wrong items / customer cancelled..." />
        </Modal>
      )}
    </div>
  )
}
