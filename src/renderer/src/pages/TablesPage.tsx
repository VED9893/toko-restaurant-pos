import React, { useEffect, useState } from 'react'
import { Plus, Trash2, Clock, ArrowRightLeft, GitMerge, History, Bookmark, Edit3 } from 'lucide-react'
import { rpcCall, can } from '../lib/rpc'
import { fmtMoney } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

function elapsed(iso: string | null): string {
  if (!iso) return ''
  const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000))
  const h = Math.floor(mins / 60)
  return h > 0 ? `${h}h ${mins % 60}m` : `${mins}m`
}

export function TablesPage() {
  const [floors, setFloors] = useState<any[]>([])
  const [tables, setTables] = useState<any[]>([])
  const [floorId, setFloorId] = useState<number>(0)
  const [floorModal, setFloorModal] = useState<any>(null)
  const [tableModal, setTableModal] = useState<any>(null)
  const [reserveModal, setReserveModal] = useState<any>(null)
  const [actionModal, setActionModal] = useState<{ kind: 'change' | 'merge'; table: any } | null>(null)
  const [targetTableId, setTargetTableId] = useState<number>(0)
  const [historyModal, setHistoryModal] = useState<{ table: any; rows: any[] } | null>(null)
  const [, setTick] = useState(0)

  const openPosOrder = useAppStore((s) => s.openPosOrder)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [fl, tb] = await Promise.all([rpcCall<any[]>('floors.list'), rpcCall<any[]>('tables.list')])
    setFloors(fl)
    setTables(tb)
  }

  useEffect(() => {
    load()
    const off = window.toko.onEvent((e) => { if (e.type === 'tables.changed' || e.type === 'orders.changed') load() })
    const t = setInterval(() => setTick((x) => x + 1), 30_000)
    return () => { off(); clearInterval(t) }
  }, [])

  const visible = floorId ? tables.filter((t) => t.floorId === floorId) : tables

  async function openTable(t: any) {
    if (t.orderId) {
      openPosOrder(t.orderId, t.id)
    } else {
      const ord = await rpcCall<any>('orders.create', { orderType: 'dine_in', tableId: t.id })
      openPosOrder(ord.id, t.id)
    }
  }

  async function openHistory(t: any) {
    const rows = await rpcCall<any[]>('tables.history', { tableId: t.id })
    setHistoryModal({ table: t, rows })
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="row-wrap">
          <button className={`btn btn-sm ${floorId === 0 ? 'btn-primary' : ''}`} onClick={() => setFloorId(0)}>All Floors ({tables.length})</button>
          {floors.map((f) => (
            <button key={f.id} className={`btn btn-sm ${floorId === f.id ? 'btn-primary' : ''}`} onClick={() => setFloorId(f.id)}>
              {f.name}
            </button>
          ))}
        </div>
        {can('table.manage') && (
          <div className="row">
            <button className="btn btn-sm btn-navy" onClick={() => setFloorModal({ name: '', sort: floors.length })}><Plus size={14} /> Add Floor</button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => {
                if (!floors.length) { toast('Create a floor first', 'err'); return }
                setTableModal({ floorId: floorId || floors[0].id, number: `T${tables.length + 1}`, name: '', capacity: 4 })
              }}
            >
              <Plus size={14} /> Add Table
            </button>
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40, color: 'var(--muted)' }}>
          No tables created yet. Click <b>Add Floor</b> and <b>Add Table</b> to set up your restaurant layout.
        </div>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
          {visible.map((t) => {
            const bg = t.status === 'occupied' ? '#fef2f2' : t.status === 'reserved' ? '#eff6ff' : '#f0fdf4'
            const border = t.status === 'occupied' ? '#dc2626' : t.status === 'reserved' ? '#3b82f6' : '#22c55e'
            return (
              <div key={t.id} className="card col" style={{ background: bg, borderColor: border, borderWidth: 2, gap: 8 }}>
                <div className="between">
                  <div>
                    <div style={{ fontSize: 18, fontWeight: 900, color: t.status === 'occupied' ? '#991b1b' : 'var(--navy)' }}>{t.number} {t.name ? `· ${t.name}` : ''}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{t.floorName} • {t.capacity} seats</div>
                  </div>
                  <span className={`badge ${t.status === 'occupied' ? 'b-red' : t.status === 'reserved' ? 'b-blue' : 'b-green'}`}>
                    {t.status.toUpperCase()}
                  </span>
                </div>

                {t.status === 'occupied' && (
                  <div style={{ fontSize: 12.5, background: '#fff', padding: 8, borderRadius: 8, border: '1px solid #fca5a5' }}>
                    <div className="between"><b>{t.orderNo}</b><span className="row" style={{ gap: 3 }}><Clock size={12} /> {elapsed(t.openedAt)}</span></div>
                    <div className="between" style={{ marginTop: 4 }}>
                      <span>{t.itemCount} items {t.waiterName ? `• ${t.waiterName}` : ''}</span>
                      <b style={{ color: '#dc2626' }}>{fmtMoney(t.runningSubtotal)}</b>
                    </div>
                    {!!t.billRequested && <div className="badge b-red" style={{ marginTop: 4 }}>Bill Requested</div>}
                    {!!t.qrPending && <div className="badge b-blue" style={{ marginTop: 4 }}>New QR Order</div>}
                  </div>
                )}

                {t.status === 'reserved' && (
                  <div style={{ fontSize: 12, color: '#1e40af' }}>Reserved for: <b>{t.reservedFor}</b> {t.reservedPhone || ''}</div>
                )}

                <div className="row-wrap" style={{ marginTop: 'auto' }}>
                  <button className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={() => openTable(t)}>
                    {t.status === 'occupied' ? 'Open Order' : 'Start Order'}
                  </button>
                  {t.status === 'occupied' && can('table.transfer') && (
                    <>
                      <button className="btn btn-sm" title="Change / Transfer Table" onClick={() => { setTargetTableId(0); setActionModal({ kind: 'change', table: t }) }}><ArrowRightLeft size={13} /></button>
                      <button className="btn btn-sm" title="Merge Table" onClick={() => { setTargetTableId(0); setActionModal({ kind: 'merge', table: t }) }}><GitMerge size={13} /></button>
                    </>
                  )}
                  {t.status !== 'occupied' && (
                    <button
                      className="btn btn-sm"
                      title={t.status === 'reserved' ? 'Cancel Reservation' : 'Reserve Table'}
                      onClick={() => t.status === 'reserved'
                        ? rpcCall('tables.setReserved', { id: t.id, reserved: false }).then(load)
                        : setReserveModal({ id: t.id, number: t.number, reservedFor: '', reservedPhone: '' })
                      }
                    >
                      <Bookmark size={13} />
                    </button>
                  )}
                  <button className="btn btn-sm" title="Order History" onClick={() => openHistory(t)}><History size={13} /></button>
                  {can('table.manage') && (
                    <button className="btn btn-sm" title="Edit Table" onClick={() => setTableModal({ id: t.id, floorId: t.floorId, number: t.number, name: t.name || '', capacity: t.capacity })}><Edit3 size={13} /></button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {floorModal && (
        <Modal
          title="Add Floor"
          onClose={() => setFloorModal(null)}
          footer={<><button className="btn" onClick={() => setFloorModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('floors.save', floorModal); setFloorModal(null); load() }}>Save Floor</button></>}
        >
          <div><label className="label">Floor Name</label><input className="input" autoFocus value={floorModal.name} onChange={(e) => setFloorModal({ ...floorModal, name: e.target.value })} placeholder="e.g. Ground Floor, AC Hall, Rooftop" /></div>
        </Modal>
      )}

      {tableModal && (
        <Modal
          title={tableModal.id ? 'Edit Table' : 'Add Table'}
          onClose={() => setTableModal(null)}
          footer={
            <>
              {tableModal.id && <button className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={async () => { await rpcCall('tables.delete', { id: tableModal.id }); setTableModal(null); load() }}><Trash2 size={14} /> Delete</button>}
              <button className="btn" onClick={() => setTableModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={async () => { await rpcCall('tables.save', tableModal); setTableModal(null); load() }}>Save Table</button>
            </>
          }
        >
          <div className="grid grid-2">
            <div>
              <label className="label">Floor</label>
              <select className="select" value={tableModal.floorId} onChange={(e) => setTableModal({ ...tableModal, floorId: Number(e.target.value) })}>
                {floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
            <div><label className="label">Table Number *</label><input className="input" value={tableModal.number} onChange={(e) => setTableModal({ ...tableModal, number: e.target.value })} /></div>
            <div><label className="label">Custom Name</label><input className="input" value={tableModal.name} onChange={(e) => setTableModal({ ...tableModal, name: e.target.value })} placeholder="Window Booth, VIP..." /></div>
            <div>
              <label className="label">Capacity (Seats)</label>
              <select className="select" value={tableModal.capacity} onChange={(e) => setTableModal({ ...tableModal, capacity: Number(e.target.value) })}>
                {[2, 4, 6, 8, 10, 12].map((c) => <option key={c} value={c}>{c} Seats</option>)}
              </select>
            </div>
          </div>
        </Modal>
      )}

      {reserveModal && (
        <Modal
          title={`Reserve Table ${reserveModal.number}`}
          onClose={() => setReserveModal(null)}
          footer={<><button className="btn" onClick={() => setReserveModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('tables.setReserved', { ...reserveModal, reserved: true }); setReserveModal(null); load() }}>Confirm Reservation</button></>}
        >
          <div><label className="label">Guest Name</label><input className="input" autoFocus value={reserveModal.reservedFor} onChange={(e) => setReserveModal({ ...reserveModal, reservedFor: e.target.value })} /></div>
          <div><label className="label">Phone</label><input className="input" value={reserveModal.reservedPhone} onChange={(e) => setReserveModal({ ...reserveModal, reservedPhone: e.target.value })} /></div>
        </Modal>
      )}

      {actionModal && (
        <Modal
          title={actionModal.kind === 'change' ? `Transfer Table ${actionModal.table.number} to Another Table` : `Merge Table ${actionModal.table.number} with Another Table`}
          onClose={() => setActionModal(null)}
          footer={
            <>
              <button className="btn" onClick={() => setActionModal(null)}>Cancel</button>
              <button
                className="btn btn-primary"
                disabled={!targetTableId}
                onClick={async () => {
                  if (actionModal.kind === 'change') await rpcCall('orders.changeTable', { orderId: actionModal.table.orderId, targetTableId })
                  else await rpcCall('orders.mergeTables', { sourceOrderId: actionModal.table.orderId, targetTableId })
                  toast('Table updated', 'ok')
                  setActionModal(null)
                  load()
                }}
              >
                Confirm
              </button>
            </>
          }
        >
          <label className="label">Select Target Table</label>
          <select className="select" value={targetTableId} onChange={(e) => setTargetTableId(Number(e.target.value))}>
            <option value={0}>-- Choose Table --</option>
            {tables
              .filter((t) => t.id !== actionModal.table.id && (actionModal.kind === 'merge' || t.status !== 'occupied'))
              .map((t) => <option key={t.id} value={t.id}>{t.floorName} — {t.number} ({t.status})</option>)}
          </select>
        </Modal>
      )}

      {historyModal && (
        <Modal title={`Order History — Table ${historyModal.table.number}`} wide onClose={() => setHistoryModal(null)}>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Order</th><th>Opened</th><th>Waiter</th><th>Status</th><th>Invoices</th><th className="r">Total</th></tr></thead>
              <tbody>
                {historyModal.rows.map((r) => (
                  <tr key={r.id}><td>{r.orderNo}</td><td>{new Date(r.openedAt).toLocaleString('en-IN')}</td><td>{r.waiterName || '-'}</td><td>{r.status}</td><td>{r.invoiceNos || '-'}</td><td className="r">{fmtMoney(r.totalBilled)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  )
}
