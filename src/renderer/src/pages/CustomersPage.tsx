import React, { useEffect, useState } from 'react'
import { Plus, Wallet, IndianRupee, History } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function CustomersPage() {
  const [customers, setCustomers] = useState<any[]>([])
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<any>(null)
  const [walletModal, setWalletModal] = useState<any>(null)
  const [dueModal, setDueModal] = useState<any>(null)
  const [histModal, setHistModal] = useState<any>(null)
  const [cf, setCf] = useState<any>({})
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [list, f] = await Promise.all([
      rpcCall<any[]>('customers.list', { search }),
      rpcCall<any>('settings.get', { key: 'fields' }).catch(() => ({}))
    ])
    setCustomers(list); setCf(f?.customer || {})
  }
  useEffect(() => { load() }, [search])

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <input className="input" style={{ maxWidth: 320 }} placeholder="Search customer name or mobile..." value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn btn-sm btn-primary" onClick={() => setModal({ name: '', phone: '', address: '', birthday: '', anniversary: '' })}><Plus size={14} /> Add Customer</button>
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Name</th><th>Mobile</th><th>Visits</th><th className="r">Total Spent</th><th className="r">Loyalty Pts</th><th className="r">Wallet</th><th className="r">Due</th><th>Actions</th></tr></thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b>{c.birthday ? <div style={{ fontSize: 11, color: 'var(--muted)' }}>Bday: {c.birthday}</div> : null}</td>
                <td>{c.phone || '-'}</td>
                <td>{c.visits}</td>
                <td className="r">{fmtMoney(c.total_spent)}</td>
                <td className="r"><span className="badge b-orange">{c.loyalty_points} pts</span></td>
                <td className="r"><b style={{ color: 'var(--green)' }}>{fmtMoney(c.wallet_balance)}</b></td>
                <td className="r"><b style={{ color: c.outstanding > 0 ? 'var(--red)' : 'inherit' }}>{fmtMoney(c.outstanding)}</b></td>
                <td>
                  <div className="row">
                    <button className="btn btn-sm" title="Recharge Wallet" onClick={() => setWalletModal({ customerId: c.id, name: c.name, amountStr: '' })}><Wallet size={13} /></button>
                    {c.outstanding > 0 && <button className="btn btn-sm btn-green" title="Settle Due" onClick={() => setDueModal({ customerId: c.id, name: c.name, amountStr: '' })}><IndianRupee size={13} /></button>}
                    <button className="btn btn-sm" title="History" onClick={async () => setHistModal(await rpcCall('customers.history', { customerId: c.id }))}><History size={13} /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title="Add / Edit Customer" onClose={() => setModal(null)}
          footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('customers.save', modal); setModal(null); toast('Customer saved', 'ok'); load() }}>Save</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Name *</label><input className="input" value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} /></div>
            {cf.phone !== false && <div><label className="label">Mobile</label><input className="input" value={modal.phone} onChange={(e) => setModal({ ...modal, phone: e.target.value })} /></div>}
            {cf.address !== false && <div style={{ gridColumn: '1/-1' }}><label className="label">Address</label><input className="input" value={modal.address} onChange={(e) => setModal({ ...modal, address: e.target.value })} /></div>}
            {cf.birthday !== false && <div><label className="label">Birthday</label><input className="input" type="date" value={modal.birthday} onChange={(e) => setModal({ ...modal, birthday: e.target.value })} /></div>}
            {cf.anniversary !== false && <div><label className="label">Anniversary</label><input className="input" type="date" value={modal.anniversary} onChange={(e) => setModal({ ...modal, anniversary: e.target.value })} /></div>}
          </div>
        </Modal>
      )}

      {walletModal && (
        <Modal title={`Wallet Recharge — ${walletModal.name}`} onClose={() => setWalletModal(null)}
          footer={<><button className="btn" onClick={() => setWalletModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('customers.adjustWallet', { customerId: walletModal.customerId, amount: toPaise(walletModal.amountStr) }); setWalletModal(null); toast('Wallet updated', 'ok'); load() }}>Add Balance</button></>}
        >
          <label className="label">Amount (₹)</label>
          <input className="input" type="number" step="0.01" autoFocus value={walletModal.amountStr} onChange={(e) => setWalletModal({ ...walletModal, amountStr: e.target.value })} />
        </Modal>
      )}

      {dueModal && (
        <Modal title={`Settle Customer Due — ${dueModal.name}`} onClose={() => setDueModal(null)}
          footer={<><button className="btn" onClick={() => setDueModal(null)}>Cancel</button><button className="btn btn-green" onClick={async () => { await rpcCall('customers.settleDue', { customerId: dueModal.customerId, amount: toPaise(dueModal.amountStr) }); setDueModal(null); toast('Due settled', 'ok'); load() }}>Receive Payment</button></>}
        >
          <label className="label">Amount Received (₹)</label>
          <input className="input" type="number" step="0.01" autoFocus value={dueModal.amountStr} onChange={(e) => setDueModal({ ...dueModal, amountStr: e.target.value })} />
        </Modal>
      )}

      {histModal && (
        <Modal title={`Customer History — ${histModal.customer?.name}`} wide onClose={() => setHistModal(null)}>
          <table className="tbl">
            <thead><tr><th>Invoice</th><th>Date</th><th className="r">Total</th><th>Status</th></tr></thead>
            <tbody>{histModal.invoices.map((i: any) => <tr key={i.id}><td>{i.invoice_no}</td><td>{i.business_date}</td><td className="r">{fmtMoney(i.grand_total)}</td><td>{i.status}</td></tr>)}</tbody>
          </table>
        </Modal>
      )}
    </div>
  )
}
