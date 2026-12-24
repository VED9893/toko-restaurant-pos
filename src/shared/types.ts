/** Shared constants & types used by main and renderer. */
import type { Permission, RoleCode } from './permissions'

export const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'] as const
export type OrderType = (typeof ORDER_TYPES)[number]
export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  dine_in: 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery'
}

export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'online', 'wallet', 'points', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
export const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', wallet: 'Wallet', points: 'Loyalty Points', other: 'Other', credit: 'Credit / Due'
}

export const KITCHEN_STATUSES = ['pending', 'preparing', 'ready', 'served', 'cancelled'] as const
export type KitchenStatus = (typeof KITCHEN_STATUSES)[number]

export const DEFAULT_KITCHEN_DEPARTMENTS: { name: string; color: string }[] = [
  { name: 'Chinese', color: '#ef4444' },
  { name: 'South Indian', color: '#22c55e' },
  { name: 'North Indian', color: '#f59e0b' },
  { name: 'Tandoor', color: '#b45309' },
  { name: 'Beverages', color: '#0ea5e9' },
  { name: 'Bakery', color: '#a855f7' },
  { name: 'Fast Food', color: '#f97316' }
]

export const DEFAULT_EXPENSE_CATEGORIES = [
  'Daily Expenses', 'Rent', 'Electricity', 'Staff Salary', 'Maintenance', 'Raw Material Purchase',
  'Supplier Payment', 'Petty Cash', 'Gas / Fuel', 'Marketing', 'Miscellaneous'
]

/** Authenticated user as seen by the renderer. */
export interface SessionUser {
  id: number
  name: string
  username: string
  role: RoleCode | string
  roleName: string
  branchId: number
  permissions: Permission[]
  mustChangePassword: boolean
}

export interface SessionInfo {
  token: string
  user: SessionUser
  counter: { id: number; name: string } | null
}

/** Settings keys with their defaults. Stored as JSON text per (branch, key). */
export interface RestaurantProfile {
  name: string
  tagline: string
  address: string
  city: string
  state: string
  stateCode: string
  pincode: string
  phone: string
  email: string
  gstin: string
  fssai: string
  logo: string // relative file name in userData/images or ''
  upiId: string
  currencySymbol: string
}

export interface TaxSettings {
  gstEnabled: boolean // false → every invoice is non-GST
  taxInclusive: boolean
  taxType: 'intra' | 'inter' // default; can be overridden per invoice for IGST customers
  serviceChargeRate: number
  serviceChargeApplyDineIn: boolean
  serviceChargeApplyTakeaway: boolean
  serviceChargeApplyDelivery: boolean
  serviceChargeTaxRate: number
  packingCharge: number // default paise for takeaway/delivery
  packingTaxRate: number
  roundMode: 'none' | 'nearest' | 'up' | 'down'
  roundStep: number // paise
  defaultGstRate: number
}

export interface DiscountSettings {
  maxDiscountPercentWithoutAuth: number
  maxDiscountPercent: number
  requireReason: boolean
  presets: number[] // quick percent buttons
}

export interface InvoiceSettings {
  prefix: string
  nonGstPrefix: string
  kotPrefix: string
  orderPrefix: string
  padLength: number
  resetEachFinancialYear: boolean
  header: string // free text lines above items
  footer: string
  showLogo: boolean
  showGstin: boolean
  showHsn: boolean
  showTaxBreakup: boolean
  showCustomer: boolean
  showWaiter: boolean
  showQr: boolean // UPI QR on bill
  paperWidth: 58 | 80
  copies: number
  autoPrintOnSettle: boolean
  autoPrintKot: boolean
  terms: string
  billFormat: string
}

export interface ThemeSettings {
  preset: string
  primary: string
  sidebar: string
  summaryBg: string
  pageBg: string
}

export interface LoyaltySettings {
  enabled: boolean
  earnPerRupees: number // ₹ spent per 1 point
  pointValue: number // paise per point on redeem
  minRedeemPoints: number
}

export interface QrSettings {
  enabled: boolean
  port: number
  autoAccept: boolean // true → straight to kitchen, false → staff must accept
  allowOnlinePay: boolean
  baseUrl: string // optional override of LAN URL
  welcomeText: string
}

export interface ServerSettings {
  /** 'standalone' | 'host' (this PC is the main server for other counters) | 'client' (connects to a host) */
  mode: 'standalone' | 'host' | 'client'
  hostPort: number
  hostAddress: string // client mode: http://192.168.1.10:4546
  apiKey: string
}

export interface BackupSettings {
  autoEnabled: boolean
  intervalMinutes: number
  keepCount: number
  directory: string // '' = default userData/backups
  backupOnExit: boolean
  extraDirectory: string // second copy (e.g. USB drive / network share)
}

