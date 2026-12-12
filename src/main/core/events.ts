import { EventEmitter } from 'events'
import type { AppEvent } from '../../shared/types'

/** In-process event bus. Transports (IPC to windows, SSE to LAN clients) subscribe here. */
const emitter = new EventEmitter()
emitter.setMaxListeners(100)

export function emit(type: string, payload?: unknown): void {
  const evt: AppEvent = { type, payload }
  emitter.emit('event', evt)
}

export function subscribe(fn: (e: AppEvent) => void): () => void {
  emitter.on('event', fn)
  return () => emitter.off('event', fn)
}
