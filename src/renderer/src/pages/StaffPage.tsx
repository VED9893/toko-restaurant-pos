import React, { useEffect, useState } from 'react'
import { Plus, Shield, IndianRupee } from 'lucide-react'
import { rpcCall } from '../lib/rpc'
import { fmtMoney, toPaise, toRupees } from '@shared/money'
import { useAppStore } from '../store/app'
import { Modal } from '../components/Modal'

export function StaffPage() {
  const [tab, setTab] = useState<'users' | 'attendance' | 'salary' | 'roles' | 'logs'>('users')
  const [staff, setStaff] = useState<any[]>([])
  const [roleData, setRoleData] = useState<any>(null)
  const [att, setAtt] = useState<any[]>([])
  const [salaries, setSalaries] = useState<any[]>([])
  const [actLogs, setActLogs] = useState<any[]>([])
  const [loginLogs, setLoginLogs] = useState<any[]>([])
  const [userModal, setUserModal] = useState<any>(null)
  const [selRoleId, setSelRoleId] = useState<number>(0)
  const toast = useAppStore((s) => s.toast)

  async function load() {
    const [st, rd, at, sal] = await Promise.all([
      rpcCall<any[]>('staff.list'),
      rpcCall<any>('staff.roles'),
      rpcCall<any[]>('staff.attendance'),
      rpcCall<any[]>('staff.salaries')
    ])
    setStaff(st); setRoleData(rd); setAtt(at); setSalaries(sal)
    if (!selRoleId && rd.roles?.[1]) setSelRoleId(rd.roles[1].id)
  }

  useEffect(() => { load() }, [])
  useEffect(() => {
    if (tab === 'logs') {
      Promise.all([rpcCall<any[]>('logs.activity'), rpcCall<any[]>('logs.logins')]).then(([a, l]) => { setActLogs(a); setLoginLogs(l) })
    }
  }, [tab])

  const activeRole = roleData?.roles?.find((r: any) => r.id === selRoleId)

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="between">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={`tab-btn ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>Staff & Waiters ({staff.length})</button>
          <button className={`tab-btn ${tab === 'attendance' ? 'active' : ''}`} onClick={() => setTab('attendance')}>Attendance</button>
          <button className={`tab-btn ${tab === 'salary' ? 'active' : ''}`} onClick={() => setTab('salary')}>Salary</button>
          <button className={`tab-btn ${tab === 'roles' ? 'active' : ''}`} onClick={() => setTab('roles')}>Role Permissions</button>
          <button className={`tab-btn ${tab === 'logs' ? 'active' : ''}`} onClick={() => setTab('logs')}>Activity & Login Logs</button>
        </div>
        {tab === 'users' && (
          <button className="btn btn-sm btn-primary" onClick={() => setUserModal({ name: '', username: '', password: '', pin: '', roleCode: 'waiter', phone: '', salaryStr: '0', isActive: true })}>
            <Plus size={14} /> Add Staff / Waiter
          </button>
        )}
      </div>

      {tab === 'users' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Phone</th><th>PIN</th><th className="r">Base Salary</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {staff.map((u) => (
                <tr key={u.id}>
                  <td><b>{u.name}</b></td><td>{u.username}</td><td><span className="badge b-blue">{u.roleName}</span></td><td>{u.phone || '-'}</td>
                  <td>{u.hasPin ? 'Set' : 'None'}</td><td className="r">{fmtMoney(u.baseSalary)}</td>
                  <td><span className={`badge ${u.isActive ? 'b-green' : 'b-red'}`}>{u.isActive ? 'Active' : 'Disabled'}</span></td>
                  <td><button className="btn btn-sm" onClick={() => setUserModal({ ...u, password: '', pin: '', salaryStr: String(toRupees(u.baseSalary)) })}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'attendance' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Role</th><th>Status</th><th>Mark Today</th></tr></thead>
            <tbody>
              {att.map((a) => (
                <tr key={a.userId}>
                  <td><b>{a.userName}</b></td><td>{a.roleName}</td>
                  <td><span className={`badge ${a.status === 'present' ? 'b-green' : a.status === 'half_day' ? 'b-orange' : 'b-red'}`}>{a.status.toUpperCase()}</span></td>
                  <td className="row">
                    {(['present', 'half_day', 'leave', 'absent'] as const).map((st) => (
                      <button key={st} className={`btn btn-sm ${a.status === st ? 'btn-primary' : ''}`} onClick={async () => { await rpcCall('staff.markAttendance', { userId: a.userId, status: st }); load() }}>
                        {st.replace('_', ' ')}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'salary' && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Month</th><th className="r">Days Present</th><th className="r">Base Salary</th><th className="r">Net Payable</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {salaries.map((s) => (
                <tr key={s.userId}>
                  <td><b>{s.userName}</b></td><td>{s.month}</td><td className="r">{s.daysPresent}</td>
                  <td className="r">{fmtMoney(s.baseSalary)}</td><td className="r"><b>{fmtMoney(s.netSalary)}</b></td>
                  <td><span className={`badge ${s.status === 'paid' ? 'b-green' : 'b-orange'}`}>{s.status.toUpperCase()}</span></td>
                  <td>
                    {s.status !== 'paid' && (
                      <button className="btn btn-sm btn-green" onClick={async () => {
                        await rpcCall('staff.paySalary', { userId: s.userId, month: s.month, daysPresent: s.daysPresent, netSalary: s.netSalary })
                        toast(`Salary paid to ${s.userName}`, 'ok'); load()
                      }}><IndianRupee size={13} /> Pay Salary</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'roles' && roleData && (
        <div className="card col">
          <div className="row-wrap">
            <Shield size={16} color="#f97316" />
            {roleData.roles.map((r: any) => (
              <button key={r.id} className={`btn btn-sm ${selRoleId === r.id ? 'btn-primary' : ''}`} onClick={() => setSelRoleId(r.id)}>{r.name}</button>
            ))}
          </div>
          {activeRole && (
            <div className="grid grid-3" style={{ marginTop: 8 }}>
              {roleData.groups.map((g: any) => (
                <div key={g.title} className="card col" style={{ padding: 10 }}>
                  <b style={{ textTransform: 'uppercase', fontSize: 11.5, color: 'var(--orange)' }}>{g.title}</b>
                  {g.items.map((p: string) => {
                    const has = activeRole.permissions.includes(p)
                    return (
                      <label key={p} className="row" style={{ fontSize: 12.5 }}>
                        <input
                          type="checkbox"
                          disabled={activeRole.code === 'admin'}
                          checked={has}
                          onChange={async (e) => {
                            const next = e.target.checked ? [...activeRole.permissions, p] : activeRole.permissions.filter((x: string) => x !== p)
                            await rpcCall('staff.setRolePermissions', { roleId: activeRole.id, permissions: next })
                            load()
                          }}
                        />
                        {roleData.catalogue[p]}
                      </label>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'logs' && (
        <div className="grid grid-2">
          <div className="table-wrap">
            <div style={{ padding: 10, fontWeight: 700, borderBottom: '1px solid var(--border)' }}>Activity Logs</div>
            <table className="tbl">
              <thead><tr><th>Time</th><th>User</th><th>Action</th></tr></thead>
              <tbody>{actLogs.slice(0, 60).map((l) => <tr key={l.id}><td>{new Date(l.at).toLocaleString('en-IN')}</td><td>{l.user_name || '-'}</td><td>{l.action}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="table-wrap">
            <div style={{ padding: 10, fontWeight: 700, borderBottom: '1px solid var(--border)' }}>Login History</div>
            <table className="tbl">
              <thead><tr><th>Time</th><th>User</th><th>Method</th><th>Result</th></tr></thead>
              <tbody>{loginLogs.slice(0, 60).map((l) => <tr key={l.id}><td>{new Date(l.at).toLocaleString('en-IN')}</td><td>{l.username || '-'}</td><td>{l.method}</td><td><span className={`badge ${l.success ? 'b-green' : 'b-red'}`}>{l.success ? 'OK' : 'FAIL'}</span></td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}

      {userModal && (
        <Modal title={userModal.id ? 'Edit Staff Account' : 'Add Staff / Waiter Account'} onClose={() => setUserModal(null)}
          footer={<><button className="btn" onClick={() => setUserModal(null)}>Cancel</button><button className="btn btn-primary" onClick={async () => {
            await rpcCall('staff.save', {
              id: userModal.id, name: userModal.name, username: userModal.username,
              password: userModal.password || undefined, pin: userModal.pin || undefined,
              roleId: userModal.roleId ? Number(userModal.roleId) : undefined, roleCode: userModal.roleCode,
              phone: userModal.phone, baseSalary: toPaise(userModal.salaryStr), isActive: userModal.isActive
            })
            setUserModal(null); toast('Staff account saved', 'ok'); load()
          }}>Save Account</button></>}
        >
          <div className="grid grid-2">
            <div><label className="label">Full Name *</label><input className="input" value={userModal.name} onChange={(e) => setUserModal({ ...userModal, name: e.target.value })} /></div>
            <div><label className="label">Username *</label><input className="input" disabled={!!userModal.id} value={userModal.username} onChange={(e) => setUserModal({ ...userModal, username: e.target.value })} /></div>
            <div><label className="label">Role</label><select className="select" value={userModal.roleId || ''} onChange={(e) => setUserModal({ ...userModal, roleId: e.target.value })}>
              {(roleData?.roles || []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></div>
            <div><label className="label">Unique Login PIN (4-6 digits)</label><input className="input" value={userModal.pin} onChange={(e) => setUserModal({ ...userModal, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })} placeholder="e.g. 2222" /></div>
            <div><label className="label">Password {userModal.id ? '(leave blank to keep)' : ''}</label><input className="input" type="password" value={userModal.password} onChange={(e) => setUserModal({ ...userModal, password: e.target.value })} /></div>
            <div><label className="label">Base Monthly Salary (₹)</label><input className="input" type="number" value={userModal.salaryStr} onChange={(e) => setUserModal({ ...userModal, salaryStr: e.target.value })} /></div>
            <div><label className="label">Phone</label><input className="input" value={userModal.phone || ''} onChange={(e) => setUserModal({ ...userModal, phone: e.target.value })} /></div>
            <div style={{ display: 'flex', alignItems: 'center', paddingTop: 20 }}><label className="row"><input type="checkbox" checked={userModal.isActive !== false} onChange={(e) => setUserModal({ ...userModal, isActive: e.target.checked })} /> Active Account</label></div>
          </div>
        </Modal>
      )}
    </div>
  )
}
