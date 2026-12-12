import type { TokoBridge } from '../../preload/index'

declare global {
  interface Window {
    toko: TokoBridge
  }
}
