import type { AppEvent, RpcResult } from '../../../shared/types'

/**
 * Installs a browser-compatible `window.toko` bridge when TOKO Restaurant POS
 * is opened in a regular web browser (online hosting / LAN server mode) instead
 * of the Electron desktop shell.
 */
export function installWebBridge(): void {
  if (typeof window === 'undefined' || (window as any).toko) return

  const listeners = new Set<(e: AppEvent) => void>()
  let es: EventSource | null = null

  function ensureEventSource(): void {
    if (es) return
    try {
      es = new EventSource('/api/events')
      es.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as AppEvent
          for (const fn of listeners) {
            try { fn(parsed) } catch { /* ignore listener errors */ }
          }
        } catch { /* ignore keepalive or malformed data */ }
      }
      es.onerror = () => {
        // Browser automatically reconnects EventSource
      }
    } catch { /* ignore if SSE unavailable */ }
  }

  ;(window as any).toko = {
    async call<T = unknown>(method: string, args?: unknown, token?: string | null): Promise<RpcResult<T>> {
      try {
        const res = await fetch('/api/rpc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ method, args: args ?? {}, token: token ?? null })
        })
        const data = await res.json()
        return data as RpcResult<T>
      } catch (err) {
        return { ok: false, error: `Server connection error: ${(err as Error).message}`, code: 'NETWORK_ERROR' }
      }
    },
    onEvent(cb: (e: AppEvent) => void): () => void {
      listeners.add(cb)
      ensureEventSource()
      return () => {
        listeners.delete(cb)
      }
    },
    window: {
      async toggleFullscreen(): Promise<boolean> {
        try {
          if (!document.fullscreenElement) {
            await document.documentElement.requestFullscreen()
            return true
          } else {
            await document.exitFullscreen()
            return false
          }
        } catch {
          return false
        }
      },
      async minimize(): Promise<void> { /* browser tab cannot minimize */ },
      async maximize(): Promise<void> { /* browser tab cannot maximize */ },
      async close(): Promise<void> { window.close() }
    },
    async printPreview(html: string): Promise<void> {
      const iframe = document.createElement('iframe')
      iframe.style.position = 'fixed'
      iframe.style.right = '0'
      iframe.style.bottom = '0'
      iframe.style.width = '0'
      iframe.style.height = '0'
      iframe.style.border = '0'
      document.body.appendChild(iframe)
      const doc = iframe.contentWindow?.document
      if (doc) {
        doc.open()
        doc.write(html)
        doc.close()
        setTimeout(() => {
          iframe.contentWindow?.focus()
          iframe.contentWindow?.print()
          setTimeout(() => iframe.remove(), 1500)
        }, 250)
      } else {
        iframe.remove()
      }
    }
  }
}
