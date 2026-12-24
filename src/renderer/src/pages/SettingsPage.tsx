import React, { useEffect, useState } from 'react'
import {
  Save, Printer, Database, RefreshCw, Plus, Monitor, Download,
  Store, Percent, Receipt, Gift, ChefHat, Layers, QrCode, Cpu,
  Usb, Bluetooth, Wifi, Network, Palette, Eye
} from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { toPaise, toRupees } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

type SettingsSection =
  | 'profile'
  | 'pos'
  | 'theme'
  | 'fields'
  | 'tax'
  | 'invoice'
  | 'discount'
  | 'printers'
  | 'kitchen'
  | 'counters'
  | 'qr'
  | 'backup'
  | 'system'

const MENU_SECTIONS: { id: SettingsSection; label: string; icon: React.ComponentType<{ size?: number | string }> }[] = [
  { id: 'profile', label: 'Restaurant Profile', icon: Store },
  { id: 'pos', label: 'POS & Table System', icon: Layers },
  { id: 'theme', label: 'Color Theme', icon: Palette },
  { id: 'fields', label: 'Customize Form Fields', icon: Layers },
  { id: 'tax', label: 'Tax & GST Settings', icon: Percent },
  { id: 'invoice', label: 'Invoice & 10 Bill Formats', icon: Receipt },
  { id: 'discount', label: 'Discounts & Loyalty', icon: Gift },
  { id: 'printers', label: 'Printers (USB/BT/WiFi/LAN)', icon: Printer },
  { id: 'kitchen', label: 'Kitchen Routing', icon: ChefHat },
  { id: 'counters', label: 'Billing Counters', icon: Layers },
  { id: 'qr', label: 'QR Ordering Settings', icon: QrCode },
  { id: 'backup', label: 'Backup & Restore', icon: Database },
  { id: 'system', label: 'System & Updates', icon: Cpu }
]

const BILL_FORMAT_OPTIONS = [
  { id: 'classic_thermal', name: '1. Classic Thermal 80mm' },
  { id: 'compact_58', name: '2. Compact Mini 58mm' },
  { id: 'modern_boxed', name: '3. Modern Boxed Receipt' },
  { id: 'gst_detailed', name: '4. Detailed GST Tax Invoice' },
  { id: 'minimal_clean', name: '5. Minimal Clean Cafe' },
  { id: 'bold_header', name: '6. Bold Dark Header Thermal' },
  { id: 'a4_standard', name: '7. A4 Professional Tax Invoice' },
  { id: 'a5_halfpage', name: '8. A5 Half-Page Invoice' },
  { id: 'token_fastfood', name: '9. Fast-Food Token & Bill' },
  { id: 'luxury_fine_dine', name: '10. Fine-Dine Classic Serif' }
]

const THEME_PRESETS = [
  { id: 'toko_orange', name: 'TOKO Orange & Navy', primary: '#f97316', sidebar: '#0f172a', summaryBg: '#243247', pageBg: '#f1f5f9' },
  { id: 'royal_blue', name: 'Royal Blue', primary: '#2563eb', sidebar: '#0f172a', summaryBg: '#1e293b', pageBg: '#eff6ff' },
  { id: 'emerald', name: 'Emerald Kitchen', primary: '#10b981', sidebar: '#064e3b', summaryBg: '#14532d', pageBg: '#f0fdf4' },
  { id: 'ruby_red', name: 'Spice Red', primary: '#dc2626', sidebar: '#1c1917', summaryBg: '#292524', pageBg: '#fef2f2' },
  { id: 'purple', name: 'Royal Purple', primary: '#7c3aed', sidebar: '#1e1b4b', summaryBg: '#312e81', pageBg: '#f5f3ff' },
  { id: 'gold_dark', name: 'Luxury Gold', primary: '#d97706', sidebar: '#18181b', summaryBg: '#27272a', pageBg: '#fafaf9' },
  { id: 'teal', name: 'Ocean Teal', primary: '#0d9488', sidebar: '#134e4a', summaryBg: '#1e3a3a', pageBg: '#f0fdfa' },
  { id: 'midnight', name: 'Midnight Slate', primary: '#38bdf8', sidebar: '#0f172a', summaryBg: '#1e293b', pageBg: '#e2e8f0' }
]

const CONN_TYPES = [
  { id: 'usb', label: 'USB Thermal Printer', icon: Usb, hint: 'Select installed Windows USB printer name' },
  { id: 'bluetooth', label: 'Bluetooth Printer', icon: Bluetooth, hint: 'Select paired Bluetooth printer name (or COM port)' },
  { id: 'wifi', label: 'Wi-Fi Printer', icon: Wifi, hint: 'Enter Wi-Fi printer IP:Port (e.g. 192.168.1.150:9100)' },
  { id: 'lan', label: 'LAN Network Printer', icon: Network, hint: 'Enter LAN Ethernet printer IP:Port (e.g. 192.168.1.200:9100)' },
  { id: 'serial', label: 'Serial / COM Port', icon: Printer, hint: 'e.g. COM3' },
  { id: 'file', label: 'File / Debug Output', icon: Database, hint: 'Full file path for ESC/POS test output' }
] as const

