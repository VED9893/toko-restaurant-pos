import React, { useEffect, useState } from 'react'
import {
  LayoutDashboard, ShoppingBag, Grid2X2, ChefHat, UtensilsCrossed, Receipt, QrCode,
  Boxes, Truck, Users, Bike, Wallet, UserCog, BarChart3, Settings,
  Maximize2, LogOut, Menu as MenuIcon, Bell
} from 'lucide-react'
import { useAppStore, type PageId } from './store/app'
import { rpcCall } from './lib/rpc'
import { SetupWizard, LoginScreen, ManagerOverrideModal } from './components/AuthScreens'
import { Modal } from './components/Modal'
import { DashboardPage } from './pages/DashboardPage'
import { PosPage } from './pages/PosPage'
import { TablesPage } from './pages/TablesPage'
import { KdsPage } from './pages/KdsPage'
import { MenuPage } from './pages/MenuPage'
import { BillingPage } from './pages/BillingPage'
import { QrOrderingPage } from './pages/QrOrderingPage'
import { InventoryPage } from './pages/InventoryPage'
import { PurchasesPage } from './pages/PurchasesPage'
import { CustomersPage } from './pages/CustomersPage'
import { DeliveryPage } from './pages/DeliveryPage'
import { ExpensesPage } from './pages/ExpensesPage'
import { StaffPage } from './pages/StaffPage'
import { ReportsPage } from './pages/ReportsPage'
import { SettingsPage } from './pages/SettingsPage'

function playOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    ;[880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + i * 0.14)
      gain.gain.setValueAtTime(0.001, now + i * 0.14)
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.14 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.24)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + i * 0.14)
      osc.stop(now + i * 0.14 + 0.26)
    })
    setTimeout(() => ctx.close().catch(() => {}), 700)
  } catch { /* ignore audio errors */ }
}

const NAV_ITEMS: { id: PageId; label: string; icon: React.ComponentType<{ size?: number | string }>; perm?: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' },
  { id: 'pos', label: 'POS Billing', icon: ShoppingBag, perm: 'pos.access' },
  { id: 'tables', label: 'Tables', icon: Grid2X2, perm: 'table.view' },
  { id: 'kds', label: 'Kitchen Display', icon: ChefHat, perm: 'kds.view' },
  { id: 'menu', label: 'Menu Master', icon: UtensilsCrossed, perm: 'menu.view' },
  { id: 'billing', label: 'Bills & Invoices', icon: Receipt, perm: 'pos.access' },
  { id: 'qr', label: 'QR Ordering', icon: QrCode, perm: 'pos.access' },
  { id: 'inventory', label: 'Inventory', icon: Boxes, perm: 'inventory.view' },
  { id: 'purchases', label: 'Purchases', icon: Truck, perm: 'purchase.view' },
  { id: 'customers', label: 'Customers', icon: Users, perm: 'customer.view' },
  { id: 'delivery', label: 'Delivery', icon: Bike, perm: 'delivery.view' },
  { id: 'expenses', label: 'Expenses', icon: Wallet, perm: 'expense.view' },
  { id: 'staff', label: 'Staff & Waiters', icon: UserCog, perm: 'staff.view' },
  { id: 'reports', label: 'Reports', icon: BarChart3, perm: 'reports.view' },
  { id: 'settings', label: 'Settings', icon: Settings, perm: 'settings.view' }
]

