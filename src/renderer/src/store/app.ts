import { create } from 'zustand'
import type { SessionInfo } from '@shared/types'

export type PageId =
  | 'dashboard' | 'pos' | 'tables' | 'kds' | 'menu' | 'billing' | 'qr'
  | 'inventory' | 'purchases' | 'customers' | 'delivery' | 'expenses'
  | 'staff' | 'reports' | 'settings'

export interface Toast { id: number; text: string; kind: 'info' | 'ok' | 'err' }

export interface OverridePrompt {
  permission: string
  resolve: (auth: { pin?: string; username?: string; password?: string } | null) => void
}

interface AppState {
  session: SessionInfo | null
  page: PageId
  activeOrderId: number | null
  activeTableId: number | null
  compactNav: boolean
  toasts: Toast[]
  overridePrompt: OverridePrompt | null
  setSession: (s: SessionInfo | null) => void
  setPage: (p: PageId) => void
  openPosOrder: (orderId: number | null, tableId?: number | null) => void
  toggleNav: () => void
  toast: (text: string, kind?: 'info' | 'ok' | 'err') => void
  requestOverride: (permission: string) => Promise<{ pin?: string; username?: string; password?: string } | null>
  resolveOverride: (auth: { pin?: string; username?: string; password?: string } | null) => void
}

let toastSeq = 1

export const useAppStore = create<AppState>((set, get) => ({
  session: null,
  page: 'pos',
  activeOrderId: null,
  activeTableId: null,
  compactNav: false,
  toasts: [],
  overridePrompt: null,
  setSession: (session) => {
    if (session?.token) localStorage.setItem('toko_token', session.token)
    else localStorage.removeItem('toko_token')
    set({ session })
  },
  setPage: (page) => set({ page }),
  openPosOrder: (activeOrderId, activeTableId = null) => set({ activeOrderId, activeTableId, page: 'pos' }),
  toggleNav: () => set((s) => ({ compactNav: !s.compactNav })),
  toast: (text, kind = 'info') => {
    const id = toastSeq++
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, kind }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3500)
  },
  requestOverride: (permission) =>
    new Promise((resolve) => {
      set({ overridePrompt: { permission, resolve } })
    }),
  resolveOverride: (auth) => {
    const cur = get().overridePrompt
    set({ overridePrompt: null })
    cur?.resolve(auth)
  }
}))
