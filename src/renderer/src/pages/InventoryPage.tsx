import React, { useEffect, useState } from 'react'
import { Plus, ArrowDownUp, AlertTriangle, ClipboardCheck } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise, toRupees } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function InventoryPage() {
  const [tab, setTab] = useState<'stock' | 'recipes' | 'movements' | 'expiry' | 'audit'>('stock')
  const [materials, setMaterials] = useState<any[]>([])
  const [recipes, setRecipes] = useState<any[]>([])
  const [movements, setMovements] = useState<any[]>([])
  const [expiring, setExpiring] = useState<any[]>([])
  const [products, setProducts] = useState<any[]>([])
  const [matModal, setMatModal] = useState<any>(null)
  const [moveModal, setMoveModal] = useState<any>(null)
  const [recModal, setRecModal] = useState<any>(null)
  const [auditCounts, setAuditCounts] = useState<Record<number, string>>({})
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [m, r, mv, ex, pr] = await Promise.all([
      rpcCall<any[]>('inventory.materials'),
      rpcCall<any[]>('inventory.recipes'),
      rpcCall<any[]>('inventory.movements', { limit: 80 }),
      rpcCall<any[]>('inventory.expiring', { withinDays: 30 }),
      rpcCall<any>('menu.products', { pageSize: 200 })
    ])
    setMaterials(m); setRecipes(r); setMovements(mv); setExpiring(ex); setProducts(pr.items)
  }
  useEffect(() => { load() }, [])

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={`tab-btn ${tab === 'stock' ? 'active' : ''}`} onClick={() => setTab('stock')}>Raw Materials ({materials.length})</button>
          <button className={`tab-btn ${tab === 'recipes' ? 'active' : ''}`} onClick={() => setTab('recipes')}>Recipes ({recipes.length})</button>
          <button className={`tab-btn ${tab === 'movements' ? 'active' : ''}`} onClick={() => setTab('movements')}>Stock Ledger</button>
          <button className={`tab-btn ${tab === 'expiry' ? 'active' : ''}`} onClick={() => setTab('expiry')}>Expiry Alert ({expiring.length})</button>
          <button className={`tab-btn ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>Physical Audit</button>
        </div>
        <div className="row">
          {tab === 'stock' && <button className="btn btn-sm btn-primary" onClick={() => setMatModal({ name: '', unit: 'kg', minStock: 5, costStr: '0', openingStock: 0 })}><Plus size={14} /> Add Raw Material</button>}
          {tab === 'recipes' && <button className="btn btn-sm btn-primary" onClick={() => setRecModal({ productId: products[0]?.id || '', items: [{ materialId: materials[0]?.id || '', qty: 0.1 }] })}><Plus size={14} /> Add Recipe</button>}
        </div>
      </div>

      {tab === 'stock' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Material</th><th>Unit</th><th className="r">Current Stock</th><th className="r">Min Stock</th><th className="r">Avg Cost</th><th className="r">Value</th><th>Action</th></tr></thead>
            <tbody>
              {materials.map((m) => {
                const low = m.minStock > 0 && m.currentStock <= m.minStock
                return (
                  <tr key={m.id}>
                    <td><b>{m.name}</b> {low && <span className="badge b-red"><AlertTriangle size={11} /> LOW</span>}</td>
                    <td>{m.unit}</td>
                    <td className="r"><b>{m.currentStock}</b></td>
                    <td className="r">{m.minStock}</td>
                    <td className="r">{fmtMoney(m.costPrice)}</td>
                    <td className="r">{fmtMoney(Math.round(m.currentStock * m.costPrice))}</td>
                    <td>
                      <button className="btn btn-sm" onClick={() => setMoveModal({ materialId: m.id, name: m.name, type: 'stock_in', qty: '', costStr: String(toRupees(m.costPrice)), expiryDate: '', reason: '' })}>
                        <ArrowDownUp size={13} /> In / Out / Waste
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'recipes' && (
        <div className="grid grid-3">
          {recipes.map((r) => (
            <div key={r.id} className="card col">
              <b>{r.productName} {r.variantName ? `(${r.variantName})` : ''}</b>
              {r.items.map((it: any) => <div key={it.materialId} className="between" style={{ fontSize: 13 }}><span>{it.materialName}</span><b>{it.qty} {it.unit}</b></div>)}
            </div>
          ))}
        </div>
      )}

      {tab === 'movements' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Material</th><th>Type</th><th className="r">Qty</th><th className="r">Balance</th><th>Reason</th></tr></thead>
            <tbody>
              {movements.map((mv) => (
                <tr key={mv.id}><td>{mv.businessDate}</td><td><b>{mv.materialName}</b></td><td><span className={`badge ${mv.qty >= 0 ? 'b-green' : 'b-orange'}`}>{mv.type}</span></td><td className="r">{mv.qty > 0 ? `+${mv.qty}` : mv.qty} {mv.unit}</td><td className="r">{mv.balanceAfter}</td><td>{mv.reason || mv.note || '-'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'expiry' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Material</th><th>Batch</th><th className="r">Remaining</th><th>Expiry Date</th></tr></thead>
            <tbody>{expiring.map((e) => <tr key={e.id}><td><b>{e.materialName}</b></td><td>{e.batchNo || '-'}</td><td className="r">{e.qtyRemaining} {e.unit}</td><td><span className="badge b-red">{e.expiryDate}</span></td></tr>)}</tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="card col">
          <div className="between">
            <b>Physical Stock Verification</b>
            <button className="btn btn-primary btn-sm" onClick={async () => {
              const items = Object.entries(auditCounts).filter(([, v]) => v !== '').map(([id, v]) => ({ materialId: Number(id), countedQty: Number(v) }))
              if (!items.length) return toast('Enter counted quantities first', 'err')
              await rpcCall('inventory.commitAudit', { name: `Audit ${new Date().toLocaleDateString('en-IN')}`, items })
              setAuditCounts({}); toast('Stock audit committed', 'ok'); load()
            }}><ClipboardCheck size={14} /> Commit Audit Adjustments</button>
          </div>
          <table className="tbl">
            <thead><tr><th>Material</th><th className="r">System Qty</th><th style={{ width: 160 }}>Physical Count</th></tr></thead>
            <tbody>
              {materials.map((m) => (
                <tr key={m.id}>
                  <td><b>{m.name}</b> ({m.unit})</td>
                  <td className="r">{m.currentStock}</td>
                  <td><input className="input" type="number" step="0.01" value={auditCounts[m.id] ?? ''} onChange={(e) => setAuditCounts({ ...auditCounts, [m.id]: e.target.value })} placeholder={String(m.currentStock)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {matModal && (
        <Modal title="Add Raw Material" onClose={() => setMatModal(null)}
          footer={<><button className="btn" onClick={() => setMatModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('inventory.saveMaterial', { ...matModal, costPrice: toPaise(matModal.costStr) }); setMatModal(null); toast('Material saved', 'ok'); load()
          }}>Save</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Name *</label><input className="input" value={matModal.name} onChange={(e) => setMatModal({ ...matModal, name: e.target.value })} /></div>
            <div><label className="label">Unit</label><select className="select" value={matModal.unit} onChange={(e) => setMatModal({ ...matModal, unit: e.target.value })}><option value="kg">kg</option><option value="g">g</option><option value="l">l</option><option value="ml">ml</option><option value="pcs">pcs</option><option value="pack">pack</option></select></div>
            <div><label className="label">Opening Stock</label><input className="input" type="number" step="0.01" value={matModal.openingStock} onChange={(e) => setMatModal({ ...matModal, openingStock: Number(e.target.value) })} /></div>
            <div><label className="label">Min Stock Alert</label><input className="input" type="number" step="0.01" value={matModal.minStock} onChange={(e) => setMatModal({ ...matModal, minStock: Number(e.target.value) })} /></div>
            <div><label className="label">Cost per Unit (₹)</label><input className="input" type="number" step="0.01" value={matModal.costStr} onChange={(e) => setMatModal({ ...matModal, costStr: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {moveModal && (
        <Modal title={`Stock Movement — ${moveModal.name}`} onClose={() => setMoveModal(null)}
          footer={<><button className="btn" onClick={() => setMoveModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('inventory.move', { materialId: moveModal.materialId, type: moveModal.type, qty: Number(moveModal.qty), unitCost: toPaise(moveModal.costStr), expiryDate: moveModal.expiryDate || undefined, reason: moveModal.reason })
            setMoveModal(null); toast('Stock updated', 'ok'); load()
          }}>Save Movement</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Type</label><select className="select" value={moveModal.type} onChange={(e) => setMoveModal({ ...moveModal, type: e.target.value })}><option value="stock_in">Stock In</option><option value="stock_out">Stock Out</option><option value="wastage">Wastage</option><option value="adjustment">Adjustment (+/-)</option></select></div>
            <div><label className="label">Quantity *</label><input className="input" type="number" step="0.01" value={moveModal.qty} onChange={(e) => setMoveModal({ ...moveModal, qty: e.target.value })} /></div>
            <div><label className="label">Unit Cost (₹)</label><input className="input" type="number" step="0.01" value={moveModal.costStr} onChange={(e) => setMoveModal({ ...moveModal, costStr: e.target.value })} /></div>
            <div><label className="label">Expiry Date (optional)</label><input className="input" type="date" value={moveModal.expiryDate} onChange={(e) => setMoveModal({ ...moveModal, expiryDate: e.target.value })} /></div>
            <div style={{ gridColumn: '1/-1' }}><label className="label">Reason / Note</label><input className="input" value={moveModal.reason} onChange={(e) => setMoveModal({ ...moveModal, reason: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {recModal && (
        <Modal title="Configure Dish Recipe (Auto Stock Deduction)" onClose={() => setRecModal(null)}
          footer={<><button className="btn" onClick={() => setRecModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('inventory.saveRecipe', { productId: Number(recModal.productId), items: recModal.items.map((x: any) => ({ materialId: Number(x.materialId), qty: Number(x.qty) })) })
            setRecModal(null); toast('Recipe saved', 'ok'); load()
          }}>Save Recipe</button></>}
        >
          <div><label className="label">Menu Product</label><select className="select" value={recModal.productId} onChange={(e) => setRecModal({ ...recModal, productId: e.target.value })}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          <div className="between"><label className="label">Ingredients per 1 unit sold</label><button className="btn btn-sm" onClick={() => setRecModal({ ...recModal, items: [...recModal.items, { materialId: materials[0]?.id || '', qty: 0.1 }] })}>+ Ingredient</button></div>
          {recModal.items.map((it: any, idx: number) => (
            <div key={idx} className="row">
              <select className="select" value={it.materialId} onChange={(e) => setRecModal({ ...recModal, items: recModal.items.map((x: any, i: number) => i === idx ? { ...x, materialId: e.target.value } : x) })}>{materials.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}</select>
              <input className="input" style={{ maxWidth: 110 }} type="number" step="0.001" value={it.qty} onChange={(e) => setRecModal({ ...recModal, items: recModal.items.map((x: any, i: number) => i === idx ? { ...x, qty: e.target.value } : x) })} />
            </div>
          ))}
        </Modal>
      )}
    </div>
  )
}