export interface UpdateSettings {
  enabled: boolean
  feedUrl: string // generic provider URL, e.g. https://updates.example.com/toko/
  autoDownload: boolean
}

export interface FieldSettings {
  product: {
    photo: boolean; barcode: boolean; vegType: boolean; category: boolean; purchasePrice: boolean
    gstRate: boolean; hsn: boolean; kitchenDept: boolean; variants: boolean; addons: boolean
  }
  purchase: { supplierInvoiceNo: boolean; taxRate: boolean; paidNow: boolean }
  customer: { phone: boolean; address: boolean; birthday: boolean; anniversary: boolean }
  sale: { waiter: boolean; customer: boolean; discountBtn: boolean; transferBtn: boolean; vegFilter: boolean; favFilter: boolean }
}

export interface SettingsMap {
  profile: RestaurantProfile
  tax: TaxSettings
  discount: DiscountSettings
  invoice: InvoiceSettings
  loyalty: LoyaltySettings
  qr: QrSettings
  server: ServerSettings
  backup: BackupSettings
  update: UpdateSettings
  setupComplete: boolean
  businessDayStartHour: number // late-night restaurants: business day rolls over at this hour
  sound: { kdsNewOrder: boolean; volume: number }
  customerDisplay: { enabled: boolean; message: string }
  pos: { tableSystemEnabled: boolean }
  theme: ThemeSettings
  fields: FieldSettings
}

export const DEFAULT_SETTINGS: SettingsMap = {
  profile: {
    name: 'My Restaurant', tagline: '', address: '', city: '', state: '', stateCode: '', pincode: '', phone: '', email: '',
    gstin: '', fssai: '', logo: '', upiId: '', currencySymbol: '₹'
  },
  tax: {
    gstEnabled: true, taxInclusive: false, taxType: 'intra', serviceChargeRate: 0, serviceChargeApplyDineIn: true,
    serviceChargeApplyTakeaway: false, serviceChargeApplyDelivery: false, serviceChargeTaxRate: 5, packingCharge: 0,
    packingTaxRate: 5, roundMode: 'nearest', roundStep: 100, defaultGstRate: 5
  },
  discount: { maxDiscountPercentWithoutAuth: 10, maxDiscountPercent: 100, requireReason: false, presets: [5, 10, 15, 20] },
  invoice: {
    prefix: 'INV', nonGstPrefix: 'BILL', kotPrefix: 'KOT', orderPrefix: 'ORD', padLength: 5, resetEachFinancialYear: true,
    header: '', footer: 'Thank you! Visit again.', showLogo: true, showGstin: true, showHsn: false, showTaxBreakup: true,
    showCustomer: true, showWaiter: true, showQr: false, paperWidth: 80, copies: 1, autoPrintOnSettle: true,
    autoPrintKot: true, terms: '', billFormat: 'classic_thermal'
  },
  loyalty: { enabled: false, earnPerRupees: 100, pointValue: 100, minRedeemPoints: 50 },
  qr: { enabled: true, port: 4545, autoAccept: false, allowOnlinePay: false, baseUrl: '', welcomeText: 'Welcome! Scan, order & enjoy.' },
  server: { mode: 'standalone', hostPort: 4546, hostAddress: '', apiKey: '' },
  backup: { autoEnabled: true, intervalMinutes: 30, keepCount: 30, directory: '', backupOnExit: true, extraDirectory: '' },
  update: { enabled: true, feedUrl: '', autoDownload: true },
  setupComplete: false,
  businessDayStartHour: 4,
  sound: { kdsNewOrder: true, volume: 0.8 },
  customerDisplay: { enabled: false, message: 'Thank you for visiting!' },
  pos: { tableSystemEnabled: true },
  theme: { preset: 'toko_orange', primary: '#f97316', sidebar: '#0f172a', summaryBg: '#243247', pageBg: '#f1f5f9' },
  fields: {
    product: { photo: true, barcode: true, vegType: true, category: true, purchasePrice: true, gstRate: true, hsn: true, kitchenDept: true, variants: true, addons: true },
    purchase: { supplierInvoiceNo: true, taxRate: true, paidNow: true },
    customer: { phone: true, address: true, birthday: true, anniversary: true },
    sale: { waiter: true, customer: true, discountBtn: true, transferBtn: true, vegFilter: true, favFilter: true }
  }
}

export type SettingKey = keyof SettingsMap

/** Result envelope returned by every RPC call. */
export type RpcResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; code?: string }

export interface AppEvent {
  type: string // e.g. 'orders.changed', 'kot.changed', 'tables.changed', 'products.changed', 'notification'
  payload?: unknown
}
