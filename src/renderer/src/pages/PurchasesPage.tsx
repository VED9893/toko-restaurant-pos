import React, { useEffect, useState } from 'react'
import { Plus, IndianRupee, BookOpen } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function PurchasesPage() {
  const [tab, setTab] = useState<'purchases' | 'suppliers'>('purchases')
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [purchases, setPurchases] = useState<any[]>([])
  const [materials, setMaterials] = useState<any[]>([])
  const [supModal, setSupModal] = useState<any>(null)
  const [poModal, setPoModal] = useState<any>(null)
  const [payModal, setPayModal] = useState<any>(null)
  const [ledgerModal, setLedgerModal] = useState<{ supplier: any; rows: any[] } | null>(null)
  const [fCfg, setFCfg] = useState<any>({})
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [s, p, m, f] = await Promise.all([
      rpcCall<any[]>('purchases.suppliers'),
      rpcCall<any[]>('purchases.list'),
      rpcCall<any[]>('inventory.materials'),
      rpcCall<any>('settings.get', { key: 'fields' }).catch(() => ({}))
    ])
    setSuppliers(s); setPurchases(p); setMaterials(m); setFCfg(f?.purchase || {})
  }
  useEffect(() => { load() }, [])

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={`tab-btn ${tab === 'purchases' ? 'active' : ''}`} onClick={() => setTab('purchases')}>Purchase Invoices ({purchases.length})</button>
          <button className={`tab-btn ${tab === 'suppliers' ? 'active' : ''}`} onClick={() => setTab('suppliers')}>Suppliers & Outstanding ({suppliers.length})</button>
        </div>
        <div className="row">
          <button className="btn btn-sm btn-navy" onClick={() => setSupModal({ name: '', phone: '', gstin: '', address: '' })}><Plus size={14} /> Add Supplier</button>
          <button className="btn btn-sm btn-primary" onClick={() => {
            if (!suppliers.length || !materials.length) return toast('Add at least one supplier and raw material first', 'err')
            setPoModal({ supplierId: suppliers[0].id, supplierInvoiceNo: '', paidStr: '0', items: [{ materialId: materials[0].id, qty: 1, costStr: '0', taxRate: 5 }] })
          }}><Plus size={14} /> New Purchase Entry</button>
        </div>
      </div>

      {tab === 'purchases' ? (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>PO #</th><th>Date</th><th>Supplier</th><th>Supplier Bill</th><th className="r">Total</th><th className="r">Paid</th><th>Status</th></tr></thead>
            <tbody>
              {purchases.map((p) => (
                <tr key={p.id}><td><b>{p.purchase_no}</b></td><td>{p.date}</td><td>{p.supplierName}</td><td>{p.supplier_invoice_no || '-'}</td><td className="r"><b>{fmtMoney(p.total)}</b></td><td className="r">{fmtMoney(p.paid)}</td><td><span className="badge b-green">{p.status.toUpperCase()}</span></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Supplier</th><th>Phone</th><th>GSTIN</th><th className="r">Purchased</th><th className="r">Paid</th><th className="r">Outstanding</th><th>Actions</th></tr></thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td><b>{s.name}</b></td><td>{s.phone || '-'}</td><td>{s.gstin || '-'}</td>
                  <td className="r">{fmtMoney(s.totalPurchased)}</td><td className="r">{fmtMoney(s.totalPaid)}</td>
                  <td className="r"><b style={{ color: s.outstanding > 0 ? 'var(--red)' : 'var(--green)' }}>{fmtMoney(s.outstanding)}</b></td>
                  <td>
                    <div className="row">
                      <button className="btn btn-sm btn-green" onClick={() => setPayModal({ supplierId: s.id, name: s.name, amountStr: '', method: 'cash', reference: '' })}><IndianRupee size={13} /> Pay</button>
                      <button className="btn btn-sm" onClick={async () => setLedgerModal({ supplier: s, rows: await rpcCall('purchases.supplierLedger', { supplierId: s.id }) })}><BookOpen size={13} /> Ledger</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {supModal && (
        <Modal title="Add Supplier" onClose={() => setSupModal(null)}
          footer={<><button className="btn" onClick={() => setSupModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('purchases.saveSupplier', supModal); setSupModal(null); toast('Supplier saved', 'ok'); load() }}>Save</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Supplier Name *</label><input className="input" value={supModal.name} onChange={(e) => setSupModal({ ...supModal, name: e.target.value })} /></div>
            <div><label className="label">Phone</label><input className="input" value={supModal.phone} onChange={(e) => setSupModal({ ...supModal, phone: e.target.value })} /></div>
            <div><label className="label">GSTIN</label><input className="input" value={supModal.gstin} onChange={(e) => setSupModal({ ...supModal, gstin: e.target.value })} /></div>
            <div><label className="label">Address</label><input className="input" value={supModal.address} onChange={(e) => setSupModal({ ...supModal, address: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {poModal && (
        <Modal title="New Purchase Entry (Auto Stock-In)" wide onClose={() => setPoModal(null)}
          footer={<><button className="btn" onClick={() => setPoModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('purchases.create', {
              supplierId: Number(poModal.supplierId), supplierInvoiceNo: poModal.supplierInvoiceNo, paid: toPaise(poModal.paidStr),
              items: poModal.items.map((x: any) => ({ materialId: Number(x.materialId), qty: Number(x.qty), unitCost: toPaise(x.costStr), taxRate: Number(x.taxRate || 0) }))
            })
            setPoModal(null); toast('Purchase recorded & stock added', 'ok'); load()
          }}>Save Purchase</button></>}
        >
          <div className="grid grid-3">
            <div><label className="label">Supplier</label><select className="select" value={poModal.supplierId} onChange={(e) => setPoModal({ ...poModal, supplierId: e.target.value })}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            {fCfg.supplierInvoiceNo !== false && <div><label className="label">Supplier Invoice #</label><input className="input" value={poModal.supplierInvoiceNo} onChange={(e) => setPoModal({ ...poModal, supplierInvoiceNo: e.target.value })} /></div>}
            {fCfg.paidNow !== false && <div><label className="label">Paid Now (₹)</label><input className="input" type="number" step="0.01" value={poModal.paidStr} onChange={(e) => setPoModal({ ...poModal, paidStr: e.target.value })} /></div>}
          </div>
          <div className="between"><label className="label">Items</label><button className="btn btn-sm" onClick={() => setPoModal({ ...poModal, items: [...poModal.items, { materialId: materials[0].id, qty: 1, costStr: '0', taxRate: 5 }] })}>+ Item</button></div>
          {poModal.items.map((it: any, idx: number) => (
            <div key={idx} className={`grid ${fCfg.taxRate !== false ? 'grid-4' : 'grid-3'}`}>
              <select className="select" value={it.materialId} onChange={(e) => setPoModal({ ...poModal, items: poModal.items.map((x: any, i: number) => i === idx ? { ...x, materialId: e.target.value } : x) })}>{materials.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}</select>
              <input className="input" type="number" step="0.01" placeholder="Qty" value={it.qty} onChange={(e) => setPoModal({ ...poModal, items: poModal.items.map((x: any, i: number) => i === idx ? { ...x, qty: e.target.value } : x) })} />
              <input className="input" type="number" step="0.01" placeholder="Rate ₹" value={it.costStr} onChange={(e) => setPoModal({ ...poModal, items: poModal.items.map((x: any, i: number) => i === idx ? { ...x, costStr: e.target.value } : x) })} />
              {fCfg.taxRate !== false && <input className="input" type="number" placeholder="Tax %" value={it.taxRate} onChange={(e) => setPoModal({ ...poModal, items: poModal.items.map((x: any, i: number) => i === idx ? { ...x, taxRate: e.target.value } : x) })} />}
            </div>
          ))}
        </Modal>
      )}

      {payModal && (
        <Modal title={`Supplier Payment — ${payModal.name}`} onClose={() => setPayModal(null)}
          footer={<><button className="btn" onClick={() => setPayModal(null)}>Cancel</button><button className="btn btn-green" onClick={async () => {
            await rpcCall('purchases.paySupplier', { supplierId: payModal.supplierId, amount: toPaise(payModal.amountStr), method: payModal.method, reference: payModal.reference })
            setPayModal(null); toast('Payment recorded', 'ok'); load()
          }}>Record Payment</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Amount (₹)</label><input className="input" type="number" step="0.01" value={payModal.amountStr} onChange={(e) => setPayModal({ ...payModal, amountStr: e.target.value })} /></div>
            <div><label className="label">Method</label><select className="select" value={payModal.method} onChange={(e) => setPayModal({ ...payModal, method: e.target.value })}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank Transfer</option></select></div>
          </div>
          <div><label className="label">Reference</label><input className="input" value={payModal.reference} onChange={(e) => setPayModal({ ...payModal, reference: e.target.value })} /></div>
        </Modal>
      )}

      {ledgerModal && (
        <Modal title={`Supplier Ledger — ${ledgerModal.supplier.name}`} wide onClose={() => setLedgerModal(null)}>
          <table className="tbl">
            <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
            <tbody>{ledgerModal.rows.map((r, i) => <tr key={i}><td>{r.date}</td><td>{r.type}</td><td>{r.ref}</td><td className="r">{r.debit ? fmtMoney(r.debit) : '-'}</td><td className="r">{r.credit ? fmtMoney(r.credit) : '-'}</td></tr>)}</tbody>
          </table>
        </Modal>
      )}
    </div>
  )
}
