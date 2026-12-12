import { contextBridge, ipcRenderer } from 'electron'
import type { AppEvent, RpcResult } from '../shared/types'

export interface TokoBridge {
  call<T = unknown>(method: string, args?: unknown, token?: string | null): Promise<RpcResult<T>>
  onEvent(cb: (e: AppEvent) => void): () => void
  window: {
    toggleFullscreen(): Promise<boolean>
    minimize(): Promise<void>
    maximize(): Promise<void>
    close(): Promise<void>
  }
  printPreview(html: string): Promise<void>
}

const api: TokoBridge = {
  call: (method, args, token) => ipcRenderer.invoke('toko:rpc', { method, args, token: token ?? null }),
  onEvent: (cb) => {
    const fn = (_ev: unknown, data: AppEvent) => cb(data)
    ipcRenderer.on('toko:event', fn)
    return () => ipcRenderer.off('toko:event', fn)
  },
  window: {
    toggleFullscreen: () => ipcRenderer.invoke('toko:win:fullscreen'),
    minimize: () => ipcRenderer.invoke('toko:win:minimize'),
    maximize: () => ipcRenderer.invoke('toko:win:maximize'),
    close: () => ipcRenderer.invoke('toko:win:close')
  },
  printPreview: (html) => ipcRenderer.invoke('toko:printHtml', html)
}

contextBridge.exposeInMainWorld('toko', api)
