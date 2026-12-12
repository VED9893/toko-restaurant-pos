import { useAppStore } from '../store/app'

export async function rpcCall<T = any>(method: string, args?: any): Promise<T> {
  const store = useAppStore.getState()
  const token = store.session?.token ?? localStorage.getItem('toko_token')
  const res = await window.toko.call<T>(method, args, token)
  if (res.ok) return res.data

  if (res.code === 'UNAUTHENTICATED') {
    store.setSession(null)
    throw new Error(res.error)
  }

  // Automatic Manager PIN override flow!
  if (res.code === 'AUTH_REQUIRED') {
    const auth = await store.requestOverride((res as any).data?.permission || 'manager.override')
    if (!auth) throw new Error('Authorization cancelled')
    const retry = await window.toko.call<T>(method, { ...(args || {}), auth }, token)
    if (retry.ok) return retry.data
    store.toast(retry.error, 'err')
    throw new Error(retry.error)
  }

  store.toast(res.error, 'err')
  throw new Error(res.error)
}

export function can(perm: string): boolean {
  const perms = useAppStore.getState().session?.user.permissions
  return !!perms?.includes(perm as any)
}
