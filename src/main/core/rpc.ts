import type { Permission } from '../../shared/permissions'
import type { RpcResult } from '../../shared/types'
import { resolveSession, verifyOverride, type AuthOverride, type SessionData } from './auth'
import { AppError } from './util'

/**
 * RPC registry. Every backend capability is a named handler: `module.action`.
 * The SAME registry is exposed over Electron IPC (local window) and HTTP (other counters / QR menu server),
 * so the UI never talks to the database directly.
 */
export interface Ctx {
  token: string | null
  userId: number
  userName: string
  role: string
  branchId: number
  counterId: number | null
  client: string
  can(p: Permission): boolean
  /** Throw FORBIDDEN unless the user has at least one of the permissions. */
  require(...p: Permission[]): void
  /**
   * Permission gate with manager override: returns the id of the user who authorised the action.
   * If the current user lacks `perm` and no valid `auth` is supplied → AppError('AUTH_REQUIRED')
   * which the UI answers by asking for a manager PIN and retrying with `auth`.
   */
  authorize(perm: Permission, auth?: AuthOverride): number
}

export interface RpcOptions {
  perm?: Permission | Permission[] // any-of
  public?: boolean // callable without a session
}

type Handler = (ctx: Ctx, args: any) => unknown | Promise<unknown>
const registry = new Map<string, { opts: RpcOptions; fn: Handler }>()

export function rpc<A = any, R = unknown>(name: string, opts: RpcOptions, fn: (ctx: Ctx, args: A) => R | Promise<R>): void {
  if (registry.has(name)) throw new Error(`Duplicate RPC handler: ${name}`)
  registry.set(name, { opts, fn: fn as Handler })
}

export function listRpc(): string[] {
  return [...registry.keys()].sort()
}

function makeCtx(s: SessionData | null, client: string): Ctx {
  const can = (p: Permission) => !!s && s.user.permissions.has(p)
  return {
    token: s?.token ?? null,
    userId: s?.user.id ?? 0,
    userName: s?.user.name ?? '',
    role: s?.user.role ?? '',
    branchId: s?.user.branchId ?? 1,
    counterId: s?.counterId ?? null,
    client,
    can,
    require(...p) {
      if (!p.some(can)) throw new AppError('You do not have permission to do this', 'FORBIDDEN', { permission: p[0] })
    },
    authorize(perm, auth) {
      if (can(perm)) return s!.user.id
      return verifyOverride(auth, perm, client)
    }
  }
}

/** Build a context for internal callers (tests, background jobs). */
export function systemCtx(userId = 0, perms: Permission[] = [], branchId = 1): Ctx {
  const s: SessionData = {
    token: 'system', counterId: null,
    user: { id: userId, name: 'System', username: 'system', role: 'system', branchId, permissions: new Set(perms) }
  }
  return makeCtx(s, 'system')
}

function friendly(e: unknown): { error: string; code: string; data?: unknown } {
  if (e instanceof AppError) return { error: e.message, code: e.code, data: e.data }
  const msg = (e as Error)?.message ?? String(e)
  if (/UNIQUE constraint failed/i.test(msg)) {
    const col = msg.split(':').pop()?.trim().replace(/^\w+\./, '') ?? 'value'
    return { error: `Already exists: ${col.replace(/_/g, ' ')} must be unique`, code: 'DUPLICATE' }
  }
  if (/FOREIGN KEY constraint failed/i.test(msg)) {
    return { error: 'This record is in use by other data and cannot be changed or deleted', code: 'IN_USE' }
  }
  if (/SQLITE_BUSY|database is locked/i.test(msg)) return { error: 'Database is busy, please retry', code: 'BUSY' }
  console.error('[rpc] unexpected error:', e)
  return { error: msg, code: 'INTERNAL' }
}

export async function dispatch(name: string, args: unknown, token: string | null, client = 'local'): Promise<RpcResult> {
  const h = registry.get(name)
  if (!h) return { ok: false, error: `Unknown operation: ${name}`, code: 'NOT_FOUND' }
  try {
    const s = resolveSession(token)
    if (!h.opts.public && !s) return { ok: false, error: 'Please sign in again', code: 'UNAUTHENTICATED' }
    const ctx = makeCtx(s, client)
    if (h.opts.perm) ctx.require(...(Array.isArray(h.opts.perm) ? h.opts.perm : [h.opts.perm]))
    const data = await h.fn(ctx, args ?? {})
    return { ok: true, data: data === undefined ? null : data }
  } catch (e) {
    return { ok: false, ...friendly(e) }
  }
}
