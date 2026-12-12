import { getDb, tx } from '../db/database'
import { DEFAULT_ROLE_PERMISSIONS, ROLE_LABELS, type RoleCode } from '../../shared/permissions'
import { DEFAULT_EXPENSE_CATEGORIES, DEFAULT_KITCHEN_DEPARTMENTS } from '../../shared/types'
import { businessDate, getSetting, setBusinessDayStartHour } from './util'

/** Idempotent first-run data: only structural essentials, never demo data. */
export function ensureSeed(): void {
  const db = getDb()
  tx(() => {
    db.prepare("INSERT OR IGNORE INTO branches(id,code,name) VALUES (1,'MAIN','Main Branch')").run()
    db.prepare("INSERT OR IGNORE INTO counters(id,branch_id,code,name) VALUES (1,1,'C1','Counter 1')").run()

    const insRole = db.prepare('INSERT OR IGNORE INTO roles(code,name,is_system) VALUES (?,?,1)')
    const insPerm = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id,permission) VALUES (?,?)')
    for (const code of Object.keys(DEFAULT_ROLE_PERMISSIONS) as RoleCode[]) {
      const had = db.prepare('SELECT id FROM roles WHERE code=?').get(code)
      insRole.run(code, ROLE_LABELS[code])
      if (!had) {
        const id = (db.prepare('SELECT id FROM roles WHERE code=?').get(code) as { id: number }).id
        for (const p of DEFAULT_ROLE_PERMISSIONS[code]) insPerm.run(id, p)
      }
    }

    const insDept = db.prepare('INSERT OR IGNORE INTO kitchen_departments(branch_id,name,color,sort) VALUES (1,?,?,?)')
    DEFAULT_KITCHEN_DEPARTMENTS.forEach((d, i) => insDept.run(d.name, d.color, i))

    const insCat = db.prepare('INSERT OR IGNORE INTO expense_categories(branch_id,name,is_system) VALUES (1,?,1)')
    DEFAULT_EXPENSE_CATEGORIES.forEach((c) => insCat.run(c))

    if (!db.prepare('SELECT 1 FROM financial_years WHERE branch_id=1').get()) {
      const d = new Date()
      const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
      db.prepare('INSERT INTO financial_years(branch_id,label,start_date,end_date,is_current) VALUES (1,?,?,?,1)').run(
        `${startYear}-${String(startYear + 1).slice(2)}`, `${startYear}-04-01`, `${startYear + 1}-03-31`
      )
    }
  })
  setBusinessDayStartHour(getSetting('businessDayStartHour'))
  void businessDate
}
