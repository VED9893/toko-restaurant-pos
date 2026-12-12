import React, { useEffect, useRef, useState } from 'react'
import { Volume2, VolumeX, Printer, Clock, CheckCircle2, Flame, Utensils } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { useAppStore } from '../store/app'

function beep() {
  try {
    const ctx = new AudioContext()
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = 'sine'; o.frequency.value = 880
    g.gain.value = 0.15
    o.connect(g); g.connect(ctx.destination)
    o.start(); setTimeout(() => { o.stop(); ctx.close() }, 220)
  } catch { /* ignore */ }
}

function minsAgo(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000))
}

export function KdsPage() {
  const [depts, setDepts] = useState<any[]>([])
  const [deptId, setDeptId] = useState<number>(0)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [kots, setKots] = useState<any[]>([])
  const [sound, setSound] = useState(true)
  const [, setTick] = useState(0)
  const prevCount = useRef(0)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [d, list] = await Promise.all([
      rpcCall<any[]>('menu.departments'),
      rpcCall<any[]>('kds.list', { departmentId: deptId || undefined, status: statusFilter, includeServed: statusFilter === 'served' })
    ])
    setDepts(d)
    if (sound && list.filter((k) => k.status === 'pending').length > prevCount.current) beep()
    prevCount.current = list.filter((k) => k.status === 'pending').length
    setKots(list)
  }

  useEffect(() => {
    load()
    const off = window.toko.onEvent((e) => { if (e.type === 'kot.changed') load() })
    const t = setInterval(() => setTick((x) => x + 1), 15_000)
    return () => { off(); clearInterval(t) }
  }, [deptId, statusFilter])

  async function setStatus(kotId: number, status: string) {
    await rpcCall('kds.updateStatus', { kotId, status })
    load()
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="row-wrap">
          <button className={`btn btn-sm ${deptId === 0 ? 'btn-primary' : ''}`} onClick={() => setDeptId(0)}>All Departments</button>
          {depts.map((d) => (
            <button key={d.id} className={`btn btn-sm ${deptId === d.id ? 'btn-primary' : ''}`} onClick={() => setDeptId(d.id)}>
              {d.name}
            </button>
          ))}
        </div>
        <div className="row">
          {['all', 'pending', 'preparing', 'ready', 'served'].map((s) => (
            <button key={s} className={`btn btn-sm ${statusFilter === s ? 'btn-navy' : ''}`} onClick={() => setStatusFilter(s)}>
              {s.toUpperCase()}
            </button>
          ))}
          <button className="btn btn-sm" onClick={() => setSound(!sound)}>
            {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
        </div>
      </div>

      {kots.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 48, color: 'var(--muted)' }}>
          No active kitchen tickets in this queue.
        </div>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
          {kots.map((k) => {
            const mins = minsAgo(k.created_at)
            const headBg = k.kind === 'cancel' ? '#dc2626' : k.status === 'pending' ? '#f97316' : k.status === 'preparing' ? '#2563eb' : k.status === 'ready' ? '#16a34a' : '#475569'
            return (
              <div key={k.id} className="card col" style={{ padding: 0, overflow: 'hidden', borderWidth: 2, borderColor: headBg }}>
                <div style={{ background: headBg, color: '#fff', padding: '10px 12px' }} className="between">
                  <div>
                    <div style={{ fontWeight: 900, fontSize: 15 }}>{k.kot_no} • {k.department_name}</div>
                    <div style={{ fontSize: 12, opacity: 0.9 }}>
                      {k.table_label ? `Table ${k.table_label}` : k.order_type?.toUpperCase()} {k.waiter_name ? `• ${k.waiter_name}` : ''}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 4, fontWeight: 800 }}><Clock size={14} /> {mins}m</div>
                </div>
                <div style={{ padding: 12, flex: 1 }} className="col">
                  {k.kind === 'cancel' && <div className="badge b-red">{k.note}</div>}
                  {(k.items || []).map((it: any) => (
                    <div key={it.id} className="between" style={{ paddingBottom: 5, borderBottom: '1px dashed var(--border)' }}>
                      <div>
                        <b>{it.name}</b>{it.variantName ? ` (${it.variantName})` : ''}
                        {it.note && <div style={{ fontSize: 11.5, color: '#b45309' }}>* {it.note}</div>}
                      </div>
                      <span className="badge b-orange" style={{ fontSize: 13 }}>×{it.qty}</span>
                    </div>
                  ))}
                  {k.note && k.kind !== 'cancel' && <div style={{ fontSize: 12, color: 'var(--muted)' }}>Note: {k.note}</div>}
                </div>
                <div style={{ padding: 10, background: '#f8fafc', borderTop: '1px solid var(--border)' }} className="row">
                  {k.status === 'pending' && (
                    <button className="btn btn-sm btn-navy" style={{ flex: 1 }} onClick={() => setStatus(k.id, 'preparing')}><Flame size={14} /> Start Preparing</button>
                  )}
                  {k.status === 'preparing' && (
                    <button className="btn btn-sm btn-green" style={{ flex: 1 }} onClick={() => setStatus(k.id, 'ready')}><CheckCircle2 size={14} /> Mark Ready</button>
                  )}
                  {k.status === 'ready' && (
                    <button className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={() => setStatus(k.id, 'served')}><Utensils size={14} /> Mark Served</button>
                  )}
                  <button className="btn btn-sm" title="Reprint KOT" onClick={async () => { await rpcCall('kot.reprint', { kotId: k.id }); toast('KOT sent to printer', 'ok') }}><Printer size={14} /></button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
