import React, { useEffect, useState } from 'react'
import { Lock, KeyRound, UtensilsCrossed } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { useAppStore } from '../store/app'
import { Modal } from './Modal'

export function SetupWizard({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [gstin, setGstin] = useState('')
  const [gstEnabled, setGstEnabled] = useState(true)
  const [adminName, setAdminName] = useState('Administrator')
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('1234')
  const [busy, setBusy] = useState(false)
  const toast = useAppStore((s) => s.toast)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await rpcCall('setup.complete', {
        profile: { name, phone, address, gstin },
        tax: { gstEnabled },
        admin: { name: adminName, username, password, pin: pin || undefined }
      })
      toast('TOKO Restaurant POS is ready!', 'ok')
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #7c2d12 100%)', display: 'grid', placeItems: 'center', padding: 20 }}>
      <form className="card" style={{ width: '100%', maxWidth: 560, padding: 26 }} onSubmit={submit}>
        <div className="row" style={{ marginBottom: 16 }}>
          <img src="./logo.png" alt="TOKO" className="brand-logo" style={{ width: 48, height: 48, objectFit: 'cover' }} />
          <div>
            <div style={{ fontSize: 22, fontWeight: 900, color: 'var(--navy)' }}>TOKO Restaurant POS</div>
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>First-time Restaurant & Admin Setup (100% Offline)</div>
          </div>
        </div>
        <div className="grid grid-2">
          <div><label className="label">Restaurant Name *</label><input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spice Garden Kitchen" /></div>
          <div><label className="label">Phone</label><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" /></div>
          <div style={{ gridColumn: '1/-1' }}><label className="label">Address</label><input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Shop No, Street, City" /></div>
          <div><label className="label">GSTIN (optional)</label><input className="input" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="22AAAAA0000A1Z5" /></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 20 }}>
            <input type="checkbox" id="gstChk" checked={gstEnabled} onChange={(e) => setGstEnabled(e.target.checked)} />
            <label htmlFor="gstChk" style={{ fontSize: 13, fontWeight: 600 }}>Enable GST Billing</label>
          </div>
        </div>
        <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '16px 0' }} />
        <div className="grid grid-2">
          <div><label className="label">Admin Name *</label><input className="input" required value={adminName} onChange={(e) => setAdminName(e.target.value)} /></div>
          <div><label className="label">Admin Username *</label><input className="input" required value={username} onChange={(e) => setUsername(e.target.value)} /></div>
          <div><label className="label">Password (min 6 chars) *</label><input className="input" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <div><label className="label">Quick Login PIN (4-6 digits)</label><input className="input" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="1234" /></div>
        </div>
        <button className="btn btn-primary btn-lg" style={{ width: '100%', marginTop: 18 }} disabled={busy}>
          <UtensilsCrossed size={18} /> {busy ? 'Setting up...' : 'Complete Setup & Launch TOKO POS'}
        </button>
      </form>
    </div>
  )
}

export function LoginScreen({ restaurantName }: { restaurantName: string }) {
  const [mode, setMode] = useState<'pin' | 'password'>('pin')
  const [pin, setPin] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [counters, setCounters] = useState<{ id: number; name: string }[]>([])
  const [counterId, setCounterId] = useState<number>(1)
  const [busy, setBusy] = useState(false)
  const setSession = useAppStore((s) => s.setSession)
  const toast = useAppStore((s) => s.toast)

  useEffect(() => {
    rpcCall<{ id: number; name: string }[]>('auth.counters').then((list) => {
      setCounters(list)
      if (list[0]) setCounterId(list[0].id)
    }).catch(() => undefined)
  }, [])

  async function doPinLogin(p: string) {
    if (p.length < 4) return
    setBusy(true)
    try {
      const s = await rpcCall('auth.loginPin', { pin: p, counterId })
      setSession(s)
      toast(`Welcome, ${s.user.name}`, 'ok')
    } catch {
      setPin('')
    } finally {
      setBusy(false)
    }
  }

  async function doPasswordLogin(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const s = await rpcCall('auth.login', { username, password, counterId })
      setSession(s)
      toast(`Welcome, ${s.user.name}`, 'ok')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #7c2d12 100%)', display: 'grid', placeItems: 'center', padding: 20 }}>
      <div className="card" style={{ width: '100%', maxWidth: 400, padding: 24 }}>
        <div className="row" style={{ marginBottom: 14 }}>
          <img src="./logo.png" alt="TOKO" className="brand-logo" style={{ width: 46, height: 46, objectFit: 'cover' }} />
          <div>
            <div style={{ fontWeight: 900, fontSize: 19, color: 'var(--navy)' }}>TOKO POS</div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>{restaurantName}</div>
          </div>
        </div>

        {counters.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <label className="label">Billing Counter</label>
            <select className="select" value={counterId} onChange={(e) => setCounterId(Number(e.target.value))}>
              {counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}

        <div className="tabs" style={{ marginBottom: 14 }}>
          <button className={`tab-btn ${mode === 'pin' ? 'active' : ''}`} onClick={() => setMode('pin')}><KeyRound size={14} /> Touch PIN</button>
          <button className={`tab-btn ${mode === 'password' ? 'active' : ''}`} onClick={() => setMode('password')}><Lock size={14} /> Username & Password</button>
        </div>

        {mode === 'pin' ? (
          <div className="col">
            <input
              className="input"
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 4–6 digit PIN"
              style={{ textAlign: 'center', fontSize: 22, letterSpacing: 8, fontWeight: 800 }}
              onKeyDown={(e) => { if (e.key === 'Enter') doPinLogin(pin) }}
            />
            <div className="grid grid-3" style={{ gap: 8 }}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Go'].map((k) => (
                <button
                  key={k}
                  type="button"
                  disabled={busy}
                  className={`btn btn-lg ${k === 'Go' ? 'btn-primary' : k === 'Clear' ? 'btn-navy' : ''}`}
                  style={{ fontSize: 18, fontWeight: 800 }}
                  onClick={() => {
                    if (k === 'Clear') setPin('')
                    else if (k === 'Go') doPinLogin(pin)
                    else setPin((p) => (p.length < 6 ? p + k : p))
                  }}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <form className="col" onSubmit={doPasswordLogin}>
            <div><label className="label">Username</label><input className="input" required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} /></div>
            <div><label className="label">Password</label><input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            <button className="btn btn-primary btn-lg" disabled={busy} style={{ marginTop: 6 }}>{busy ? 'Signing in...' : 'Sign In'}</button>
          </form>
        )}
      </div>
    </div>
  )
}

export function ManagerOverrideModal() {
  const prompt = useAppStore((s) => s.overridePrompt)
  const resolve = useAppStore((s) => s.resolveOverride)
  const [pin, setPin] = useState('')
  if (!prompt) return null
  return (
    <Modal
      title="Manager Authorization Required"
      onClose={() => { setPin(''); resolve(null) }}
      footer={
        <>
          <button className="btn" onClick={() => { setPin(''); resolve(null) }}>Cancel</button>
          <button className="btn btn-primary" onClick={() => { const p = pin; setPin(''); resolve({ pin: p }) }}>Authorize</button>
        </>
      }
    >
      <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>
        Permission required: <b>{prompt.permission}</b>. Enter Manager / Admin PIN to approve:
      </div>
      <input
        className="input"
        type="password"
        autoFocus
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder="Enter Manager PIN"
        style={{ textAlign: 'center', fontSize: 22, letterSpacing: 8, fontWeight: 800 }}
        onKeyDown={(e) => { if (e.key === 'Enter') { const p = pin; setPin(''); resolve({ pin: p }) } }}
      />
    </Modal>
  )
}
