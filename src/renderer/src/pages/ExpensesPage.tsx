import React, { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function ExpensesPage() {
  const [tab, setTab] = useState<'expenses' | 'cash'>('expenses')
  const [cats, setCats] = useState<any[]>([])
  const [expenses, setExpenses] = useState<any[]>([])
  const [cashEntries, setCashEntries] = useState<any[]>([])
  const [expModal, setExpModal] = useState<any>(null)
  const [cashModal, setCashModal] = useState<any>(null)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [c, e, ce] = await Promise.all([rpcCall<any[]>('expenses.categories'), rpcCall<any[]>('expenses.list'), rpcCall<any[]>('cash.entries')])
    setCats(c); setExpenses(e); setCashEntries(ce)
  }
  useEffect(() => { load() }, [])

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={`tab-btn ${tab === 'expenses' ? 'active' : ''}`} onClick={() => setTab('expenses')}>Expenses ({expenses.length})</button>
          <button className={`tab-btn ${tab === 'cash' ? 'active' : ''}`} onClick={() => setTab('cash')}>Cash In / Cash Out / Petty Cash</button>
        </div>
        <div className="row">
          <button className="btn btn-sm btn-navy" onClick={() => setCashModal({ type: 'cash_in', amountStr: '', note: '' })}><Plus size={14} /> Cash Entry</button>
          <button className="btn btn-sm btn-primary" onClick={() => setExpModal({ categoryId: cats[0]?.id || '', amountStr: '', paymentMethod: 'cash', paidTo: '', description: '' })}><Plus size={14} /> Add Expense</button>
        </div>
      </div>

      {tab === 'expenses' ? (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Category</th><th>Paid To</th><th>Description</th><th>Mode</th><th className="r">Amount</th><th></th></tr></thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id}>
                  <td>{e.date}</td><td><b>{e.categoryName}</b></td><td>{e.paid_to || '-'}</td><td>{e.description || '-'}</td><td>{e.payment_method.toUpperCase()}</td>
                  <td className="r"><b>{fmtMoney(e.amount)}</b></td>
                  <td><button className="btn btn-sm btn-danger" onClick={async () => { await rpcCall('expenses.delete', { id: e.id }); load() }}><Trash2 size={13} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Type</th><th>Note</th><th>By</th><th className="r">Amount</th></tr></thead>
            <tbody>
              {cashEntries.map((c) => (
                <tr key={c.id}><td>{c.business_date}</td><td><span className={`badge ${c.type === 'cash_in' || c.type === 'opening' ? 'b-green' : 'b-red'}`}>{c.type.replace('_', ' ').toUpperCase()}</span></td><td>{c.note || '-'}</td><td>{c.userName || '-'}</td><td className="r"><b>{fmtMoney(c.amount)}</b></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {expModal && (
        <Modal title="Record Expense" onClose={() => setExpModal(null)}
          footer={<><button className="btn" onClick={() => setExpModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('expenses.save', { ...expModal, categoryId: Number(expModal.categoryId), amount: toPaise(expModal.amountStr) })
            setExpModal(null); toast('Expense saved', 'ok'); load()
          }}>Save Expense</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Category</label><select className="select" value={expModal.categoryId} onChange={(e) => setExpModal({ ...expModal, categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div><label className="label">Amount (₹) *</label><input className="input" type="number" step="0.01" value={expModal.amountStr} onChange={(e) => setExpModal({ ...expModal, amountStr: e.target.value })} /></div>
            <div><label className="label">Payment Mode</label><select className="select" value={expModal.paymentMethod} onChange={(e) => setExpModal({ ...expModal, paymentMethod: e.target.value })}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option></select></div>
            <div><label className="label">Paid To</label><input className="input" value={expModal.paidTo} onChange={(e) => setExpModal({ ...expModal, paidTo: e.target.value })} /></div>
            <div style={{ gridColumn: '1/-1' }}><label className="label">Description</label><input className="input" value={expModal.description} onChange={(e) => setExpModal({ ...expModal, description: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {cashModal && (
        <Modal title="Cash In / Cash Out / Petty Cash" onClose={() => setCashModal(null)}
          footer={<><button className="btn" onClick={() => setCashModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('cash.addEntry', { type: cashModal.type, amount: toPaise(cashModal.amountStr), note: cashModal.note })
            setCashModal(null); toast('Cash entry saved', 'ok'); load()
          }}>Save Entry</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Type</label><select className="select" value={cashModal.type} onChange={(e) => setCashModal({ ...cashModal, type: e.target.value })}><option value="cash_in">Cash In</option><option value="cash_out">Cash Out</option><option value="petty_cash">Petty Cash</option><option value="opening">Opening Balance</option></select></div>
            <div><label className="label">Amount (₹)</label><input className="input" type="number" step="0.01" value={cashModal.amountStr} onChange={(e) => setCashModal({ ...cashModal, amountStr: e.target.value })} /></div>
          </div>
          <div><label className="label">Note</label><input className="input" value={cashModal.note} onChange={(e) => setCashModal({ ...cashModal, note: e.target.value })} /></div>
        </Modal>
      )}
    </div>
  )
}