export function SettingsPage() {
  const [sec, setSec] = useState<SettingsSection>('profile')
  const [all, setAll] = useState<any>(null)
  const [printers, setPrinters] = useState<any[]>([])
  const [sysPrinters, setSysPrinters] = useState<any[]>([])
  const [depts, setDepts] = useState<any[]>([])
  const [counters, setCounters] = useState<any[]>([])
  const [backups, setBackups] = useState<any[]>([])
  const [appInfo, setAppInfo] = useState<any>(null)
  const [printerModal, setPrinterModal] = useState<any>(null)
  const [counterName, setCounterName] = useState('')
  const [formatPreview, setFormatPreview] = useState<{ name: string; html: string } | null>(null)
  const toast = useAppStore((s) => s.toast)

  function applyThemeLive(t: any) {
    if (!t) return
    const root = document.documentElement.style
    if (t.primary) { root.setProperty('--orange', t.primary); root.setProperty('--orange-hover', t.primary) }
    if (t.sidebar) root.setProperty('--navy', t.sidebar)
    if (t.summaryBg) root.setProperty('--summary-bg', t.summaryBg)
    if (t.pageBg) root.setProperty('--bg', t.pageBg)
  }

  async function load() {
    const [s, pr, sp, dp, cnt, info] = await Promise.all([
      rpcCall<any>('settings.getAll'),
      rpcCall<any[]>('printers.list'),
      rpcCall<any[]>('printers.systemList'),
      rpcCall<any[]>('menu.departments'),
      rpcCall<any[]>('counters.list'),
      rpcCall<any>('app.info')
    ])
    setAll(s); setPrinters(pr); setSysPrinters(sp); setDepts(dp); setCounters(cnt); setAppInfo(info)
    try { setBackups(await rpcCall<any[]>('backup.list')) } catch { /* permission */ }
  }
  useEffect(() => { load() }, [])

  if (!all) return <div className="card">Loading settings...</div>

  async function saveKey(key: string) {
    await rpcCall('settings.set', { key, value: all[key] })
    if (key === 'theme') applyThemeLive(all.theme)
    toast('Settings saved', 'ok')
  }

  function openAddPrinter(conn: 'usb' | 'bluetooth' | 'wifi' | 'lan' = 'usb') {
    const isNet = conn === 'wifi' || conn === 'lan'
    setPrinterModal({
      name: conn === 'usb' ? 'USB Thermal 80mm' : conn === 'bluetooth' ? 'Bluetooth Printer' : conn === 'wifi' ? 'Wi-Fi Thermal Printer' : 'LAN Kitchen Printer',
      connection: conn,
      address: isNet ? '192.168.1.200:9100' : (sysPrinters[0]?.name || ''),
      paperWidth: 80,
      purpose: 'both',
      isDefaultBill: printers.length === 0,
      autoCut: true,
      openDrawer: true,
      copies: 1
    })
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '235px 1fr', gap: 14, alignItems: 'start' }}>
      {/* Left Separate Settings Menu */}
      <div className="card col" style={{ padding: 8, gap: 4 }}>
        <div style={{ padding: '6px 10px', fontSize: 11.5, fontWeight: 800, color: 'var(--muted)', textTransform: 'uppercase' }}>
          Settings Menu
        </div>
        {MENU_SECTIONS.map((m) => {
          const Icon = m.icon
          const active = sec === m.id
          return (
            <button
              key={m.id}
              onClick={() => setSec(m.id)}
              className="btn"
              style={{
                justifyContent: 'flex-start',
                background: active ? 'var(--orange)' : 'transparent',
                color: active ? '#fff' : 'var(--navy)',
                borderColor: active ? 'var(--orange)' : 'transparent',
                fontWeight: active ? 700 : 600
              }}
            >
              <Icon size={16} />
              <span>{m.label}</span>
            </button>
          )
        })}
      </div>

      {/* Right Active Settings Content */}
      <div className="col" style={{ gap: 12 }}>
        {sec === 'profile' && (
          <div className="card col" style={{ maxWidth: 780 }}>
            <h3 style={{ margin: 0 }}>Restaurant Profile</h3>
            <div className="grid grid-2">
              <div><label className="label">Restaurant Name *</label><input className="input" value={all.profile.name} onChange={(e) => setAll({ ...all, profile: { ...all.profile, name: e.target.value } })} /></div>
              <div><label className="label">Tagline</label><input className="input" value={all.profile.tagline || ''} onChange={(e) => setAll({ ...all, profile: { ...all.profile, tagline: e.target.value } })} /></div>
              <div style={{ gridColumn: '1/-1' }}><label className="label">Address</label><input className="input" value={all.profile.address} onChange={(e) => setAll({ ...all, profile: { ...all.profile, address: e.target.value } })} /></div>
              <div><label className="label">City</label><input className="input" value={all.profile.city} onChange={(e) => setAll({ ...all, profile: { ...all.profile, city: e.target.value } })} /></div>
              <div><label className="label">State / Pincode</label><input className="input" value={all.profile.pincode || ''} onChange={(e) => setAll({ ...all, profile: { ...all.profile, pincode: e.target.value } })} /></div>
              <div><label className="label">Phone</label><input className="input" value={all.profile.phone} onChange={(e) => setAll({ ...all, profile: { ...all.profile, phone: e.target.value } })} /></div>
              <div><label className="label">Email</label><input className="input" value={all.profile.email || ''} onChange={(e) => setAll({ ...all, profile: { ...all.profile, email: e.target.value } })} /></div>
              <div><label className="label">GSTIN</label><input className="input" value={all.profile.gstin} onChange={(e) => setAll({ ...all, profile: { ...all.profile, gstin: e.target.value.toUpperCase() } })} /></div>
              <div><label className="label">FSSAI License</label><input className="input" value={all.profile.fssai} onChange={(e) => setAll({ ...all, profile: { ...all.profile, fssai: e.target.value } })} /></div>
              <div><label className="label">UPI ID (for Bill QR)</label><input className="input" value={all.profile.upiId} onChange={(e) => setAll({ ...all, profile: { ...all.profile, upiId: e.target.value } })} /></div>
              <div><label className="label">Currency Symbol</label><input className="input" value={all.profile.currencySymbol || '₹'} onChange={(e) => setAll({ ...all, profile: { ...all.profile, currencySymbol: e.target.value } })} /></div>
            </div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('profile')}><Save size={15} /> Save Profile</button>
          </div>
        )}

        {sec === 'pos' && (
          <div className="card col" style={{ maxWidth: 680 }}>
            <h3 style={{ margin: 0 }}>POS & Table System Mode</h3>
            <div style={{ padding: 14, borderRadius: 10, background: all.pos?.tableSystemEnabled !== false ? '#f0fdf4' : '#fff7ed', border: '1px solid var(--border)' }}>
              <label className="between" style={{ cursor: 'pointer' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>
                    Table System: {all.pos?.tableSystemEnabled !== false ? 'ON (Dine-in Tables Enabled)' : 'OFF (Direct Counter Billing)'}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>
                    {all.pos?.tableSystemEnabled !== false
                      ? 'Floors, Tables, Table Merge/Transfer, and Dine-in orders are enabled.'
                      : 'Tables menu is hidden. POS opens directly in Fast Counter / Takeaway / Delivery billing mode without selecting a table.'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  style={{ width: 22, height: 22 }}
                  checked={all.pos?.tableSystemEnabled !== false}
                  onChange={(e) => setAll({ ...all, pos: { ...(all.pos || {}), tableSystemEnabled: e.target.checked } })}
                />
              </label>
            </div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('pos')}>
              <Save size={15} /> Save Table System Setting
            </button>
          </div>
        )}

        {sec === 'theme' && (
          <div className="card col" style={{ maxWidth: 820 }}>
            <h3 style={{ margin: 0 }}>Software Color Theme</h3>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              Pick any ready-made theme preset or customize individual colors — changes apply across the entire TOKO POS software live!
            </div>
            <div className="grid grid-4" style={{ gap: 10 }}>
              {THEME_PRESETS.map((pr) => {
                const active = all.theme?.preset === pr.id
                return (
                  <button
                    key={pr.id}
                    type="button"
                    className="card col"
                    style={{
                      cursor: 'pointer', textAlign: 'left', padding: 10, gap: 8,
                      borderColor: active ? pr.primary : 'var(--border)',
                      borderWidth: active ? 2 : 1
                    }}
                    onClick={() => {
                      const next = { preset: pr.id, primary: pr.primary, sidebar: pr.sidebar, summaryBg: pr.summaryBg, pageBg: pr.pageBg }
                      setAll({ ...all, theme: next })
                      applyThemeLive(next)
                    }}
                  >
                    <div className="row" style={{ gap: 5 }}>
                      <span style={{ width: 18, height: 18, borderRadius: 5, background: pr.primary }} />
                      <span style={{ width: 18, height: 18, borderRadius: 5, background: pr.sidebar }} />
                      <span style={{ width: 18, height: 18, borderRadius: 5, background: pr.summaryBg }} />
                      <span style={{ width: 18, height: 18, borderRadius: 5, background: pr.pageBg, border: '1px solid #cbd5e1' }} />
                    </div>
                    <b style={{ fontSize: 12.5 }}>{pr.name}</b>
                  </button>
                )
              })}
            </div>
            <div className="grid grid-4" style={{ marginTop: 6 }}>
              <div>
                <label className="label">Primary Accent Color</label>
                <input
                  type="color"
                  className="input"
                  style={{ height: 42, padding: 4 }}
                  value={all.theme?.primary || '#f97316'}
                  onChange={(e) => { const next = { ...all.theme, preset: 'custom', primary: e.target.value }; setAll({ ...all, theme: next }); applyThemeLive(next) }}
                />
              </div>
              <div>
                <label className="label">Sidebar / Dark Header</label>
                <input
                  type="color"
                  className="input"
                  style={{ height: 42, padding: 4 }}
                  value={all.theme?.sidebar || '#0f172a'}
                  onChange={(e) => { const next = { ...all.theme, preset: 'custom', sidebar: e.target.value }; setAll({ ...all, theme: next }); applyThemeLive(next) }}
                />
              </div>
              <div>
                <label className="label">Billing Summary Box</label>
                <input
                  type="color"
                  className="input"
                  style={{ height: 42, padding: 4 }}
                  value={all.theme?.summaryBg || '#243247'}
                  onChange={(e) => { const next = { ...all.theme, preset: 'custom', summaryBg: e.target.value }; setAll({ ...all, theme: next }); applyThemeLive(next) }}
                />
              </div>
              <div>
                <label className="label">App Background</label>
                <input
                  type="color"
                  className="input"
                  style={{ height: 42, padding: 4 }}
                  value={all.theme?.pageBg || '#f1f5f9'}
                  onChange={(e) => { const next = { ...all.theme, preset: 'custom', pageBg: e.target.value }; setAll({ ...all, theme: next }); applyThemeLive(next) }}
                />
              </div>
            </div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('theme')}>
              <Save size={15} /> Save Color Theme
            </button>
          </div>
        )}

        {sec === 'fields' && (
          <div className="card col" style={{ maxWidth: 860 }}>
            <h3 style={{ margin: 0 }}>Customize Form Fields (Show / Hide)</h3>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              Turn ON or OFF any optional field across Add Product, Purchase Entry, Customer Form, and POS Sale Panel.
            </div>
            <div className="grid grid-2" style={{ gap: 12 }}>
              {(
                [
                  {
                    group: 'product', title: 'Add / Edit Product Fields',
                    items: [
                      ['photo', 'Item Photo Upload'], ['barcode', 'Barcode'], ['vegType', 'Veg / Non-Veg'],
                      ['category', 'Category'], ['purchasePrice', 'Purchase / Food Cost'], ['gstRate', 'GST %'],
                      ['hsn', 'HSN Code'], ['kitchenDept', 'Kitchen Department'], ['variants', 'Half/Full Size Variants'],
                      ['addons', 'Add-ons & Toppings']
                    ]
                  },
                  {
                    group: 'purchase', title: 'Purchase Entry Fields',
                    items: [['supplierInvoiceNo', 'Supplier Invoice #'], ['taxRate', 'Item Tax %'], ['paidNow', 'Paid Now Amount']]
                  },
                  {
                    group: 'customer', title: 'Customer Form Fields',
                    items: [['phone', 'Mobile Number'], ['address', 'Address'], ['birthday', 'Birthday'], ['anniversary', 'Anniversary']]
                  },
                  {
                    group: 'sale', title: 'POS Sale Panel Controls',
                    items: [
                      ['waiter', 'Waiter Selector'], ['customer', 'Customer Selector'], ['discountBtn', 'Bill Discount Button'],
                      ['transferBtn', 'Table Transfer Button'], ['vegFilter', 'Veg / Non-Veg Filter'], ['favFilter', 'Favorites Filter']
                    ]
                  }
                ] as const
              ).map((g) => (
                <div key={g.group} className="card col" style={{ padding: 12, gap: 6 }}>
                  <b style={{ color: 'var(--orange)', fontSize: 13 }}>{g.title}</b>
                  {g.items.map(([key, label]) => (
                    <label key={key} className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={all.fields?.[g.group]?.[key] !== false}
                        onChange={(e) =>
                          setAll({
                            ...all,
                            fields: {
                              ...all.fields,
                              [g.group]: { ...(all.fields?.[g.group] || {}), [key]: e.target.checked }
                            }
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              ))}
            </div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('fields')}>
              <Save size={15} /> Save Field Settings
            </button>
          </div>
        )}

        {sec === 'tax' && (
          <div className="card col" style={{ maxWidth: 720 }}>
            <h3 style={{ margin: 0 }}>Tax, GST & Charges</h3>
            <label className="row"><input type="checkbox" checked={all.tax.gstEnabled} onChange={(e) => setAll({ ...all, tax: { ...all.tax, gstEnabled: e.target.checked } })} /> Enable GST Invoices (uncheck for Non-GST)</label>
            <label className="row"><input type="checkbox" checked={all.tax.taxInclusive} onChange={(e) => setAll({ ...all, tax: { ...all.tax, taxInclusive: e.target.checked } })} /> Menu prices already include GST (Tax Inclusive)</label>
            <div className="grid grid-2">
              <div><label className="label">Default Tax Mode</label><select className="select" value={all.tax.taxType} onChange={(e) => setAll({ ...all, tax: { ...all.tax, taxType: e.target.value } })}><option value="intra">Intra-State (CGST + SGST)</option><option value="inter">Inter-State (IGST)</option></select></div>
              <div><label className="label">Default Product GST %</label><input className="input" type="number" step="0.5" value={all.tax.defaultGstRate} onChange={(e) => setAll({ ...all, tax: { ...all.tax, defaultGstRate: Number(e.target.value) } })} /></div>
              <div><label className="label">Service Charge (%)</label><input className="input" type="number" step="0.5" value={all.tax.serviceChargeRate} onChange={(e) => setAll({ ...all, tax: { ...all.tax, serviceChargeRate: Number(e.target.value) } })} /></div>
              <div><label className="label">Default Packing Charge (₹)</label><input className="input" type="number" step="1" value={toRupees(all.tax.packingCharge)} onChange={(e) => setAll({ ...all, tax: { ...all.tax, packingCharge: toPaise(e.target.value) } })} /></div>
              <div><label className="label">Round-Off Mode</label><select className="select" value={all.tax.roundMode} onChange={(e) => setAll({ ...all, tax: { ...all.tax, roundMode: e.target.value } })}><option value="nearest">Nearest Rupee</option><option value="up">Round Up</option><option value="down">Round Down</option><option value="none">No Round-Off</option></select></div>
            </div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('tax')}><Save size={15} /> Save Tax Settings</button>
          </div>
        )}

        {sec === 'invoice' && (
          <div className="card col" style={{ maxWidth: 840 }}>
            <h3 style={{ margin: 0 }}>Invoice & 10 Bill Print Formats</h3>
            <div>
              <label className="label">Choose Bill Print Format (10 Templates)</label>
              <div className="grid grid-2" style={{ gap: 8 }}>
                {BILL_FORMAT_OPTIONS.map((f) => {
                  const active = (all.invoice.billFormat || 'classic_thermal') === f.id
                  return (
                    <div
                      key={f.id}
                      className="between"
                      style={{
                        padding: '8px 10px', borderRadius: 8, cursor: 'pointer',
                        border: active ? '2px solid var(--orange)' : '1px solid var(--border)',
                        background: active ? 'var(--orange-soft)' : '#fff'
                      }}
                      onClick={() => setAll({ ...all, invoice: { ...all.invoice, billFormat: f.id } })}
                    >
                      <label className="row" style={{ cursor: 'pointer', fontSize: 13, fontWeight: active ? 700 : 600 }}>
                        <input type="radio" name="billFmt" checked={active} onChange={() => setAll({ ...all, invoice: { ...all.invoice, billFormat: f.id } })} />
                        {f.name}
                      </label>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async (e) => {
                          e.stopPropagation()
                          const html = await rpcCall<string>('billing.previewFormat', { format: f.id, paperWidth: all.invoice.paperWidth })
                          setFormatPreview({ name: f.name, html })
                        }}
                      >
                        <Eye size={13} /> Preview
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
            <div className="grid grid-3">
              <div><label className="label">GST Bill Prefix</label><input className="input" value={all.invoice.prefix} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, prefix: e.target.value } })} /></div>
              <div><label className="label">Non-GST Prefix</label><input className="input" value={all.invoice.nonGstPrefix} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, nonGstPrefix: e.target.value } })} /></div>
              <div><label className="label">KOT Prefix</label><input className="input" value={all.invoice.kotPrefix} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, kotPrefix: e.target.value } })} /></div>
              <div><label className="label">Paper Width</label><select className="select" value={all.invoice.paperWidth} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, paperWidth: Number(e.target.value) } })}><option value={80}>80mm Thermal</option><option value={58}>58mm Thermal</option></select></div>
              <div><label className="label">Print Copies</label><input className="input" type="number" min={1} max={5} value={all.invoice.copies} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, copies: Number(e.target.value) } })} /></div>
            </div>
            <div><label className="label">Bill Header Message</label><input className="input" value={all.invoice.header || ''} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, header: e.target.value } })} placeholder="Optional line printed below restaurant name" /></div>
            <div><label className="label">Bill Footer Message</label><input className="input" value={all.invoice.footer} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, footer: e.target.value } })} /></div>
            <div className="row-wrap">
              <label className="row"><input type="checkbox" checked={all.invoice.autoPrintKot} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, autoPrintKot: e.target.checked } })} /> Auto-print KOT on Send</label>
              <label className="row"><input type="checkbox" checked={all.invoice.autoPrintOnSettle} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, autoPrintOnSettle: e.target.checked } })} /> Auto-print Bill on Payment</label>
              <label className="row"><input type="checkbox" checked={all.invoice.showGstin} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, showGstin: e.target.checked } })} /> Show GSTIN</label>
              <label className="row"><input type="checkbox" checked={all.invoice.showTaxBreakup} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, showTaxBreakup: e.target.checked } })} /> Show Tax Breakup</label>
            </div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('invoice')}><Save size={15} /> Save Invoice Format</button>
          </div>
        )}

        {sec === 'discount' && (
          <div className="grid grid-2">
            <div className="card col">
              <h3 style={{ margin: 0 }}>Discount Rules</h3>
              <div><label className="label">Max Discount % without Manager PIN</label><input className="input" type="number" min={0} max={100} value={all.discount.maxDiscountPercentWithoutAuth} onChange={(e) => setAll({ ...all, discount: { ...all.discount, maxDiscountPercentWithoutAuth: Number(e.target.value) } })} /></div>
              <div><label className="label">Overall Max Discount %</label><input className="input" type="number" min={0} max={100} value={all.discount.maxDiscountPercent} onChange={(e) => setAll({ ...all, discount: { ...all.discount, maxDiscountPercent: Number(e.target.value) } })} /></div>
              <label className="row"><input type="checkbox" checked={all.discount.requireReason} onChange={(e) => setAll({ ...all, discount: { ...all.discount, requireReason: e.target.checked } })} /> Require reason for every discount</label>
              <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('discount')}><Save size={15} /> Save Discount Rules</button>
            </div>
            <div className="card col">
              <h3 style={{ margin: 0 }}>Customer Loyalty Points</h3>
              <label className="row"><input type="checkbox" checked={all.loyalty.enabled} onChange={(e) => setAll({ ...all, loyalty: { ...all.loyalty, enabled: e.target.checked } })} /> Enable Loyalty Points</label>
              <div><label className="label">Earn 1 Point per ₹ spent</label><input className="input" type="number" value={all.loyalty.earnPerRupees} onChange={(e) => setAll({ ...all, loyalty: { ...all.loyalty, earnPerRupees: Number(e.target.value) } })} /></div>
              <div><label className="label">1 Point Value (₹)</label><input className="input" type="number" step="0.5" value={toRupees(all.loyalty.pointValue)} onChange={(e) => setAll({ ...all, loyalty: { ...all.loyalty, pointValue: toPaise(e.target.value) } })} /></div>
              <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('loyalty')}><Save size={15} /> Save Loyalty Settings</button>
            </div>
          </div>
        )}

        {sec === 'printers' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="card col">
              <div className="between">
                <div>
                  <h3 style={{ margin: 0 }}>Add & Configure Printers</h3>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Connect USB, Bluetooth, Wi-Fi, or LAN thermal printers (58mm / 80mm)</div>
                </div>
                <div className="row-wrap">
                  <button className="btn btn-sm" onClick={async () => { await rpcCall('printers.openDrawer'); toast('Cash drawer pulse sent', 'ok') }}>Open Cash Drawer</button>
                  <button className="btn btn-sm" onClick={() => rpcCall('hardware.customerDisplay', { show: true })}><Monitor size={14} /> Customer Display</button>
                </div>
              </div>
              <div className="grid grid-4" style={{ marginTop: 6 }}>
                <button className="btn btn-primary" onClick={() => openAddPrinter('usb')}><Usb size={16} /> + Add USB Printer</button>
                <button className="btn btn-navy" onClick={() => openAddPrinter('bluetooth')}><Bluetooth size={16} /> + Add Bluetooth Printer</button>
                <button className="btn btn-primary" onClick={() => openAddPrinter('wifi')}><Wifi size={16} /> + Add Wi-Fi Printer</button>
                <button className="btn btn-navy" onClick={() => openAddPrinter('lan')}><Network size={16} /> + Add LAN Printer</button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Printer Name</th><th>Connection</th><th>Address / Device</th><th>Paper</th><th>Purpose</th><th>Actions</th></tr></thead>
                <tbody>
                  {printers.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>No printers added yet. Click USB, Bluetooth, Wi-Fi, or LAN above to add your printer.</td></tr>}
                  {printers.map((p) => (
                    <tr key={p.id}>
                      <td><b>{p.name}</b> {p.is_default_bill ? <span className="badge b-orange">DEFAULT BILL</span> : null}</td>
                      <td><span className="badge b-blue">{p.connection.toUpperCase()}</span></td>
                      <td><code>{p.address}</code></td>
                      <td>{p.paper_width}mm</td>
                      <td>{p.purpose.toUpperCase()}</td>
                      <td className="row">
                        <button className="btn btn-sm btn-navy" onClick={async () => { await rpcCall('printers.test', { id: p.id }); toast('Test page sent!', 'ok') }}><Printer size={13} /> Test Print</button>
                        <button className="btn btn-sm" onClick={() => setPrinterModal({ id: p.id, name: p.name, connection: p.connection, address: p.address, paperWidth: p.paper_width, purpose: p.purpose, isDefaultBill: !!p.is_default_bill, autoCut: !!p.auto_cut, openDrawer: !!p.open_drawer, copies: p.copies || 1 })}>Edit</button>
                        <button className="btn btn-sm btn-danger" onClick={async () => { await rpcCall('printers.delete', { id: p.id }); load() }}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {sec === 'kitchen' && (
          <div className="card col">
            <h3 style={{ margin: 0 }}>Kitchen Department Printer Routing</h3>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Route each kitchen department's KOT automatically to its dedicated kitchen printer.</div>
            <div className="grid grid-2">
              {depts.map((d) => (
                <div key={d.id} className="between" style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}>
                  <b>{d.name}</b>
                  <select className="select" style={{ width: 220 }} value={d.printerId || ''} onChange={async (e) => {
                    await rpcCall('menu.saveDepartment', { id: d.id, name: d.name, color: d.color, printerId: Number(e.target.value) || null })
                    toast(`Routing saved for ${d.name}`, 'ok'); load()
                  }}>
                    <option value="">Default KOT Printer</option>
                    {printers.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.connection.toUpperCase()})</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {sec === 'counters' && (
          <div className="card col" style={{ maxWidth: 640 }}>
            <h3 style={{ margin: 0 }}>Billing Counters</h3>
            <div className="row">
              <input className="input" placeholder="New Counter Name (e.g. Counter 2 / Bar Counter)" value={counterName} onChange={(e) => setCounterName(e.target.value)} />
              <button className="btn btn-primary" onClick={async () => { if (!counterName.trim()) return; await rpcCall('counters.save', { name: counterName }); setCounterName(''); toast('Counter added', 'ok'); load() }}><Plus size={14} /> Add</button>
            </div>
            <table className="tbl">
              <thead><tr><th>Code</th><th>Counter Name</th><th>Status</th></tr></thead>
              <tbody>{counters.map((c) => <tr key={c.id}><td><b>{c.code}</b></td><td>{c.name}</td><td><span className="badge b-green">{c.isActive ? 'ACTIVE' : 'OFF'}</span></td></tr>)}</tbody>
            </table>
          </div>
        )}

        {sec === 'qr' && (
          <div className="card col" style={{ maxWidth: 640 }}>
            <h3 style={{ margin: 0 }}>QR Self-Ordering Configuration</h3>
            <label className="row"><input type="checkbox" checked={all.qr.enabled} onChange={(e) => setAll({ ...all, qr: { ...all.qr, enabled: e.target.checked } })} /> Enable Local QR Menu Server</label>
            <label className="row"><input type="checkbox" checked={all.qr.autoAccept} onChange={(e) => setAll({ ...all, qr: { ...all.qr, autoAccept: e.target.checked } })} /> Auto-accept QR orders directly to Kitchen (skip POS confirmation)</label>
            <div className="grid grid-2">
              <div><label className="label">Server Port</label><input className="input" type="number" value={all.qr.port} onChange={(e) => setAll({ ...all, qr: { ...all.qr, port: Number(e.target.value) } })} /></div>
              <div><label className="label">Welcome Text</label><input className="input" value={all.qr.welcomeText} onChange={(e) => setAll({ ...all, qr: { ...all.qr, welcomeText: e.target.value } })} /></div>
            </div>
            <div className="row">
              <button className="btn btn-primary" onClick={() => saveKey('qr')}><Save size={14} /> Save QR Settings</button>
              <button className="btn btn-navy" onClick={async () => { await rpcCall('qr.restart'); toast('QR Server restarted', 'ok') }}><RefreshCw size={14} /> Restart QR Server</button>
            </div>
          </div>
        )}

        {sec === 'backup' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="card between">
              <div>
                <h3 style={{ margin: 0 }}>Database Backup & Restore</h3>
                <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Live DB: <code>{appInfo?.dbPath}</code> ({Math.round((appInfo?.dbSize || 0) / 1024)} KB)</div>
              </div>
              <div className="row-wrap">
                <button className="btn btn-sm btn-primary" onClick={async () => { await rpcCall('backup.create'); toast('Backup created & verified!', 'ok'); load() }}><Database size={14} /> Backup Now</button>
                <button className="btn btn-sm btn-navy" onClick={async () => { const p = await rpcCall('backup.export'); if (p) toast(`Database exported to ${p}`, 'ok') }}><Download size={14} /> Export DB</button>
                <button className="btn btn-sm" onClick={async () => { if (confirm('Restore database from a backup file?')) { const ok = await rpcCall('backup.restoreFromFile'); if (ok) { toast('Database restored!', 'ok'); load() } } }}>Restore From File</button>
              </div>
            </div>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Backup File</th><th>Reason</th><th>Created</th><th className="r">Size</th><th>Action</th></tr></thead>
                <tbody>
                  {backups.map((b) => (
                    <tr key={b.name}>
                      <td><code>{b.name}</code></td><td><span className="badge b-gray">{b.reason}</span></td>
                      <td>{new Date(b.createdAt).toLocaleString('en-IN')}</td><td className="r">{Math.round(b.size / 1024)} KB</td>
                      <td><button className="btn btn-sm btn-danger" onClick={async () => { if (confirm(`Restore ${b.name}? Current DB will be backed up first.`)) { await rpcCall('backup.restore', { path: b.path }); toast('Restored successfully!', 'ok'); load() } }}>Restore</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {sec === 'system' && (
          <div className="card col" style={{ maxWidth: 640 }}>
            <h3 style={{ margin: 0 }}>TOKO Restaurant POS v{appInfo?.version}</h3>
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>LAN IP Address(es): {(appInfo?.lan || []).join(', ') || 'Offline / Localhost'}</div>
            <div><label className="label">Auto-Update Feed URL (optional)</label><input className="input" value={all.update.feedUrl} onChange={(e) => setAll({ ...all, update: { ...all.update, feedUrl: e.target.value } })} placeholder="https://updates.yourserver.com/toko/" /></div>
            <div className="row">
              <button className="btn btn-primary" onClick={() => saveKey('update')}><Save size={14} /> Save Update Config</button>
              <button className="btn btn-navy" onClick={async () => { const r = await rpcCall<any>('system.checkUpdates'); toast(r.message, r.available ? 'ok' : 'info') }}><RefreshCw size={14} /> Check for Updates</button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Printer Modal with USB, Bluetooth, Wi-Fi, LAN, Serial, File */}
      {printerModal && (
        <Modal title={printerModal.id ? 'Edit Printer' : 'Add Printer (USB / Bluetooth / Wi-Fi / LAN)'} wide onClose={() => setPrinterModal(null)}
          footer={<><button className="btn" onClick={() => setPrinterModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('printers.save', printerModal); setPrinterModal(null); toast('Printer saved', 'ok'); load() }}>Save Printer</button></>}
        >
          <div>
            <label className="label">Select Connection Type</label>
            <div className="grid grid-3" style={{ gap: 8 }}>
              {CONN_TYPES.map((ct) => {
                const Icon = ct.icon
                const active = printerModal.connection === ct.id
                return (
                  <button
                    key={ct.id}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      const isNet = ct.id === 'wifi' || ct.id === 'lan'
                      setPrinterModal({
                        ...printerModal,
                        connection: ct.id,
                        address: isNet ? '192.168.1.200:9100' : ct.id === 'serial' ? 'COM3' : (sysPrinters[0]?.name || '')
                      })
                    }}
                  >
                    <Icon size={15} /> {ct.label}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="grid grid-2">
            <div><label className="label">Printer Name *</label><input className="input" value={printerModal.name} onChange={(e) => setPrinterModal({ ...printerModal, name: e.target.value })} /></div>
            <div><label className="label">Purpose</label><select className="select" value={printerModal.purpose} onChange={(e) => setPrinterModal({ ...printerModal, purpose: e.target.value })}><option value="both">Bill + KOT</option><option value="bill">Bill Printer Only</option><option value="kot">Kitchen (KOT) Printer Only</option></select></div>
            <div style={{ gridColumn: '1/-1' }}>
              <label className="label">{CONN_TYPES.find((c) => c.id === printerModal.connection)?.hint || 'Address / Device Name'}</label>
              {(printerModal.connection === 'usb' || printerModal.connection === 'bluetooth' || printerModal.connection === 'windows') && sysPrinters.length > 0 ? (
                <select className="select" value={printerModal.address} onChange={(e) => setPrinterModal({ ...printerModal, address: e.target.value })}>
                  <option value="">-- Select Windows Printer --</option>
                  {sysPrinters.map((sp) => <option key={sp.name} value={sp.name}>{sp.displayName || sp.name}</option>)}
                </select>
              ) : (
                <input className="input" value={printerModal.address} onChange={(e) => setPrinterModal({ ...printerModal, address: e.target.value })} placeholder={printerModal.connection === 'wifi' || printerModal.connection === 'lan' ? '192.168.1.200:9100' : 'Printer name or COM port'} />
              )}
            </div>
            <div><label className="label">Paper Width</label><select className="select" value={printerModal.paperWidth} onChange={(e) => setPrinterModal({ ...printerModal, paperWidth: Number(e.target.value) })}><option value={80}>80mm Thermal</option><option value={58}>58mm Thermal</option></select></div>
            <div><label className="label">Copies</label><input className="input" type="number" min={1} max={5} value={printerModal.copies || 1} onChange={(e) => setPrinterModal({ ...printerModal, copies: Number(e.target.value) })} /></div>
          </div>
          <div className="row-wrap">
            <label className="row"><input type="checkbox" checked={printerModal.isDefaultBill} onChange={(e) => setPrinterModal({ ...printerModal, isDefaultBill: e.target.checked })} /> Default Bill Printer</label>
            <label className="row"><input type="checkbox" checked={printerModal.autoCut} onChange={(e) => setPrinterModal({ ...printerModal, autoCut: e.target.checked })} /> Auto Paper Cut</label>
            <label className="row"><input type="checkbox" checked={printerModal.openDrawer} onChange={(e) => setPrinterModal({ ...printerModal, openDrawer: e.target.checked })} /> Kick Cash Drawer</label>
          </div>
        </Modal>
      )}
      {formatPreview && (
        <Modal
          title={`Sample Bill Preview — ${formatPreview.name}`}
          onClose={() => setFormatPreview(null)}
          footer={
            <>
              <button className="btn" onClick={() => setFormatPreview(null)}>Close</button>
              <button className="btn btn-primary" onClick={() => window.toko.printPreview(formatPreview.html)}>
                <Printer size={14} /> Test Print Sample
              </button>
            </>
          }
        >
          <div style={{ display: 'flex', justifyContent: 'center', background: '#f1f5f9', padding: 12, borderRadius: 10 }}>
            <iframe title="Bill Format Preview" srcDoc={formatPreview.html} style={{ width: 420, height: 480, border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff' }} />
          </div>
        </Modal>
      )}
    </div>
  )
}
