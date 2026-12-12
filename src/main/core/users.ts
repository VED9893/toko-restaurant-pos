import { getDb, tx } from '../db/database'
import { AppError, logActivity, nowIso, v } from './util'
import { hashPassword, pinLookup, validatePassword, validatePin } from './auth'

export interface UserInput {
  name: string
  username: string
  password?: string
  pin?: string
  roleCode?: string
  roleId?: number
  phone?: string
  email?: string
  address?: string
  joinedOn?: string
  baseSalary?: number
  isActive?: boolean
  mustChangePassword?: boolean
}

/** Create a user (used by first-run setup and Staff module). Validates uniqueness of username and PIN. */
export function createUser(input: UserInput, actorId: number | null = null): number {
  const db = getDb()
  const name = v.str(input.name, 'Name', { max: 80 })
  const username = v.str(input.username, 'Username', { min: 3, max: 40 }).toLowerCase()
  if (!/^[a-z0-9._-]+$/.test(username)) throw new AppError('Username may only contain letters, numbers, . _ -', 'VALIDATION')
  const role = input.roleId
    ? (db.prepare('SELECT id,code FROM roles WHERE id=?').get(input.roleId) as { id: number; code: string } | undefined)
    : (db.prepare('SELECT id,code FROM roles WHERE code=?').get(input.roleCode ?? 'waiter') as { id: number; code: string } | undefined)
  if (!role) throw new AppError('Role not found', 'VALIDATION')
  const pw = input.password ? hashPassword(validatePassword(input.password)) : null
  const pin = input.pin ? validatePin(input.pin) : null
  if (!pw && !pin) throw new AppError('Set a password or a PIN for the user', 'VALIDATION')
  return tx(() => {
    if (db.prepare('SELECT 1 FROM users WHERE lower(username)=? AND deleted_at IS NULL').get(username))
      throw new AppError('Username already exists', 'DUPLICATE')
    if (pin && db.prepare('SELECT 1 FROM users WHERE pin_lookup=?').get(pinLookup(pin)))
      throw new AppError('This PIN is already used by another user – choose a different PIN', 'DUPLICATE')
    const r = db
      .prepare(
        `INSERT INTO users(branch_id,name,username,password_hash,pin_lookup,role_id,phone,email,address,joined_on,base_salary,is_active,must_change_password,created_at)
         VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        name, username, pw, pin ? pinLookup(pin) : null, role.id, input.phone ?? null, input.email ?? null, input.address ?? null,
        input.joinedOn ?? null, Math.round(input.baseSalary ?? 0), input.isActive === false ? 0 : 1, input.mustChangePassword ? 1 : 0, nowIso()
      )
    logActivity(actorId, 'user.create', 'user', Number(r.lastInsertRowid), { username, role: role.code })
    return Number(r.lastInsertRowid)
  })
}
