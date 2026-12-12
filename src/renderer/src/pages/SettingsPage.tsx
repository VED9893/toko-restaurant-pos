import React, { useEffect, useState } from 'react'
import { Save, Printer, Database, RefreshCw, Plus, Monitor, Download } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function SettingsPage() {
  const [tab, setTab] = useState<'profile' | 'tax' | 'printers' | 'backup' | 'system'>('profile')
  const [all, setAll] = useState<any>(null)
  const [printers, setPrinters] = useState<any[]>([])
  const [sysPrinters, setSysPrinters] = useState<any[]>([])
  const [depts, setDepts] = useState<any[]>([])
  const [backups, setBackups] = useState<any[]>([])
  const [appInfo, setAppInfo] = useState<any>(null)
  const [printerModal, setPrinterModal] = useState<any>(null)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [s, pr, sp, dp, info] = await Promise.all([
      rpcCall<any>('settings.getAll'),
      rpcCall<any[]>('printers.list'),
      rpcCall<any[]>('printers.systemList'),
      rpcCall<any[]>('menu.departments'),
      rpcCall<any>('app.info')
    ])
    setAll(s); setPrinters(pr); setSysPrinters(sp); setDepts(dp); setAppInfo(info)
    try { setBackups(await rpcCall<any[]>('backup.list')) } catch { /* permission */ }
  }
  useEffect(() => { load() }, [])

  if (!all) return <div className="card">Loading settings...</div>

  async function saveKey(key: string) {
    await rpcCall('settings.set', { key, value: all[key] })
    toast('Settings saved', 'ok')
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="tabs">
        <button className={`tab-btn ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>Restaurant Profile</button>
        <button className={`tab-btn ${tab === 'tax' ? 'active' : ''}`} onClick={() => setTab('tax')}>Tax & Invoice</button>
        <button className={`tab-btn ${tab === 'printers' ? 'active' : ''}`} onClick={() => setTab('printers')}>Printers & Kitchen Routing</button>
        <button className={`tab-btn ${tab === 'backup' ? 'active' : ''}`} onClick={() => setTab('backup')}>Backup & Restore</button>
        <button className={`tab-btn ${tab === 'system' ? 'active' : ''}`} onClick={() => setTab('system')}>Updates & System</button>
      </div>

      {tab === 'profile' && (
        <div className="card col" style={{ maxWidth: 720 }}>
          <div className="grid grid-2">
            <div><label className="label">Restaurant Name *</label><input className="input" value={all.profile.name} onChange={(e) => setAll({ ...all, profile: { ...all.profile, name: e.target.value } })} /></div>
            <div><label className="label">Phone</label><input className="input" value={all.profile.phone} onChange={(e) => setAll({ ...all, profile: { ...all.profile, phone: e.target.value } })} /></div>
            <div style={{ gridColumn: '1/-1' }}><label className="label">Address</label><input className="input" value={all.profile.address} onChange={(e) => setAll({ ...all, profile: { ...all.profile, address: e.target.value } })} /></div>
            <div><label className="label">City</label><input className="input" value={all.profile.city} onChange={(e) => setAll({ ...all, profile: { ...all.profile, city: e.target.value } })} /></div>
            <div><label className="label">GSTIN</label><input className="input" value={all.profile.gstin} onChange={(e) => setAll({ ...all, profile: { ...all.profile, gstin: e.target.value.toUpperCase() } })} /></div>
            <div><label className="label">FSSAI License</label><input className="input" value={all.profile.fssai} onChange={(e) => setAll({ ...all, profile: { ...all.profile, fssai: e.target.value } })} /></div>
            <div><label className="label">UPI ID (for Bill QR)</label><input className="input" value={all.profile.upiId} onChange={(e) => setAll({ ...all, profile: { ...all.profile, upiId: e.target.value } })} /></div>
          </div>
          <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('profile')}><Save size={15} /> Save Profile</button>
        </div>
      )}

      {tab === 'tax' && (
        <div className="grid grid-2">
          <div className="card col">
            <b>GST & Charges</b>
            <label className="row"><input type="checkbox" checked={all.tax.gstEnabled} onChange={(e) => setAll({ ...all, tax: { ...all.tax, gstEnabled: e.target.checked } })} /> Enable GST Invoices (uncheck for Non-GST)</label>
            <label className="row"><input type="checkbox" checked={all.tax.taxInclusive} onChange={(e) => setAll({ ...all, tax: { ...all.tax, taxInclusive: e.target.checked } })} /> Menu prices include GST (Tax Inclusive)</label>
            <div><label className="label">Default Tax Mode</label><select className="select" value={all.tax.taxType} onChange={(e) => setAll({ ...all, tax: { ...all.tax, taxType: e.target.value } })}><option value="intra">Intra-State (CGST + SGST)</option><option value="inter">Inter-State (IGST)</option></select></div>
            <div><label className="label">Service Charge (%)</label><input className="input" type="number" step="0.5" value={all.tax.serviceChargeRate} onChange={(e) => setAll({ ...all, tax: { ...all.tax, serviceChargeRate: Number(e.target.value) } })} /></div>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('tax')}><Save size={15} /> Save Tax Settings</button>
          </div>
          <div className="card col">
            <b>Invoice & KOT Format</b>
            <div className="grid grid-2">
              <div><label className="label">GST Prefix</label><input className="input" value={all.invoice.prefix} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, prefix: e.target.value } })} /></div>
              <div><label className="label">Non-GST Prefix</label><input className="input" value={all.invoice.nonGstPrefix} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, nonGstPrefix: e.target.value } })} /></div>
            </div>
            <div><label className="label">Bill Footer Message</label><input className="input" value={all.invoice.footer} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, footer: e.target.value } })} /></div>
            <label className="row"><input type="checkbox" checked={all.invoice.autoPrintKot} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, autoPrintKot: e.target.checked } })} /> Auto-print KOT on Send</label>
            <label className="row"><input type="checkbox" checked={all.invoice.autoPrintOnSettle} onChange={(e) => setAll({ ...all, invoice: { ...all.invoice, autoPrintOnSettle: e.target.checked } })} /> Auto-print Bill on Payment</label>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => saveKey('invoice')}><Save size={15} /> Save Invoice Settings</button>
          </div>
        </div>
      )}

      {tab === 'printers' && (
        <div className="col" style={{ gap: 12 }}>
          <div className="between">
            <b>Configured Thermal & Network Printers</b>
            <div className="row">
              <button className="btn btn-sm" onClick={async () => { await rpcCall('printers.openDrawer'); toast('Cash drawer pulse sent', 'ok') }}>Open Cash Drawer</button>
              <button className="btn btn-sm" onClick={() => rpcCall('hardware.customerDisplay', { show: true })}><Monitor size={14} /> Customer Display</button>
              <button className="btn btn-sm btn-primary" onClick={() => setPrinterModal({ name: 'Counter Thermal 80mm', connection: 'windows', address: sysPrinters[0]?.name || '', paperWidth: 80, purpose: 'both', isDefaultBill: true, autoCut: true, openDrawer: true })}><Plus size={14} /> Add Printer</button>
            </div>
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Name</th><th>Connection</th><th>Address / Device</th><th>Paper</th><th>Purpose</th><th>Actions</th></tr></thead>
              <tbody>
                {printers.map((p) => (
                  <tr key={p.id}>
                    <td><b>{p.name}</b> {p.is_default_bill ? <span className="badge b-orange">DEFAULT BILL</span> : null}</td>
                    <td>{p.connection.toUpperCase()}</td><td><code>{p.address}</code></td><td>{p.paper_width}mm</td><td>{p.purpose.toUpperCase()}</td>
                    <td className="row">
                      <button className="btn btn-sm btn-navy" onClick={async () => { await rpcCall('printers.test', { id: p.id }); toast('Test page sent!', 'ok') }}><Printer size={13} /> Test Print</button>
                      <button className="btn btn-sm btn-danger" onClick={async () => { await rpcCall('printers.delete', { id: p.id }); load() }}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card col">
            <b>Kitchen Department Printer Routing</b>
            <div className="grid grid-3">
              {depts.map((d) => (
                <div key={d.id} className="between" style={{ padding: 8, border: '1px solid var(--border)', borderRadius: 8 }}>
                  <b>{d.name}</b>
                  <select className="select" style={{ width: 170 }} value={d.printerId || ''} onChange={async (e) => {
                    await rpcCall('menu.saveDepartment', { id: d.id, name: d.name, color: d.color, printerId: Number(e.target.value) || null })
                    toast('Routing updated', 'ok'); load()
                  }}>
                    <option value="">Default KOT Printer</option>
                    {printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'backup' && (
        <div className="col" style={{ gap: 12 }}>
          <div className="card between">
            <div>
              <b>SQLite Database Backup & Recovery</b>
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Live DB: <code>{appInfo?.dbPath}</code> ({Math.round((appInfo?.dbSize || 0) / 1024)} KB)</div>
            </div>
            <div className="row">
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

      {tab === 'system' && (
        <div className="card col" style={{ maxWidth: 640 }}>
          <b>TOKO Restaurant POS v{appInfo?.version}</b>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>LAN IP Address(es): {(appInfo?.lan || []).join(', ') || 'Offline / Localhost'}</div>
          <div><label className="label">Auto-Update Feed URL (optional)</label><input className="input" value={all.update.feedUrl} onChange={(e) => setAll({ ...all, update: { ...all.update, feedUrl: e.target.value } })} placeholder="https://updates.yourserver.com/toko/" /></div>
          <div className="row">
            <button className="btn btn-primary" onClick={() => saveKey('update')}><Save size={14} /> Save Update Config</button>
            <button className="btn btn-navy" onClick={async () => { const r = await rpcCall<any>('system.checkUpdates'); toast(r.message, r.available ? 'ok' : 'info') }}><RefreshCw size={14} /> Check for Updates</button>
          </div>
        </div>
      )}

      {printerModal && (
        <Modal title="Add Thermal / Network Printer" onClose={() => setPrinterModal(null)}
          footer={<><button className="btn" onClick={() => setPrinterModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('printers.save', printerModal); setPrinterModal(null); toast('Printer saved', 'ok'); load() }}>Save Printer</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Printer Name *</label><input className="input" value={printerModal.name} onChange={(e) => setPrinterModal({ ...printerModal, name: e.target.value })} /></div>
            <div><label className="label">Connection Type</label><select className="select" value={printerModal.connection} onChange={(e) => setPrinterModal({ ...printerModal, connection: e.target.value })}><option value="windows">USB / Bluetooth (Windows Printer)</option><option value="lan">LAN Network (IP:9100)</option><option value="file">File / Debug Output</option></select></div>
            <div style={{ gridColumn: '1/-1' }}>
              <label className="label">{printerModal.connection === 'lan' ? 'IP Address:Port (e.g. 192.168.1.200:9100)' : 'Windows Printer Name'}</label>
              {printerModal.connection === 'windows' && sysPrinters.length > 0 ? (
                <select className="select" value={printerModal.address} onChange={(e) => setPrinterModal({ ...printerModal, address: e.target.value })}>
                  {sysPrinters.map((sp) => <option key={sp.name} value={sp.name}>{sp.displayName || sp.name}</option>)}
                </select>
              ) : (
                <input className="input" value={printerModal.address} onChange={(e) => setPrinterModal({ ...printerModal, address: e.target.value })} />
              )}
            </div>
            <div><label className="label">Paper Width</label><select className="select" value={printerModal.paperWidth} onChange={(e) => setPrinterModal({ ...printerModal, paperWidth: Number(e.target.value) })}><option value={80}>80mm</option><option value={58}>58mm</option></select></div>
            <div><label className="label">Purpose</label><select className="select" value={printerModal.purpose} onChange={(e) => setPrinterModal({ ...printerModal, purpose: e.target.value })}><option value="both">Bill + KOT</option><option value="bill">Bill Printer</option><option value="kot">Kitchen (KOT) Printer</option></select></div>
          </div>
          <div className="row-wrap">
            <label className="row"><input type="checkbox" checked={printerModal.isDefaultBill} onChange={(e) => setPrinterModal({ ...printerModal, isDefaultBill: e.target.checked })} /> Default Bill Printer</label>
            <label className="row"><input type="checkbox" checked={printerModal.autoCut} onChange={(e) => setPrinterModal({ ...printerModal, autoCut: e.target.checked })} /> Auto Paper Cut</label>
            <label className="row"><input type="checkbox" checked={printerModal.openDrawer} onChange={(e) => setPrinterModal({ ...printerModal, openDrawer: e.target.checked })} /> Kick Cash Drawer</label>
          </div>
        </Modal>
      )}
    </div>
  )
}
