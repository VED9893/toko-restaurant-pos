import React, { useEffect, useState } from 'react'
import {
  Search, Star, Plus, Minus, Trash2, Printer, Send, PauseCircle, CreditCard,
  Scissors, XCircle, Save, Percent, MessageSquare, Users, ArrowRightLeft, LayoutGrid, List
} from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise, toRupees } from '@shared/money'
import { ORDER_TYPES, ORDER_TYPE_LABELS, type OrderType, type PaymentMethod } from '@shared/types'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function PosPage() {
  const activeOrderId = useAppStore((s) => s.activeOrderId)
  const openPosOrder = useAppStore((s) => s.openPosOrder)
  const toast = useAppStore((s) => s.toast)

  // Left panel
  const [tableSystemEnabled, setTableSystemEnabled] = useState(true)
  const [orderType, setOrderType] = useState<OrderType>('dine_in')
  const [floors, setFloors] = useState<any[]>([])
  const [floorId, setFloorId] = useState<number>(0)
  const [tables, setTables] = useState<any[]>([])
  const [activeOrders, setActiveOrders] = useState<any[]>([])

  // Center panel
  const [categories, setCategories] = useState<any[]>([])
  const [addonGroups, setAddonGroups] = useState<any[]>([])
  const [catId, setCatId] = useState<number>(0)
  const [vegFilter, setVegFilter] = useState<string>('all')
  const [favOnly, setFavOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [products, setProducts] = useState<any[]>([])
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => (localStorage.getItem('toko_pos_view') === 'list' ? 'list' : 'grid'))
  const [gridCols, setGridCols] = useState<1 | 2 | 3 | 4>(() => {
    const n = Number(localStorage.getItem('toko_pos_cols'))
    return n === 1 || n === 2 || n === 3 || n === 4 ? n : 4
  })

  // Right panel
  const [order, setOrder] = useState<any>(null)
  const [customers, setCustomers] = useState<any[]>([])
  const [waiters, setWaiters] = useState<any[]>([])

  // Modals
  const [pickProduct, setPickProduct] = useState<any>(null)
  const [pickVariantId, setPickVariantId] = useState<number | null>(null)
  const [pickAddons, setPickAddons] = useState<number[]>([])
  const [pickNote, setPickNote] = useState('')

  const [itemEdit, setItemEdit] = useState<any>(null)
  const [billDiscModal, setBillDiscModal] = useState(false)
  const [discType, setDiscType] = useState<'percent' | 'flat'>('percent')
  const [discVal, setDiscVal] = useState('')
  const [discReason, setDiscReason] = useState('')

  const [payModal, setPayModal] = useState(false)
  const [payRows, setPayRows] = useState<{ method: PaymentMethod; amountStr: string; reference: string }[]>([
    { method: 'cash', amountStr: '', reference: '' }
  ])
  const [payIsGst, setPayIsGst] = useState(true)
  const [payCredit, setPayCredit] = useState(false)

  const [splitModal, setSplitModal] = useState(false)
  const [splitMode, setSplitMode] = useState<'equal' | 'amount' | 'items'>('equal')
  const [splitParts, setSplitParts] = useState(2)
  const [splitAmounts, setSplitAmounts] = useState<string[]>(['', ''])
  const [splitPickedIds, setSplitPickedIds] = useState<number[]>([])

  const [transferModal, setTransferModal] = useState(false)
  const [transferTableId, setTransferTableId] = useState(0)
  const [billPreview, setBillPreview] = useState<{ invoiceId: number; invoiceNo: string; html: string } | null>(null)
  const [sf, setSf] = useState<any>({})

  async function loadSideData() {
    const [fl, tb, ao, cats, ags, custs, stf, posCfg, fCfg] = await Promise.all([
      rpcCall<any[]>('floors.list'),
      rpcCall<any[]>('tables.list'),
      rpcCall<any[]>('orders.list', { status: 'active' }),
      rpcCall<any[]>('menu.categories'),
      rpcCall<any[]>('menu.addonGroups'),
      rpcCall<any[]>('customers.list', { limit: 100 }),
      rpcCall<any[]>('staff.list'),
      rpcCall<any>('settings.get', { key: 'pos' }).catch(() => ({ tableSystemEnabled: true })),
      rpcCall<any>('settings.get', { key: 'fields' }).catch(() => ({}))
    ])
    const tblOn = posCfg?.tableSystemEnabled !== false
    setTableSystemEnabled(tblOn)
    setSf(fCfg?.sale || {})
    if (!tblOn) setOrderType((cur) => (cur === 'dine_in' ? 'takeaway' : cur))
    setFloors(fl); setTables(tb); setActiveOrders(ao); setCategories(cats); setAddonGroups(ags)
    setCustomers(custs); setWaiters(stf)
  }

  async function loadProducts() {
    const r = await rpcCall<any>('menu.products', {
      search, categoryId: catId || undefined, vegType: vegFilter, favoritesOnly: favOnly, pageSize: 120
    })
    setProducts(r.items)
  }

  async function loadOrder(oid: number | null) {
    if (!oid) { setOrder(null); return }
    try {
      const d = await rpcCall<any>('orders.get', { orderId: oid })
      setOrder(d)
      setOrderType(d.order_type)
    } catch {
      setOrder(null)
    }
  }

  useEffect(() => {
    loadSideData()
    const off = window.toko.onEvent((e) => {
      if (['tables.changed', 'orders.changed', 'menu.changed'].includes(e.type)) {
        loadSideData()
        if (useAppStore.getState().activeOrderId) loadOrder(useAppStore.getState().activeOrderId)
      }
    })
    return off
  }, [])

  useEffect(() => { loadProducts() }, [search, catId, vegFilter, favOnly])
  useEffect(() => { loadOrder(activeOrderId) }, [activeOrderId])

  async function ensureOrder(typeOverride?: OrderType, tableIdOverride?: number | null): Promise<number> {
    if (order && !typeOverride && !tableIdOverride) return order.id
    const o = await rpcCall<any>('orders.create', {
      orderType: typeOverride || orderType,
      tableId: tableIdOverride ?? undefined
    })
    openPosOrder(o.id, tableIdOverride ?? null)
    setOrder(o)
    return o.id
  }

  async function selectTable(t: any) {
    setOrderType('dine_in')
    if (t.orderId) {
      openPosOrder(t.orderId, t.id)
    } else {
      const o = await rpcCall<any>('orders.create', { orderType: 'dine_in', tableId: t.id })
      openPosOrder(o.id, t.id)
      setOrder(o)
    }
  }

  async function handleProductClick(p: any) {
    if (!p.isAvailable) { toast(`${p.name} is out of stock`, 'err'); return }
    if (p.variants?.length > 0 || p.addonGroupIds?.length > 0) {
      setPickProduct(p)
      setPickVariantId(p.variants?.find((v: any) => v.isDefault)?.id ?? p.variants?.[0]?.id ?? null)
      setPickAddons([])
      setPickNote('')
      return
    }
    const oid = await ensureOrder()
    const updated = await rpcCall<any>('orders.addItem', { orderId: oid, productId: p.id, qty: 1 })
    setOrder(updated)
  }

  async function confirmPickProduct() {
    const oid = await ensureOrder()
    const updated = await rpcCall<any>('orders.addItem', {
      orderId: oid,
      productId: pickProduct.id,
      variantId: pickVariantId,
      qty: 1,
      addons: pickAddons.map((id) => ({ addonId: id, qty: 1 })),
      note: pickNote
    })
    setOrder(updated)
    setPickProduct(null)
  }

  async function handleSendKot(print: boolean) {
    if (!order) return
    const res = await rpcCall<any>('kot.send', { orderId: order.id, print })
    setOrder(res.order)
    toast(`Sent ${res.kots.length} KOT(s): ${res.kots.map((k: any) => k.kotNo).join(', ')}`, 'ok')
  }

  function openPayment() {
    if (!order || !order.calc?.grandTotal) { toast('Add items to cart first', 'err'); return }
    setPayRows([{ method: 'cash', amountStr: String(toRupees(order.calc.grandTotal)), reference: '' }])
    setPayCredit(false)
    setPayModal(true)
  }

  async function confirmPayment() {
    if (!order) return
    const payments = payRows
      .filter((r) => Number(r.amountStr) > 0)
      .map((r) => ({ method: r.method, amount: toPaise(r.amountStr), reference: r.reference }))
    const res = await rpcCall<any>('billing.settleOrder', {
      orderId: order.id,
      isGst: payIsGst,
      payments,
      settleAsCredit: payCredit,
      print: true
    })
    toast(`Bill ${res.invoice.invoice_no} settled (${fmtMoney(res.invoice.grand_total)})`, 'ok')
    setPayModal(false)
    if (res.html) {
      setBillPreview({ invoiceId: res.invoiceId, invoiceNo: res.invoice.invoice_no, html: res.html })
    }
    openPosOrder(null)
    setOrder(null)
    loadSideData()
  }

  async function confirmSplit() {
    if (!order) return
    if (splitMode === 'equal') {
      const invs = await rpcCall<any[]>('billing.splitBill', { orderId: order.id, mode: 'equal', parts: splitParts })
      toast(`Created ${invs.length} split bills! Settle them from Billing.`, 'ok')
    } else if (splitMode === 'amount') {
      const amounts = splitAmounts.map((s, i) => ({ label: `Split ${i + 1}`, amount: toPaise(s) }))
      const invs = await rpcCall<any[]>('billing.splitBill', { orderId: order.id, mode: 'amount', amounts })
      toast(`Created ${invs.length} split bills!`, 'ok')
    } else {
      const selected = order.items.filter((i: any) => splitPickedIds.includes(i.id) && i.status !== 'cancelled' && i.qty > i.invoiced_qty)
      const rest = order.items.filter((i: any) => !splitPickedIds.includes(i.id) && i.status !== 'cancelled' && i.qty > i.invoiced_qty)
      const groups: any[] = []
      if (selected.length) groups.push({ label: 'Split 1', items: selected.map((i: any) => ({ orderItemId: i.id, qty: i.qty - i.invoiced_qty })) })
      if (rest.length) groups.push({ label: 'Split 2', items: rest.map((i: any) => ({ orderItemId: i.id, qty: i.qty - i.invoiced_qty })) })
      const invs = await rpcCall<any[]>('billing.splitBill', { orderId: order.id, mode: 'items', itemGroups: groups })
      toast(`Split into ${invs.length} invoices!`, 'ok')
    }
    setSplitModal(false)
    loadOrder(order.id)
    loadSideData()
  }

  const visibleTables = floorId ? tables.filter((t) => t.floorId === floorId) : tables
  const activeCartItems = (order?.items || []).filter((i: any) => i.status !== 'cancelled')
  const pendingKotCount = activeCartItems.filter((i: any) => i.status === 'pending').length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="pos-layout" style={!tableSystemEnabled ? { gridTemplateColumns: '1fr 415px' } : undefined}>
        {/* ───────── LEFT PANEL: Mode + Floors + Tables / Active Orders (hidden when Table System OFF) ───────── */}
        {tableSystemEnabled && (
          <div className="pos-left">
            <div style={{ padding: 8, borderBottom: '1px solid var(--border)', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
              {ORDER_TYPES.map((t) => (
                <button
                  key={t}
                  className={`btn btn-sm ${orderType === t ? 'btn-primary' : ''}`}
                  style={{ padding: '4px 6px', fontSize: 11.5 }}
                  onClick={async () => {
                    setOrderType(t)
                    if (t !== 'dine_in') {
                      const o = await rpcCall<any>('orders.create', { orderType: t })
                      openPosOrder(o.id)
                      setOrder(o)
                    }
                  }}
                >
                  {ORDER_TYPE_LABELS[t]}
                </button>
              ))}
            </div>

            {orderType === 'dine_in' ? (
              <>
                <div style={{ padding: 8, borderBottom: '1px solid var(--border)', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button className={`btn btn-sm ${floorId === 0 ? 'btn-navy' : ''}`} onClick={() => setFloorId(0)}>All</button>
                  {floors.map((f) => (
                    <button key={f.id} className={`btn btn-sm ${floorId === f.id ? 'btn-navy' : ''}`} onClick={() => setFloorId(f.id)}>
                      {f.name}
                    </button>
                  ))}
                </div>
                <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, alignContent: 'start' }}>
                  {visibleTables.map((t) => {
                    const sel = order?.table_id === t.id
                    const occ = t.status === 'occupied'
                    const bg = sel
                      ? (occ ? '#dc2626' : 'var(--orange)')
                      : occ
                        ? '#fee2e2'
                        : t.status === 'reserved'
                          ? '#dbeafe'
                          : '#f0fdf4'
                    const col = sel ? '#fff' : occ ? '#991b1b' : '#0f172a'
                    const bdr = sel ? (occ ? '#991b1b' : 'var(--orange)') : occ ? '#dc2626' : t.status === 'reserved' ? '#3b82f6' : '#22c55e'
                    return (
                      <button
                        key={t.id}
                        onClick={() => selectTable(t)}
                        style={{
                          background: bg, color: col, border: `2px solid ${bdr}`,
                          borderRadius: 9, padding: '8px 6px', cursor: 'pointer', textAlign: 'left'
                        }}
                      >
                        <div style={{ fontWeight: 800, fontSize: 14 }}>{t.number}</div>
                        <div style={{ fontSize: 10.5, opacity: 0.9, fontWeight: occ ? 700 : 500 }}>{occ ? fmtMoney(t.runningSubtotal) : `${t.capacity} seats`}</div>
                      </button>
                    )
                  })}
                </div>
              </>
            ) : (
              <div style={{ flex: 1, overflowY: 'auto', padding: 8 }} className="col">
                <button className="btn btn-primary btn-sm" onClick={async () => { const o = await rpcCall<any>('orders.create', { orderType }); openPosOrder(o.id); setOrder(o) }}>
                  <Plus size={14} /> New {ORDER_TYPE_LABELS[orderType]}
                </button>
                {activeOrders.filter((o) => o.orderType === orderType).map((o) => (
                  <button
                    key={o.id}
                    className={`btn btn-sm ${order?.id === o.id ? 'btn-navy' : ''}`}
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => openPosOrder(o.id)}
                  >
                    <span>{o.orderNo}</span>
                    <span>{fmtMoney(o.subtotal)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ───────── CENTER PANEL: Search, Filters, Categories, Product Grid ───────── */}
        <div className="pos-center">
          <div className="row">
            {!tableSystemEnabled && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, background: '#fff', border: '1px solid var(--border)', borderRadius: 7, padding: 2, flexShrink: 0 }}>
                {(['takeaway', 'delivery'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={async () => {
                      setOrderType(t)
                      const o = await rpcCall<any>('orders.create', { orderType: t })
                      openPosOrder(o.id)
                      setOrder(o)
                    }}
                    style={{
                      border: 0, borderRadius: 5, padding: '4px 7px', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                      background: orderType === t ? 'var(--orange)' : 'transparent',
                      color: orderType === t ? '#fff' : 'var(--muted)'
                    }}
                  >
                    {t === 'takeaway' ? 'Counter' : 'Delivery'}
                  </button>
                ))}
              </div>
            )}
            <div style={{ position: 'relative', flex: 1 }}>
              <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--muted)' }} />
              <input
                className="input"
                style={{ paddingLeft: 32 }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && search.trim()) {
                    const hit = await rpcCall<any>('menu.findByBarcode', { barcode: search.trim() })
                    if (hit?.product) {
                      const oid = await ensureOrder()
                      const u = await rpcCall<any>('orders.addItem', { orderId: oid, productId: hit.product.id, variantId: hit.variant?.id })
                      setOrder(u)
                      setSearch('')
                    }
                  }
                }}
                placeholder="Search dish name, code, or scan barcode + Enter..."
              />
            </div>
            {sf.vegFilter !== false && (
              <>
                <button className={`btn btn-sm ${vegFilter === 'all' ? 'btn-navy' : ''}`} onClick={() => setVegFilter('all')}>All</button>
                <button className={`btn btn-sm ${vegFilter === 'veg' ? 'btn-green' : ''}`} onClick={() => setVegFilter('veg')}>Veg</button>
                <button className={`btn btn-sm ${vegFilter === 'nonveg' ? 'btn-danger' : ''}`} onClick={() => setVegFilter('nonveg')}>Non-Veg</button>
              </>
            )}
            {sf.favFilter !== false && <button className={`btn btn-sm ${favOnly ? 'btn-primary' : ''}`} onClick={() => setFavOnly(!favOnly)}><Star size={14} /> Fav</button>}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, background: '#fff', border: '1px solid var(--border)', borderRadius: 7, padding: 2 }}>
              <button
                type="button"
                title="Grid View"
                onClick={() => { setViewMode('grid'); localStorage.setItem('toko_pos_view', 'grid') }}
                style={{ border: 0, borderRadius: 5, padding: '3px 5px', cursor: 'pointer', display: 'grid', placeItems: 'center', background: viewMode === 'grid' ? 'var(--navy)' : 'transparent', color: viewMode === 'grid' ? '#fff' : 'var(--muted)' }}
              >
                <LayoutGrid size={13} />
              </button>
              <button
                type="button"
                title="List View"
                onClick={() => { setViewMode('list'); localStorage.setItem('toko_pos_view', 'list') }}
                style={{ border: 0, borderRadius: 5, padding: '3px 5px', cursor: 'pointer', display: 'grid', placeItems: 'center', background: viewMode === 'list' ? 'var(--navy)' : 'transparent', color: viewMode === 'list' ? '#fff' : 'var(--muted)' }}
              >
                <List size={13} />
              </button>
              <span style={{ width: 1, height: 14, background: 'var(--border)', margin: '0 2px' }} />
              {([1, 2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => { setGridCols(n); localStorage.setItem('toko_pos_cols', String(n)) }}
                  style={{
                    border: 0, borderRadius: 5, padding: '2px 5px', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    background: gridCols === n ? 'var(--orange)' : 'transparent',
                    color: gridCols === n ? '#fff' : 'var(--muted)'
                  }}
                >
                  {n}x
                </button>
              ))}
            </div>
          </div>

          <div className="row" style={{ overflowX: 'auto', paddingBottom: 4, flexShrink: 0 }}>
            <button className={`btn btn-sm ${catId === 0 ? 'btn-primary' : ''}`} style={{ whiteSpace: 'nowrap' }} onClick={() => setCatId(0)}>All Categories</button>
            {categories.map((c) => (
              <button key={c.id} className={`btn btn-sm ${catId === c.id ? 'btn-primary' : ''}`} style={{ whiteSpace: 'nowrap' }} onClick={() => setCatId(c.id)}>
                {c.name}
              </button>
            ))}
          </div>

          <div
            className="pos-grid"
            style={{
              flex: 1,
              gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
              gap: viewMode === 'list' ? 6 : 8
            }}
          >
            {products.map((p) =>
              viewMode === 'list' ? (
                <button
                  key={p.id}
                  className={`prod-card ${!p.isAvailable ? 'oos' : ''}`}
                  style={{ flexDirection: 'row', alignItems: 'center', minHeight: 50, padding: '7px 10px', gap: 10 }}
                  onClick={() => handleProductClick(p)}
                >
                  {p.image && (
                    <img
                      src={p.image}
                      alt={p.name}
                      style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                    />
                  )}
                  <span className={`veg-dot ${p.vegType}`} />
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--navy)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.name}
                    </div>
                    {p.variants?.length > 0 && <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>{p.variants.length} sizes</div>}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {!!p.isFavorite && <Star size={12} fill="#f97316" color="#f97316" />}
                    <span style={{ fontWeight: 800, color: 'var(--orange)', fontSize: 16.5 }}>{fmtMoney(p.price)}</span>
                  </div>
                </button>
              ) : (
                <button key={p.id} className={`prod-card ${!p.isAvailable ? 'oos' : ''}`} onClick={() => handleProductClick(p)}>
                  {p.image && (
                    <img
                      src={p.image}
                      alt={p.name}
                      style={{
                        width: '100%',
                        height: gridCols === 1 ? 120 : gridCols === 2 ? 96 : gridCols === 3 ? 80 : 66,
                        objectFit: 'cover',
                        borderRadius: 7,
                        marginBottom: 6
                      }}
                    />
                  )}
                  <div className="between" style={{ width: '100%', alignItems: 'flex-start' }}>
                    <span className={`veg-dot ${p.vegType}`} />
                    {!!p.isFavorite && <Star size={13} fill="#f97316" color="#f97316" />}
                  </div>
                  <div style={{ fontWeight: 700, fontSize: gridCols === 1 ? 15 : 13, lineHeight: 1.25, margin: '6px 0', color: 'var(--navy)' }}>{p.name}</div>
                  <div className="between" style={{ width: '100%' }}>
                    <span style={{ fontWeight: 800, color: 'var(--orange)', fontSize: gridCols === 1 ? 19 : gridCols === 2 ? 17.5 : 16 }}>{fmtMoney(p.price)}</span>
                    {p.variants?.length > 0 && <span style={{ fontSize: 10, color: 'var(--muted)' }}>{p.variants.length} sizes</span>}
                  </div>
                </button>
              )
            )}
            {products.length === 0 && (
              <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 40, color: 'var(--muted)' }}>
                No products found. Add dishes in <b>Menu Master</b>.
              </div>
            )}
          </div>
        </div>

        {/* ───────── RIGHT PANEL: Cart, Item Controls, Totals ───────── */}
        <div className="pos-right">
          <div style={{ padding: '10px 12px', background: 'var(--navy)', color: '#fff' }}>
            <div className="between">
              <div>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {order ? `${order.order_no}${order.tableLabel ? ` • Table ${order.tableLabel}` : ''}` : 'No Active Order'}
                </div>
                <div style={{ fontSize: 11, color: '#cbd5e1' }}>
                  {order ? `${ORDER_TYPE_LABELS[order.order_type as OrderType]} • ${order.status.toUpperCase()}` : 'Select a table or tap any dish'}
                </div>
              </div>
              {order && (
                <div className="row">
                  {order.order_type === 'dine_in' && sf.transferBtn !== false && (
                    <button className="btn btn-sm" title="Change Table" onClick={() => { setTransferTableId(0); setTransferModal(true) }}>
                      <ArrowRightLeft size={13} />
                    </button>
                  )}
                  {sf.discountBtn !== false && (
                    <button className="btn btn-sm" title="Bill Discount" onClick={() => { setDiscVal(String(order.discount_value || '')); setDiscReason(order.discount_reason || ''); setBillDiscModal(true) }}>
                      <Percent size={13} />
                    </button>
                  )}
                </div>
              )}
            </div>
            {order && (sf.waiter !== false || sf.customer !== false) && (
              <div className="grid grid-2" style={{ gap: 6, marginTop: 8 }}>
                {sf.waiter !== false && (
                  <select
                    className="select"
                    style={{ padding: '4px 8px', fontSize: 12 }}
                    value={order.waiter_id || ''}
                    onChange={async (e) => setOrder(await rpcCall('orders.updateMeta', { orderId: order.id, waiterId: Number(e.target.value) || null }))}
                  >
                    <option value="">Waiter: Unassigned</option>
                    {waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                )}
                {sf.customer !== false && (
                  <select
                    className="select"
                    style={{ padding: '4px 8px', fontSize: 12 }}
                    value={order.customer_id || ''}
                    onChange={async (e) => {
                      const cid = Number(e.target.value) || null
                      const c = customers.find((x) => x.id === cid)
                      setOrder(await rpcCall('orders.updateMeta', { orderId: order.id, customerId: cid, customerName: c?.name || '', customerPhone: c?.phone || '' }))
                    }}
                  >
                    <option value="">Walk-in Customer</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name} {c.phone ? `(${c.phone})` : ''}</option>)}
                  </select>
                )}
              </div>
            )}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 6, gap: 5 }} className="col">
            {activeCartItems.length === 0 && (
              <div style={{ textAlign: 'center', color: 'var(--muted)', padding: 30, fontSize: 13 }}>Cart is empty</div>
            )}
            {activeCartItems.map((it: any) => {
              const addonText = it.addons?.length > 0 ? ` | + ${it.addons.map((a: any) => a.name).join(', ')}` : ''
              const noteText = it.note ? ` | * ${it.note}` : ''
              const fullTitle = `${it.name}${it.variant_name ? ` (${it.variant_name})` : ''} [${it.status === 'pending' ? 'NEW' : 'KOT'}]${addonText}${noteText}`
              return (
                <div
                  key={it.id}
                  title={fullTitle}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 7px',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    background: it.status === 'pending' ? '#fff7ed' : '#fff',
                    minHeight: 38
                  }}
                >
                  {it.productImage ? (
                    <img
                      src={it.productImage}
                      alt={it.name}
                      style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 5, flexShrink: 0, border: '1px solid var(--border)' }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 28, height: 28, borderRadius: 5, flexShrink: 0,
                        background: it.status === 'pending' ? '#ffedd5' : '#f1f5f9',
                        color: it.status === 'pending' ? '#c2410c' : '#64748b',
                        display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 800
                      }}
                    >
                      {String(it.name || '?').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <span
                    title={it.status === 'pending' ? 'NEW (Not sent to KOT)' : 'Sent to KOT'}
                    style={{
                      width: 7, height: 7, borderRadius: 99, flexShrink: 0,
                      background: it.status === 'pending' ? '#f97316' : '#16a34a'
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 700, fontSize: 12.5, color: 'var(--navy)' }}>
                    {it.name}
                    {it.variant_name ? <span style={{ color: 'var(--muted)', fontWeight: 500 }}> ({it.variant_name})</span> : ''}
                  </div>
                  <div className="row" style={{ gap: 2, flexShrink: 0 }}>
                    <button
                      className="btn btn-sm"
                      style={{ padding: '1px 5px', minHeight: 22 }}
                      onClick={async () => {
                        if (it.qty <= 1) setOrder(await rpcCall('orders.removeItem', { orderId: order.id, itemId: it.id }))
                        else setOrder(await rpcCall('orders.updateItem', { orderId: order.id, itemId: it.id, qty: it.qty - 1 }))
                      }}
                    ><Minus size={11} /></button>
                    <span style={{ minWidth: 18, textAlign: 'center', fontWeight: 800, fontSize: 12 }}>{it.qty}</span>
                    <button
                      className="btn btn-sm"
                      style={{ padding: '1px 5px', minHeight: 22 }}
                      onClick={async () => setOrder(await rpcCall('orders.updateItem', { orderId: order.id, itemId: it.id, qty: it.qty + 1 }))}
                    ><Plus size={11} /></button>
                  </div>
                  <b style={{ minWidth: 48, textAlign: 'right', fontSize: 12.5, flexShrink: 0, color: 'var(--navy)' }}>
                    {fmtMoney(Math.round(it.qty * (it.unit_price + it.addons_total)))}
                  </b>
                  <div className="row" style={{ gap: 2, flexShrink: 0 }}>
                    <button
                      className="btn btn-sm"
                      style={{ padding: '1px 4px', minHeight: 22, color: it.note || it.discount_value ? 'var(--orange)' : undefined }}
                      title="Note / Item Discount"
                      onClick={() => setItemEdit({ ...it, discVal: it.discount_value || 0, discType: it.discount_type || 'percent', noteText: it.note || '' })}
                    >
                      <MessageSquare size={11} />
                    </button>
                    <button
                      className="btn btn-sm"
                      style={{ padding: '1px 4px', minHeight: 22, color: 'var(--red)' }}
                      title="Delete Item"
                      onClick={async () => setOrder(await rpcCall('orders.removeItem', { orderId: order.id, itemId: it.id }))}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {order?.calc && (
            <div style={{ padding: '12px 14px', borderTop: '2px solid #334155', background: 'var(--summary-bg, #243247)', color: '#e2e8f0', fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="between"><span style={{ color: '#cbd5e1' }}>Subtotal</span><b style={{ color: '#fff' }}>{fmtMoney(order.calc.gross)}</b></div>
              {(order.calc.itemDiscount + order.calc.billDiscount) > 0 && (
                <div className="between" style={{ color: '#4ade80' }}><span>Discount</span><b>-{fmtMoney(order.calc.itemDiscount + order.calc.billDiscount)}</b></div>
              )}
              {order.calc.serviceCharge > 0 && <div className="between"><span style={{ color: '#cbd5e1' }}>Service Charge</span><span>{fmtMoney(order.calc.serviceCharge)}</span></div>}
              {order.calc.packingCharge > 0 && <div className="between"><span style={{ color: '#cbd5e1' }}>Packing Charge</span><span>{fmtMoney(order.calc.packingCharge)}</span></div>}
              {order.calc.deliveryCharge > 0 && <div className="between"><span style={{ color: '#cbd5e1' }}>Delivery Charge</span><span>{fmtMoney(order.calc.deliveryCharge)}</span></div>}
              {order.calc.tax > 0 && (
                <div className="between">
                  <span style={{ color: '#cbd5e1' }}>GST {order.calc.igst > 0 ? '(IGST)' : '(CGST+SGST)'}</span>
                  <span>{fmtMoney(order.calc.tax)}</span>
                </div>
              )}
              {order.calc.roundOff !== 0 && <div className="between"><span style={{ color: '#cbd5e1' }}>Round Off</span><span>{fmtMoney(order.calc.roundOff)}</span></div>}
              <div className="between" style={{ marginTop: 6, paddingTop: 8, borderTop: '1px solid #475569', fontSize: 17.5, fontWeight: 900, color: '#ffffff' }}>
                <span>GRAND TOTAL</span>
                <span style={{ color: '#fb923c' }}>{fmtMoney(order.calc.grandTotal)}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ───────── BOTTOM ACTION BAR (Cancel First / All Clear, Print Bill Large & Last) ───────── */}
      <div style={{ background: 'var(--navy)', padding: '8px 12px', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr 1fr 1fr 1fr 2fr', gap: 8, alignItems: 'stretch' }}>
        <button
          className="btn btn-danger"
          disabled={!order && !search}
          onClick={async () => {
            if (order) {
              await rpcCall('orders.cancel', { orderId: order.id, reason: 'Cancelled from POS' })
            }
            setSearch('')
            setBillDiscModal(false)
            setPayModal(false)
            setSplitModal(false)
            setItemEdit(null)
            openPosOrder(null)
            setOrder(null)
            loadSideData()
            toast('Order cancelled — All cleared!', 'ok')
          }}
        >
          <XCircle size={15} /> Cancel Order
        </button>
        <button className="btn btn-navy" style={{ borderColor: '#334155' }} disabled={!order} onClick={() => toast('Order saved in database', 'ok')}>
          <Save size={15} /> Save Order
        </button>
        <button className="btn btn-navy" style={{ borderColor: '#334155' }} disabled={!order} onClick={async () => { const u = await rpcCall('orders.hold', { orderId: order.id, hold: order.status !== 'held' }); setOrder(u); toast(order.status === 'held' ? 'Order resumed' : 'Bill put on hold', 'ok') }}>
          <PauseCircle size={15} /> {order?.status === 'held' ? 'Resume' : 'Hold Bill'}
        </button>
        <button className="btn btn-navy" style={{ borderColor: '#334155' }} disabled={!order || pendingKotCount === 0} onClick={() => handleSendKot(false)}>
          <Send size={15} /> Send KOT {pendingKotCount > 0 ? `(${pendingKotCount})` : ''}
        </button>
        <button className="btn btn-navy" style={{ borderColor: '#334155' }} disabled={!order || (pendingKotCount === 0 && !order.kots?.length)} onClick={async () => {
          if (pendingKotCount > 0) await handleSendKot(true)
          else if (order.kots?.[0]) { await rpcCall('kot.reprint', { kotId: order.kots[0].id }); toast('KOT reprinted', 'ok') }
        }}>
          <Printer size={15} /> Print KOT
        </button>
        <button className="btn" disabled={!order || !activeCartItems.length} onClick={() => { setSplitAmounts(['', '']); setSplitPickedIds([]); setSplitModal(true) }}>
          <Scissors size={15} /> Split Bill
        </button>
        <button className="btn btn-green" disabled={!order || !activeCartItems.length} onClick={openPayment}>
          <CreditCard size={15} /> Payment
        </button>
        <button
          className="btn btn-primary btn-lg"
          style={{ fontSize: 16, fontWeight: 900, letterSpacing: '.3px', minHeight: 46 }}
          disabled={!order || !activeCartItems.length}
          onClick={async () => {
            if (order.invoices?.[0]) {
              const pr = await rpcCall<any>('billing.printInvoice', { invoiceId: order.invoices[0].id })
              if (pr?.html) setBillPreview({ invoiceId: order.invoices[0].id, invoiceNo: order.invoices[0].invoice_no, html: pr.html })
              toast('Bill ready to print', 'ok')
            } else {
              openPayment()
            }
          }}
        >
          <Printer size={19} /> PRINT BILL
        </button>
      </div>

      {/* Variant & Add-ons Picker Modal */}
      {pickProduct && (
        <Modal
          title={pickProduct.name}
          onClose={() => setPickProduct(null)}
          footer={<><button className="btn" onClick={() => setPickProduct(null)}>Cancel</button><button className="btn btn-primary" onClick={confirmPickProduct}>Add to Cart</button></>}
        >
          {pickProduct.variants?.length > 0 && (
            <div>
              <label className="label">Select Portion / Size</label>
              <div className="row-wrap">
                {pickProduct.variants.map((vr: any) => (
                  <button key={vr.id} className={`btn ${pickVariantId === vr.id ? 'btn-primary' : ''}`} onClick={() => setPickVariantId(vr.id)}>
                    {vr.name} — {fmtMoney(vr.price)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {addonGroups.filter((g) => pickProduct.addonGroupIds?.includes(g.id)).map((g) => (
            <div key={g.id}>
              <label className="label">{g.name}</label>
              <div className="row-wrap">
                {g.addons.map((ad: any) => {
                  const on = pickAddons.includes(ad.id)
                  return (
                    <button key={ad.id} className={`btn btn-sm ${on ? 'btn-navy' : ''}`} onClick={() => setPickAddons(on ? pickAddons.filter((x) => x !== ad.id) : [...pickAddons, ad.id])}>
                      {ad.name} (+{fmtMoney(ad.price)})
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          <div>
            <label className="label">Special Instructions</label>
            <input className="input" value={pickNote} onChange={(e) => setPickNote(e.target.value)} placeholder="Less spicy, no onion, extra hot..." />
          </div>
        </Modal>
      )}

      {/* Item Discount & Note Modal */}
      {itemEdit && (
        <Modal
          title={`Edit Item — ${itemEdit.name}`}
          onClose={() => setItemEdit(null)}
          footer={
            <>
              <button className="btn" onClick={() => setItemEdit(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={async () => {
                setOrder(await rpcCall('orders.updateItem', {
                  orderId: order.id, itemId: itemEdit.id, note: itemEdit.noteText,
                  discountType: Number(itemEdit.discVal) > 0 ? itemEdit.discType : null,
                  discountValue: itemEdit.discType === 'flat' ? toPaise(itemEdit.discVal) : Number(itemEdit.discVal || 0)
                }))
                setItemEdit(null)
              }}>Save Item</button>
            </>
          }
        >
          <div><label className="label">Kitchen Instruction</label><input className="input" value={itemEdit.noteText} onChange={(e) => setItemEdit({ ...itemEdit, noteText: e.target.value })} /></div>
          <div className="grid grid-2">
            <div>
              <label className="label">Discount Type</label>
              <select className="select" value={itemEdit.discType} onChange={(e) => setItemEdit({ ...itemEdit, discType: e.target.value })}>
                <option value="percent">Percent (%)</option>
                <option value="flat">Flat (₹)</option>
              </select>
            </div>
            <div><label className="label">Discount Value</label><input className="input" type="number" min="0" value={itemEdit.discVal} onChange={(e) => setItemEdit({ ...itemEdit, discVal: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {/* Bill Discount Modal */}
      {billDiscModal && order && (
        <Modal
          title="Apply Bill Discount"
          onClose={() => setBillDiscModal(false)}
          footer={
            <>
              <button className="btn" onClick={() => setBillDiscModal(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={async () => {
                setOrder(await rpcCall('orders.updateMeta', {
                  orderId: order.id,
                  discountType: Number(discVal) > 0 ? discType : null,
                  discountValue: discType === 'flat' ? toPaise(discVal) : Number(discVal || 0),
                  discountReason: discReason
                }))
                setBillDiscModal(false)
              }}>Apply Discount</button>
            </>
          }
        >
          <div className="grid grid-2">
            <div><label className="label">Type</label><select className="select" value={discType} onChange={(e) => setDiscType(e.target.value as any)}><option value="percent">Percent (%)</option><option value="flat">Flat (₹)</option></select></div>
            <div><label className="label">Value</label><input className="input" type="number" min="0" value={discVal} onChange={(e) => setDiscVal(e.target.value)} /></div>
          </div>
          <div><label className="label">Reason</label><input className="input" value={discReason} onChange={(e) => setDiscReason(e.target.value)} placeholder="Regular customer, promo..." /></div>
        </Modal>
      )}

      {/* Multi-Payment Settlement Modal */}
      {payModal && order && (
        <Modal
          title={`Settle Payment — ${fmtMoney(order.calc.grandTotal)}`}
          wide
          onClose={() => setPayModal(false)}
          footer={
            <>
              <button className="btn" onClick={() => setPayModal(false)}>Cancel</button>
              <button className="btn btn-green btn-lg" onClick={confirmPayment}>Complete & Print Bill</button>
            </>
          }
        >
          <div className="between">
            <label className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={payIsGst} onChange={(e) => setPayIsGst(e.target.checked)} /> GST Invoice</label>
            <label className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={payCredit} onChange={(e) => setPayCredit(e.target.checked)} /> Remaining Balance as Credit / Due</label>
          </div>
          {payRows.map((row, idx) => (
            <div key={idx} className="grid grid-3" style={{ alignItems: 'end' }}>
              <div>
                <label className="label">Payment Method</label>
                <select className="select" value={row.method} onChange={(e) => setPayRows(payRows.map((r, i) => i === idx ? { ...r, method: e.target.value as PaymentMethod } : r))}>
                  <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option>
                  <option value="online">Online</option><option value="wallet">Customer Wallet</option><option value="points">Loyalty Points</option>
                </select>
              </div>
              <div>
                <label className="label">Amount (₹)</label>
                <input className="input" type="number" step="0.01" value={row.amountStr} onChange={(e) => setPayRows(payRows.map((r, i) => i === idx ? { ...r, amountStr: e.target.value } : r))} />
              </div>
              <div className="row">
                <input className="input" placeholder="Ref / Txn ID" value={row.reference} onChange={(e) => setPayRows(payRows.map((r, i) => i === idx ? { ...r, reference: e.target.value } : r))} />
                {payRows.length > 1 && <button className="btn btn-sm btn-danger" onClick={() => setPayRows(payRows.filter((_, i) => i !== idx))}><Trash2 size={13} /></button>}
              </div>
            </div>
          ))}
          <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setPayRows([...payRows, { method: 'upi', amountStr: '0', reference: '' }])}>
            <Plus size={14} /> Add Another Payment Method (Split Payment)
          </button>
        </Modal>
      )}

      {/* Split Bill Modal */}
      {splitModal && order && (
        <Modal
          title={`Split Bill — Total ${fmtMoney(order.calc.grandTotal)}`}
          onClose={() => setSplitModal(false)}
          footer={<><button className="btn" onClick={() => setSplitModal(false)}>Cancel</button><button className="btn btn-primary" onClick={confirmSplit}>Generate Split Invoices</button></>}
        >
          <div className="tabs">
            <button className={`tab-btn ${splitMode === 'equal' ? 'active' : ''}`} onClick={() => setSplitMode('equal')}>Split Equally</button>
            <button className={`tab-btn ${splitMode === 'amount' ? 'active' : ''}`} onClick={() => setSplitMode('amount')}>By Amount</button>
            <button className={`tab-btn ${splitMode === 'items' ? 'active' : ''}`} onClick={() => setSplitMode('items')}>By Selected Items</button>
          </div>
          {splitMode === 'equal' && (
            <div>
              <label className="label">Number of Customers / Bills</label>
              <input className="input" type="number" min={2} max={20} value={splitParts} onChange={(e) => setSplitParts(Math.max(2, Number(e.target.value)))} />
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--muted)' }}>Each pays approx. <b>{fmtMoney(Math.round(order.calc.grandTotal / splitParts))}</b></div>
            </div>
          )}
          {splitMode === 'amount' && (
            <div className="col">
              {splitAmounts.map((v, i) => (
                <div key={i} className="row">
                  <span style={{ width: 70 }}>Bill {i + 1}:</span>
                  <input className="input" type="number" step="0.01" value={v} onChange={(e) => setSplitAmounts(splitAmounts.map((x, idx) => idx === i ? e.target.value : x))} placeholder="Amount in ₹" />
                </div>
              ))}
              <button className="btn btn-sm" onClick={() => setSplitAmounts([...splitAmounts, ''])}>+ Add Split</button>
            </div>
          )}
          {splitMode === 'items' && (
            <div className="col">
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Check items to place on Split Invoice #1 (remaining items go to Split Invoice #2):</div>
              {activeCartItems.map((it: any) => (
                <label key={it.id} className="row" style={{ fontSize: 13 }}>
                  <input type="checkbox" checked={splitPickedIds.includes(it.id)} onChange={(e) => setSplitPickedIds(e.target.checked ? [...splitPickedIds, it.id] : splitPickedIds.filter((x) => x !== it.id))} />
                  <span>{it.name} ×{it.qty} ({fmtMoney(Math.round(it.qty * it.unit_price))})</span>
                </label>
              ))}
            </div>
          )}
        </Modal>
      )}

      {/* Change Table Modal */}
      {transferModal && order && (
        <Modal
          title="Transfer Order to Another Table"
          onClose={() => setTransferModal(false)}
          footer={
            <>
              <button className="btn" onClick={() => setTransferModal(false)}>Cancel</button>
              <button className="btn btn-primary" disabled={!transferTableId} onClick={async () => {
                setOrder(await rpcCall('orders.changeTable', { orderId: order.id, targetTableId: transferTableId }))
                setTransferModal(false); loadSideData(); toast('Table transferred', 'ok')
              }}>Transfer</button>
            </>
          }
        >
          <select className="select" value={transferTableId} onChange={(e) => setTransferTableId(Number(e.target.value))}>
            <option value={0}>-- Choose Available Table --</option>
            {tables.filter((t) => t.status !== 'occupied').map((t) => <option key={t.id} value={t.id}>{t.floorName} — {t.number}</option>)}
          </select>
        </Modal>
      )}
      {/* Bill Print Preview Modal (shows automatically after settling a bill) */}
      {billPreview && (
        <Modal
          title={`Bill Print Preview — ${billPreview.invoiceNo}`}
          onClose={() => setBillPreview(null)}
          footer={
            <>
              <button
                className="btn"
                onClick={async () => {
                  const w = await rpcCall<any>('billing.whatsappShare', { invoiceId: billPreview.invoiceId })
                  await rpcCall('system.openExternal', { url: w.url })
                }}
              >
                Share on WhatsApp
              </button>
              <button className="btn" onClick={() => setBillPreview(null)}>Close</button>
              <button className="btn btn-primary" onClick={() => window.toko.printPreview(billPreview.html)}>
                <Printer size={15} /> Print Bill
              </button>
            </>
          }
        >
          <div style={{ display: 'flex', justifyContent: 'center', background: '#f1f5f9', padding: 12, borderRadius: 10 }}>
            <iframe
              title="Bill Receipt Preview"
              srcDoc={billPreview.html}
              style={{ width: 340, height: 470, border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff' }}
            />
          </div>
        </Modal>
      )}
      <span style={{ display: 'none' }}><Users /></span>
    </div>
  )
}
