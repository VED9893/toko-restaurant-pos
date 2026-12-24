import React, { useEffect, useState } from 'react'
import { Plus, Upload, Download, FileText, Trash2, Edit3, Star, ImagePlus, X } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise, toRupees } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

function compressImageFile(file: File, maxDim = 360): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read image file'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Invalid image file'))
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) { resolve(String(reader.result)); return }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

export function MenuPage() {
  const [tab, setTab] = useState<'products' | 'categories' | 'addons'>('products')
  const [cats, setCats] = useState<any[]>([])
  const [depts, setDepts] = useState<any[]>([])
  const [addons, setAddons] = useState<any[]>([])
  const [data, setData] = useState<{ items: any[]; total: number; page: number }>({ items: [], total: 0, page: 1 })
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState(0)
  const [selected, setSelected] = useState<number[]>([])
  const [prodModal, setProdModal] = useState<any>(null)
  const [catModal, setCatModal] = useState<any>(null)
  const [addonModal, setAddonModal] = useState<any>(null)
  const [pf, setPf] = useState<any>({})
  const toast = useAppStore((s) => s.toast)

  async function loadMeta() {
    const [c, d, a, f] = await Promise.all([
      rpcCall<any[]>('menu.categories'),
      rpcCall<any[]>('menu.departments'),
      rpcCall<any[]>('menu.addonGroups'),
      rpcCall<any>('settings.get', { key: 'fields' }).catch(() => ({}))
    ])
    setCats(c); setDepts(d); setAddons(a); setPf(f?.product || {})
  }
  async function loadProducts(page = 1) {
    const r = await rpcCall<any>('menu.products', { search, categoryId: catFilter || undefined, includeInactive: true, page, pageSize: 50 })
    setData(r)
  }

  useEffect(() => { loadMeta() }, [])
  useEffect(() => { loadProducts(1) }, [search, catFilter])

  function openNewProduct() {
    setProdModal({
      code: `ITEM${data.total + 1}`, barcode: '', name: '', categoryId: cats[0]?.id || '', kitchenDeptId: '',
      image: '', priceStr: '', purchaseStr: '', gstRate: 5, hsn: '996331', vegType: 'veg', isAvailable: true, isActive: true,
      isFavorite: false, variants: [], addonGroupIds: []
    })
  }

  function openEditProduct(p: any) {
    setProdModal({
      ...p,
      image: p.image || '',
      priceStr: String(toRupees(p.price)),
      purchaseStr: String(toRupees(p.purchasePrice)),
      variants: (p.variants || []).map((v: any) => ({ ...v, priceStr: String(toRupees(v.price)) })),
      addonGroupIds: p.addonGroupIds || []
    })
  }

  async function saveProduct() {
    await rpcCall('menu.saveProduct', {
      id: prodModal.id,
      code: prodModal.code,
      barcode: prodModal.barcode,
      name: prodModal.name,
      categoryId: Number(prodModal.categoryId) || null,
      kitchenDeptId: Number(prodModal.kitchenDeptId) || null,
      image: prodModal.image || undefined,
      price: toPaise(prodModal.priceStr),
      purchasePrice: toPaise(prodModal.purchaseStr),
      gstRate: Number(prodModal.gstRate || 0),
      hsn: prodModal.hsn,
      vegType: prodModal.vegType,
      isAvailable: prodModal.isAvailable,
      isActive: prodModal.isActive,
      isFavorite: prodModal.isFavorite,
      variants: (prodModal.variants || []).filter((v: any) => v.name?.trim()).map((v: any) => ({
        kind: v.kind || 'portion', name: v.name, price: toPaise(v.priceStr)
      })),
      addonGroupIds: prodModal.addonGroupIds || []
    })
    toast('Product saved', 'ok')
    setProdModal(null)
    loadProducts(data.page)
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={`tab-btn ${tab === 'products' ? 'active' : ''}`} onClick={() => setTab('products')}>Products ({data.total})</button>
          <button className={`tab-btn ${tab === 'categories' ? 'active' : ''}`} onClick={() => setTab('categories')}>Categories ({cats.length})</button>
          <button className={`tab-btn ${tab === 'addons' ? 'active' : ''}`} onClick={() => setTab('addons')}>Add-ons & Toppings ({addons.length})</button>
        </div>
        <div className="row-wrap">
          {tab === 'products' && (
            <>
              <button className="btn btn-sm" onClick={async () => { const r = await rpcCall<any>('menu.importExcel'); if (r) { toast(`Imported ${r.imported} products`, 'ok'); loadMeta(); loadProducts(1) } }}><Upload size={14} /> Import Excel</button>
              <button className="btn btn-sm" onClick={async () => { const r = await rpcCall<any>('menu.exportExcel'); if (r) toast(`Exported ${r.count} products`, 'ok') }}><Download size={14} /> Excel</button>
              <button className="btn btn-sm" onClick={async () => { const r = await rpcCall<any>('menu.exportPdf'); if (r) toast(`Exported PDF (${r.count} items)`, 'ok') }}><FileText size={14} /> PDF</button>
              <button className="btn btn-sm btn-primary" onClick={openNewProduct}><Plus size={14} /> Add Product</button>
            </>
          )}
          {tab === 'categories' && <button className="btn btn-sm btn-primary" onClick={() => setCatModal({ name: '', kitchenDeptId: depts[0]?.id || '', sort: cats.length })}><Plus size={14} /> Add Category</button>}
          {tab === 'addons' && <button className="btn btn-sm btn-primary" onClick={() => setAddonModal({ name: 'Extra Toppings', addons: [{ name: 'Extra Cheese', priceStr: '40' }] })}><Plus size={14} /> Add Add-on Group</button>}
        </div>
      </div>

      {tab === 'products' && (
        <>
          <div className="row-wrap">
            <input className="input" style={{ maxWidth: 320 }} placeholder="Search name, code, barcode..." value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="select" style={{ maxWidth: 200 }} value={catFilter} onChange={(e) => setCatFilter(Number(e.target.value))}>
              <option value={0}>All Categories</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {selected.length > 0 && (
              <div className="row">
                <span className="badge b-orange">{selected.length} selected</span>
                <button className="btn btn-sm" onClick={async () => { await rpcCall('menu.bulkUpdate', { ids: selected, isAvailable: false }); setSelected([]); loadProducts(data.page) }}>Mark Out of Stock</button>
                <button className="btn btn-sm" onClick={async () => { await rpcCall('menu.bulkUpdate', { ids: selected, isAvailable: true }); setSelected([]); loadProducts(data.page) }}>Mark Available</button>
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ width: 32 }}><input type="checkbox" checked={selected.length > 0 && selected.length === data.items.length} onChange={(e) => setSelected(e.target.checked ? data.items.map((x) => x.id) : [])} /></th>
                  <th>Code</th><th>Product</th><th>Category</th><th>Kitchen Dept</th><th className="r">Price</th><th className="r">GST %</th><th>Status</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id}>
                    <td><input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))} /></td>
                    <td><b>{p.code}</b>{p.barcode ? <div style={{ fontSize: 11, color: 'var(--muted)' }}>{p.barcode}</div> : null}</td>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        {p.image ? (
                          <img src={p.image} alt={p.name} style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 7, border: '1px solid var(--border)', flexShrink: 0 }} />
                        ) : (
                          <div style={{ width: 38, height: 38, borderRadius: 7, background: '#f1f5f9', border: '1px dashed #cbd5e1', display: 'grid', placeItems: 'center', color: '#94a3b8', flexShrink: 0 }}>
                            <ImagePlus size={15} />
                          </div>
                        )}
                        <div>
                          <div className="row" style={{ gap: 6 }}>
                            <span className={`veg-dot ${p.vegType}`} />
                            <b>{p.name}</b>
                            {!!p.isFavorite && <Star size={12} fill="#f97316" color="#f97316" />}
                          </div>
                          {p.variants?.length > 0 && <div style={{ fontSize: 11, color: 'var(--muted)' }}>Variants: {p.variants.map((v: any) => `${v.name} ${fmtMoney(v.price)}`).join(', ')}</div>}
                        </div>
                      </div>
                    </td>
                    <td>{p.categoryName || '-'}</td>
                    <td>{p.kitchenDeptName || '-'}</td>
                    <td className="r"><b>{fmtMoney(p.price)}</b></td>
                    <td className="r">{p.gstRate}%</td>
                    <td><span className={`badge ${p.isAvailable ? 'b-green' : 'b-red'}`}>{p.isAvailable ? 'Available' : 'Out of Stock'}</span></td>
                    <td>
                      <div className="row">
                        <button className="btn btn-sm" onClick={() => openEditProduct(p)}><Edit3 size={13} /></button>
                        <button className="btn btn-sm btn-danger" onClick={async () => { if (confirm(`Delete ${p.name}?`)) { await rpcCall('menu.deleteProduct', { id: p.id }); loadProducts(data.page) } }}><Trash2 size={13} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.total > 50 && (
            <div className="between">
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Page {data.page} of {Math.ceil(data.total / 50)} ({data.total} products)</span>
              <div className="row">
                <button className="btn btn-sm" disabled={data.page <= 1} onClick={() => loadProducts(data.page - 1)}>Prev</button>
                <button className="btn btn-sm" disabled={data.page * 50 >= data.total} onClick={() => loadProducts(data.page + 1)}>Next</button>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'categories' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Category</th><th>Kitchen Department</th><th className="r">Products</th><th>Actions</th></tr></thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td>{c.kitchenDeptName || '-'}</td>
                  <td className="r">{c.productCount}</td>
                  <td>
                    <button className="btn btn-sm" onClick={() => setCatModal({ id: c.id, name: c.name, kitchenDeptId: c.kitchenDeptId || '', sort: c.sort })}><Edit3 size={13} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'addons' && (
        <div className="grid grid-3">
          {addons.map((g) => (
            <div key={g.id} className="card col">
              <div className="between"><b>{g.name}</b><button className="btn btn-sm" onClick={() => setAddonModal({ ...g, addons: g.addons.map((a: any) => ({ ...a, priceStr: String(toRupees(a.price)) })) })}><Edit3 size={13} /></button></div>
              {g.addons.map((a: any) => <div key={a.id} className="between" style={{ fontSize: 13 }}><span>{a.name}</span><b>{fmtMoney(a.price)}</b></div>)}
            </div>
          ))}
        </div>
      )}

      {prodModal && (
        <Modal title={prodModal.id ? 'Edit Product' : 'Add Product'} wide onClose={() => setProdModal(null)}
          footer={<><button className="btn" onClick={() => setProdModal(null)}>Cancel</button><button className="btn btn-primary" onClick={saveProduct}>Save Product</button></>}
        >
          {pf.photo !== false && (
            <div className="row" style={{ gap: 14, padding: 10, background: '#f8fafc', border: '1px solid var(--border)', borderRadius: 10 }}>
              {prodModal.image ? (
                <img src={prodModal.image} alt="Product preview" style={{ width: 76, height: 76, objectFit: 'cover', borderRadius: 9, border: '1.5px solid var(--orange)' }} />
              ) : (
                <div style={{ width: 76, height: 76, borderRadius: 9, background: '#fff', border: '1.5px dashed #cbd5e1', display: 'grid', placeItems: 'center', color: '#94a3b8' }}>
                  <ImagePlus size={26} />
                </div>
              )}
              <div className="col" style={{ gap: 6, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>Item Photo (Dish Image)</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>Upload JPG / PNG / WebP photo — automatically resized for fast POS & QR menu display.</div>
                <div className="row">
                  <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
                    <Upload size={13} /> {prodModal.image ? 'Change Photo' : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        try {
                          const dataUrl = await compressImageFile(file)
                          setProdModal((m: any) => ({ ...m, image: dataUrl }))
                          toast('Photo attached', 'ok')
                        } catch (err) {
                          toast((err as Error).message, 'err')
                        }
                        e.target.value = ''
                      }}
                    />
                  </label>
                  {prodModal.image && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => setProdModal({ ...prodModal, image: '' })}>
                      <X size={13} /> Remove Photo
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className="grid grid-3">
            <div><label className="label">Code *</label><input className="input" value={prodModal.code} onChange={(e) => setProdModal({ ...prodModal, code: e.target.value })} /></div>
            {pf.barcode !== false && <div><label className="label">Barcode</label><input className="input" value={prodModal.barcode || ''} onChange={(e) => setProdModal({ ...prodModal, barcode: e.target.value })} /></div>}
            {pf.vegType !== false && <div><label className="label">Veg / Non-Veg</label><select className="select" value={prodModal.vegType} onChange={(e) => setProdModal({ ...prodModal, vegType: e.target.value })}><option value="veg">Veg</option><option value="nonveg">Non-Veg</option><option value="egg">Egg</option></select></div>}
            <div style={{ gridColumn: '1/3' }}><label className="label">Product Name *</label><input className="input" value={prodModal.name} onChange={(e) => setProdModal({ ...prodModal, name: e.target.value })} /></div>
            {pf.category !== false && <div><label className="label">Category</label><select className="select" value={prodModal.categoryId || ''} onChange={(e) => setProdModal({ ...prodModal, categoryId: e.target.value })}><option value="">-- None --</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
            <div><label className="label">Selling Price (₹) *</label><input className="input" type="number" step="0.01" value={prodModal.priceStr} onChange={(e) => setProdModal({ ...prodModal, priceStr: e.target.value })} /></div>
            {pf.purchasePrice !== false && <div><label className="label">Purchase / Food Cost (₹)</label><input className="input" type="number" step="0.01" value={prodModal.purchaseStr} onChange={(e) => setProdModal({ ...prodModal, purchaseStr: e.target.value })} /></div>}
            {pf.gstRate !== false && <div><label className="label">GST %</label><input className="input" type="number" step="0.5" value={prodModal.gstRate} onChange={(e) => setProdModal({ ...prodModal, gstRate: e.target.value })} /></div>}
            {pf.hsn !== false && <div><label className="label">HSN Code</label><input className="input" value={prodModal.hsn || ''} onChange={(e) => setProdModal({ ...prodModal, hsn: e.target.value })} /></div>}
            {pf.kitchenDept !== false && <div><label className="label">Kitchen Department</label><select className="select" value={prodModal.kitchenDeptId || ''} onChange={(e) => setProdModal({ ...prodModal, kitchenDeptId: e.target.value })}><option value="">Use Category Default</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>}
            <div className="row" style={{ paddingTop: 22 }}>
              <label className="row"><input type="checkbox" checked={!!prodModal.isAvailable} onChange={(e) => setProdModal({ ...prodModal, isAvailable: e.target.checked })} /> Available</label>
              <label className="row"><input type="checkbox" checked={!!prodModal.isFavorite} onChange={(e) => setProdModal({ ...prodModal, isFavorite: e.target.checked })} /> Favorite</label>
            </div>
          </div>
          {pf.variants !== false && (
            <div>
              <div className="between"><label className="label">Variants (Half / Full / Small / Medium / Large)</label><button className="btn btn-sm" onClick={() => setProdModal({ ...prodModal, variants: [...(prodModal.variants || []), { kind: 'portion', name: 'Half', priceStr: '' }] })}>+ Variant</button></div>
              {(prodModal.variants || []).map((vr: any, idx: number) => (
                <div key={idx} className="row" style={{ marginTop: 6 }}>
                  <input className="input" placeholder="Variant name (Half / Full / Large)" value={vr.name} onChange={(e) => setProdModal({ ...prodModal, variants: prodModal.variants.map((x: any, i: number) => i === idx ? { ...x, name: e.target.value } : x) })} />
                  <input className="input" style={{ maxWidth: 140 }} type="number" placeholder="Price ₹" value={vr.priceStr} onChange={(e) => setProdModal({ ...prodModal, variants: prodModal.variants.map((x: any, i: number) => i === idx ? { ...x, priceStr: e.target.value } : x) })} />
                  <button className="btn btn-sm btn-danger" onClick={() => setProdModal({ ...prodModal, variants: prodModal.variants.filter((_: any, i: number) => i !== idx) })}><Trash2 size={13} /></button>
                </div>
              ))}
            </div>
          )}
          {pf.addons !== false && addons.length > 0 && (
            <div>
              <label className="label">Attached Add-on Groups</label>
              <div className="row-wrap">
                {addons.map((g) => (
                  <label key={g.id} className="row" style={{ fontSize: 13 }}>
                    <input type="checkbox" checked={(prodModal.addonGroupIds || []).includes(g.id)} onChange={(e) => setProdModal({ ...prodModal, addonGroupIds: e.target.checked ? [...(prodModal.addonGroupIds || []), g.id] : prodModal.addonGroupIds.filter((x: number) => x !== g.id) })} />
                    {g.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </Modal>
      )}

      {catModal && (
        <Modal title={catModal.id ? 'Edit Category' : 'Add Category'} onClose={() => setCatModal(null)}
          footer={<><button className="btn" onClick={() => setCatModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => { await rpcCall('menu.saveCategory', { ...catModal, kitchenDeptId: Number(catModal.kitchenDeptId) || null }); setCatModal(null); loadMeta() }}>Save</button></>}
        >
          <div><label className="label">Category Name</label><input className="input" autoFocus value={catModal.name} onChange={(e) => setCatModal({ ...catModal, name: e.target.value })} /></div>
          <div><label className="label">Kitchen Department</label><select className="select" value={catModal.kitchenDeptId || ''} onChange={(e) => setCatModal({ ...catModal, kitchenDeptId: e.target.value })}><option value="">-- Select --</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
        </Modal>
      )}

      {addonModal && (
        <Modal title="Add-on / Toppings Group" onClose={() => setAddonModal(null)}
          footer={<><button className="btn" onClick={() => setAddonModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('menu.saveAddonGroup', { id: addonModal.id, name: addonModal.name, addons: addonModal.addons.map((a: any) => ({ name: a.name, price: toPaise(a.priceStr) })) })
            setAddonModal(null); loadMeta()
          }}>Save Group</button></>}
        >
          <div><label className="label">Group Name</label><input className="input" value={addonModal.name} onChange={(e) => setAddonModal({ ...addonModal, name: e.target.value })} /></div>
          <div className="between"><label className="label">Options</label><button className="btn btn-sm" onClick={() => setAddonModal({ ...addonModal, addons: [...addonModal.addons, { name: '', priceStr: '0' }] })}>+ Option</button></div>
          {addonModal.addons.map((a: any, i: number) => (
            <div key={i} className="row">
              <input className="input" placeholder="Topping name" value={a.name} onChange={(e) => setAddonModal({ ...addonModal, addons: addonModal.addons.map((x: any, j: number) => j === i ? { ...x, name: e.target.value } : x) })} />
              <input className="input" style={{ maxWidth: 120 }} type="number" placeholder="Price ₹" value={a.priceStr} onChange={(e) => setAddonModal({ ...addonModal, addons: addonModal.addons.map((x: any, j: number) => j === i ? { ...x, priceStr: e.target.value } : x) })} />
            </div>
          ))}
        </Modal>
      )}
    </div>
  )
}
