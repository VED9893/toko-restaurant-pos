import React, { useEffect, useState } from 'react'
import { Plus, Bike, CheckCircle } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function DeliveryPage() {
  const [deliveries, setDeliveries] = useState<any[]>([])
  const [boys, setBoys] = useState<any[]>([])
  const [status, setStatus] = useState('all')
  const [boyModal, setBoyModal] = useState<any>(null)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [d, b] = await Promise.all([rpcCall<any[]>('delivery.list', { status }), rpcCall<any[]>('delivery.boys')])
    setDeliveries(d); setBoys(b)
  }
  useEffect(() => { load() }, [status])

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="row">
          {['all', 'new', 'assigned', 'out_for_delivery', 'delivered'].map((s) => (
            <button key={s} className={`btn btn-sm ${status === s ? 'btn-primary' : ''}`} onClick={() => setStatus(s)}>{s.replace(/_/g, ' ').toUpperCase()}</button>
          ))}
        </div>
        <button className="btn btn-sm btn-primary" onClick={() => setBoyModal({ name: '', phone: '', vehicle: '' })}><Plus size={14} /> Add Delivery Boy</button>
      </div>

      <div className="grid grid-4">
        {boys.map((b) => (
          <div key={b.id} className="card row">
            <Bike size={22} color="#f97316" />
            <div><b>{b.name}</b><div style={{ fontSize: 12, color: 'var(--muted)' }}>{b.phone || ''} • Active: {b.activeCount} • Done: {b.deliveredCount}</div></div>
          </div>
        ))}
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Order</th><th>Customer & Address</th><th className="r">Bill / COD</th><th>Delivery Boy</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {deliveries.map((d) => (
              <tr key={d.id}>
                <td><b>{d.orderNo}</b><div style={{ fontSize: 11, color: 'var(--muted)' }}>{d.invoiceNo || 'Not billed'}</div></td>
                <td><b>{d.customer_name}</b> ({d.phone})<div style={{ fontSize: 12, color: 'var(--muted)' }}>{d.address}</div></td>
                <td className="r"><b>{fmtMoney(d.grandTotal || 0)}</b><div style={{ fontSize: 11 }}>{d.payment_mode.toUpperCase()}</div></td>
                <td>
                  <select className="select" style={{ padding: '4px 8px', fontSize: 12 }} value={d.delivery_boy_id || ''} onChange={async (e) => {
                    if (!e.target.value) return
                    await rpcCall('delivery.assign', { deliveryId: d.id, deliveryBoyId: Number(e.target.value) })
                    toast('Delivery boy assigned', 'ok'); load()
                  }}>
                    <option value="">-- Assign --</option>
                    {boys.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </td>
                <td><span className={`badge ${d.status === 'delivered' ? 'b-green' : 'b-orange'}`}>{d.status.replace(/_/g, ' ').toUpperCase()}</span></td>
                <td>
                  {d.status === 'assigned' && <button className="btn btn-sm btn-navy" onClick={async () => { await rpcCall('delivery.updateStatus', { deliveryId: d.id, status: 'out_for_delivery' }); load() }}>Dispatch</button>}
                  {d.status === 'out_for_delivery' && <button className="btn btn-sm btn-green" onClick={async () => { await rpcCall('delivery.updateStatus', { deliveryId: d.id, status: 'delivered', codCollected: d.cod_amount }); load() }}><CheckCircle size={13} /> Delivered</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {boyModal && (
        <Modal title="Add Delivery Boy" onClose={() => setBoyModal(null)}
          footer={<><button className="btn" onClick={() => setBoyModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('delivery.saveBoy', boyModal); setBoyModal(null); toast('Delivery boy added', 'ok'); load() }}>Save</button></>}
        >
          <div><label className="label">Name *</label><input className="input" value={boyModal.name} onChange={(e) => setBoyModal({ ...boyModal, name: e.target.value })} /></div>
          <div><label className="label">Phone</label><input className="input" value={boyModal.phone} onChange={(e) => setBoyModal({ ...boyModal, phone: e.target.value })} /></div>
          <div><label className="label">Vehicle No.</label><input className="input" value={boyModal.vehicle} onChange={(e) => setBoyModal({ ...boyModal, vehicle: e.target.value })} /></div>
        </Modal>
      )}
    </div>
  )
}