export function App() {
  const [boot, setBoot] = useState<{ ready: boolean; setupComplete: boolean; restaurantName: string }>({
    ready: false, setupComplete: false, restaurantName: 'TOKO Restaurant POS'
  })
  const [tableSystemEnabled, setTableSystemEnabled] = useState(true)
  const [notifs, setNotifs] = useState<any[]>([])
  const [notifOpen, setNotifOpen] = useState(false)
  const session = useAppStore((s) => s.session)
  const setSession = useAppStore((s) => s.setSession)
  const page = useAppStore((s) => s.page)
  const setPage = useAppStore((s) => s.setPage)
  const openPosOrder = useAppStore((s) => s.openPosOrder)
  const compactNav = useAppStore((s) => s.compactNav)
  const toggleNav = useAppStore((s) => s.toggleNav)
  const toasts = useAppStore((s) => s.toasts)

  function applyTheme(t: any) {
    if (!t) return
    const root = document.documentElement.style
    if (t.primary) { root.setProperty('--orange', t.primary); root.setProperty('--orange-hover', t.primary) }
    if (t.sidebar) root.setProperty('--navy', t.sidebar)
    if (t.summaryBg) root.setProperty('--summary-bg', t.summaryBg)
    if (t.pageBg) root.setProperty('--bg', t.pageBg)
  }

  async function loadPosMode() {
    try {
      const [p, th] = await Promise.all([
        rpcCall<any>('settings.get', { key: 'pos' }),
        rpcCall<any>('settings.get', { key: 'theme' })
      ])
      const on = p?.tableSystemEnabled !== false
      setTableSystemEnabled(on)
      if (!on && useAppStore.getState().page === 'tables') setPage('pos')
      applyTheme(th)
    } catch { /* ignore before login */ }
  }

  async function loadNotifs() {
    try {
      const list = await rpcCall<any[]>('notifications.list', { limit: 30 })
      setNotifs(list || [])
    } catch { /* ignore before login */ }
  }

  async function checkBoot() {
    const st = await rpcCall<any>('setup.status')
    setBoot({ ready: true, setupComplete: st.setupComplete, restaurantName: st.profile?.name || 'TOKO Restaurant POS' })
    const saved = localStorage.getItem('toko_token')
    if (st.setupComplete && saved) {
      try {
        const me = await rpcCall<any>('auth.me')
        setSession(me)
      } catch {
        setSession(null)
      }
    }
  }

  useEffect(() => {
    checkBoot()
    const off = window.toko.onEvent((e) => {
      if (e.type === 'settings.changed') loadPosMode()
      if (e.type === 'orders.changed') {
        loadNotifs()
        const p = e.payload as any
        if (p?.isNew && p?.tableLabel) {
          playOrderChime()
          useAppStore.getState().toast(
            p.qr ? `🔔 New QR Order — Table ${p.tableLabel}!` : `🔔 New Order — Table ${p.tableLabel}!`,
            'ok'
          )
        }
      }
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') { e.preventDefault(); setPage('pos') }
      else if (e.key === 'F2') { e.preventDefault(); setPage('tables') }
      else if (e.key === 'F3') { e.preventDefault(); setPage('kds') }
      else if (e.key === 'F11') { e.preventDefault(); window.toko.window.toggleFullscreen() }
    }
    window.addEventListener('keydown', onKey)
    return () => { off(); window.removeEventListener('keydown', onKey) }
  }, [])

  useEffect(() => {
    if (session) {
      loadPosMode()
      loadNotifs()
    }
  }, [session])

  if (!boot.ready) return <div style={{ height: '100vh', display: 'grid', placeItems: 'center', background: '#0f172a', color: '#fff', fontSize: 18, fontWeight: 700 }}>Starting TOKO Restaurant POS...</div>
  if (!boot.setupComplete) return <><SetupWizard onDone={checkBoot} /><ToastLayer toasts={toasts} /></>
  if (!session) return <><LoginScreen restaurantName={boot.restaurantName} /><ToastLayer toasts={toasts} /></>

  const perms = new Set(session.user.permissions)
  const visibleNav = NAV_ITEMS.filter((n) => (!n.perm || perms.has(n.perm as any)) && (tableSystemEnabled || n.id !== 'tables'))
  const unreadCount = notifs.filter((n) => !n.isRead).length

  return (
    <div className="app-shell">
      <aside className={`sidebar ${compactNav ? 'compact' : ''}`}>
        <div className="brand">
          <img src="./logo.png" alt="TOKO" className="brand-logo" style={{ objectFit: 'cover', padding: 0 }} />
          {!compactNav && (
            <div style={{ minWidth: 0 }}>
              <div className="brand-name">TOKO POS</div>
              <div className="brand-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{boot.restaurantName}</div>
            </div>
          )}
        </div>
        <nav className="nav-list">
          {visibleNav.map((n) => {
            const Icon = n.icon
            return (
              <button key={n.id} className={`nav-item ${page === n.id ? 'active' : ''}`} onClick={() => setPage(n.id)} title={n.label}>
                <Icon size={18} />
                {!compactNav && <span>{n.label}</span>}
              </button>
            )
          })}
        </nav>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="row">
            <button className="btn btn-sm" onClick={toggleNav} title="Toggle Sidebar"><MenuIcon size={16} /></button>
            <b style={{ fontSize: 16, color: 'var(--navy)' }}>{NAV_ITEMS.find((n) => n.id === page)?.label}</b>
            <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>F1 POS • F2 Tables • F3 KDS • F11 Fullscreen</span>
          </div>
          <div className="row">
            <button
              className="btn btn-sm"
              style={{ position: 'relative', background: unreadCount > 0 ? '#fef2f2' : undefined, borderColor: unreadCount > 0 ? '#dc2626' : undefined, color: unreadCount > 0 ? '#dc2626' : undefined }}
              onClick={() => { loadNotifs(); setNotifOpen(true) }}
              title="Table Order Notifications"
            >
              <Bell size={15} />
              {unreadCount > 0 && (
                <span style={{
                  position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, padding: '0 4px',
                  borderRadius: 999, background: '#dc2626', color: '#fff', fontSize: 10.5, fontWeight: 800,
                  display: 'grid', placeItems: 'center', boxShadow: '0 2px 6px rgba(220,38,38,.4)'
                }}>
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
            <span className="badge b-orange">{session.user.name} ({session.user.roleName})</span>
            {session.counter && <span className="badge b-gray">{session.counter.name}</span>}
            <button className="btn btn-sm" onClick={() => window.toko.window.toggleFullscreen()} title="Toggle Fullscreen (F11)"><Maximize2 size={14} /></button>
            <button className="btn btn-sm btn-navy" onClick={async () => { await rpcCall('auth.logout'); setSession(null) }}><LogOut size={14} /> Logout</button>
          </div>
        </header>

        <main className={`page-body ${page === 'pos' ? 'flush' : ''}`}>
          {page === 'dashboard' && <DashboardPage />}
          {page === 'pos' && <PosPage />}
          {page === 'tables' && <TablesPage />}
          {page === 'kds' && <KdsPage />}
          {page === 'menu' && <MenuPage />}
          {page === 'billing' && <BillingPage />}
          {page === 'qr' && <QrOrderingPage />}
          {page === 'inventory' && <InventoryPage />}
          {page === 'purchases' && <PurchasesPage />}
          {page === 'customers' && <CustomersPage />}
          {page === 'delivery' && <DeliveryPage />}
          {page === 'expenses' && <ExpensesPage />}
          {page === 'staff' && <StaffPage />}
          {page === 'reports' && <ReportsPage />}
          {page === 'settings' && <SettingsPage />}
        </main>
      </div>

      {notifOpen && (
        <Modal
          title={`Notifications (${unreadCount} unread)`}
          onClose={() => setNotifOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setNotifOpen(false)}>Close</button>
              <button className="btn btn-primary" onClick={async () => { await rpcCall('notifications.markRead'); await loadNotifs() }}>
                Mark All Read
              </button>
            </>
          }
        >
          {notifs.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>No notifications yet.</div>
          ) : (
            <div className="col" style={{ gap: 8, maxHeight: '55vh', overflow: 'auto' }}>
              {notifs.map((n) => (
                <div
                  key={n.id}
                  className="row-between"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: `1px solid ${n.isRead ? 'var(--border)' : '#fca5a5'}`,
                    background: n.isRead ? '#fff' : '#fef2f2',
                    gap: 10
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: n.isRead ? 'var(--navy)' : '#991b1b' }}>
                      {!n.isRead && <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 99, background: '#dc2626', marginRight: 6 }} />}
                      {n.title}
                    </div>
                    {n.body && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{n.body}</div>}
                    <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 3 }}>{String(n.createdAt || '').replace('T', ' ').slice(0, 19)}</div>
                  </div>
                  <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                    {n.refType === 'order' && n.refId && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={async () => {
                          await rpcCall('notifications.markRead', { id: n.id })
                          await loadNotifs()
                          setNotifOpen(false)
                          openPosOrder(Number(n.refId))
                        }}
                      >
                        Open Order
                      </button>
                    )}
                    {!n.isRead && (
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          await rpcCall('notifications.markRead', { id: n.id })
                          await loadNotifs()
                        }}
                      >
                        Read
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      <ManagerOverrideModal />
      <ToastLayer toasts={toasts} />
    </div>
  )
}

function ToastLayer({ toasts }: { toasts: { id: number; text: string; kind: string }[] }) {
  return (
    <div className="toast-wrap">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
    </div>
  )
}
