import { useEffect, useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, Modal, ConfirmDialog, LoadingSpinner, Alert, DirtyBadge } from '@/components/ui'
import { AttachmentList } from '@/components/AttachmentList'
import { PermitIssuesPanel } from '@/components/PermitIssuesPanel'
import { effectivePermitExpiry, permitChainStatus } from '@/lib/permitChain'
import { Plus, Save, Trash2, Search } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { cn, formatDate } from '@/lib/utils'
import type { Permit, PermitType, PermitStatus, PermitChainStatus, PermitIssue, Project, WorkOrder } from '@/types'

const statusColors: Record<PermitChainStatus, string> = {
  valid: 'badge-green',
  expiring: 'badge-yellow',
  expired: 'badge-red',
  closed: 'badge-gray',
}
const CHAIN_STATUSES: PermitChainStatus[] = ['valid', 'expiring', 'expired', 'closed']

const PERMIT_TYPES: PermitType[] = ['excavation', 'municipality', 'coordination', 'other']

/** Auto-computed status from expiry_date. */
export function permitStatus(expiryDate: string | null): PermitStatus {
  if (!expiryDate) return 'valid'
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const expiry = new Date(`${expiryDate}T00:00:00`)
  if (expiry < today) return 'expired'
  const horizon = new Date(today)
  horizon.setDate(horizon.getDate() + 30)
  return expiry <= horizon ? 'expiring' : 'valid'
}

/** Days until expiry (negative = days since expiry). */
export function daysUntilExpiry(expiryDate: string): number {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const expiry = new Date(`${expiryDate}T00:00:00`)
  return Math.round((expiry.getTime() - today.getTime()) / 86400000)
}

interface PermitRow extends Permit {
  _dirty?: boolean
}

type IssuesByPermit = Map<string, PermitIssue[]>

const emptyCreateForm = {
  project_id: '', work_order_id: '', permit_type: 'excavation' as PermitType,
  authority: '', permit_number: '', issue_date: '', expiry_date: '',
}

export function PermitsPage() {
  const { t } = useTranslation('permits')
  const { profile } = useAuth()
  const isCompanyAdmin = profile?.role === 'company_admin'
  const [rows, setRows] = useState<PermitRow[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [createForm, setCreateForm] = useState(emptyCreateForm)

  const [issuesByPermit, setIssuesByPermit] = useState<IssuesByPermit>(new Map())

  const fetchData = useCallback(async () => {
    setLoading(true)
    const [permits, pr, wo, issues] = await Promise.all([
      supabase.from('permits')
        .select('*, projects!inner(name, code), work_orders(work_order_number)')
        .order('expiry_date', { ascending: true, nullsFirst: false })
        .limit(1000),
      supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('work_orders').select('id, project_id, work_order_number, contract_id').order('work_order_number').limit(1000),
      supabase.from('permit_issues').select('*').order('created_at').limit(5000),
    ])

    if (permits.error) setError(permits.error.message)
    const flat = ((permits.data ?? []) as (Permit & { projects?: { name: string; code: string }; work_orders?: { work_order_number: string } | null })[]).map((p) => ({
      ...p,
      project_name: p.projects?.name,
      project_code: p.projects?.code,
      work_order_number: p.work_orders?.work_order_number ?? undefined,
    }))
    setRows(flat)
    setProjects((pr.data ?? []) as Project[])
    setWorkOrders((wo.data ?? []) as WorkOrder[])
    const byPermit: IssuesByPermit = new Map()
    ;((issues.data ?? []) as PermitIssue[]).forEach((i) => {
      const list = byPermit.get(i.permit_id) ?? []
      list.push(i)
      byPermit.set(i.permit_id, list)
    })
    setIssuesByPermit(byPermit)
    setLoading(false)
  }, [])

  const chainStatus = useCallback(
    (p: Permit) => permitChainStatus(p, issuesByPermit.get(p.id) ?? []),
    [issuesByPermit]
  )
  const chainExpiry = useCallback(
    (p: Permit) => effectivePermitExpiry(p, issuesByPermit.get(p.id) ?? []),
    [issuesByPermit]
  )

  useEffect(() => { fetchData() }, [fetchData])

  const selectedPermit = useMemo(() => rows.find((r) => r.id === selectedId) ?? null, [rows, selectedId])
  const isDirty = useMemo(() => rows.some((r) => r._dirty), [rows])
  useUnsavedChanges({ isDirty })

  const filteredRows = useMemo(() => {
    let result = rows
    if (projectFilter) result = result.filter((r) => r.project_id === projectFilter)
    if (statusFilter) result = result.filter((r) => chainStatus(r) === statusFilter)
    const q = search.trim().toLowerCase()
    if (q) {
      result = result.filter((r) =>
        r.permit_number.toLowerCase().includes(q) ||
        r.authority.toLowerCase().includes(q) ||
        (r.project_name ?? '').toLowerCase().includes(q) ||
        (r.work_order_number ?? '').toLowerCase().includes(q)
      )
    }
    return result
  }, [rows, search, projectFilter, statusFilter, chainStatus])

  // Work orders for the create form, scoped to the chosen project when set
  const createFormWos = useMemo(
    // Unassigned WOs cannot receive permits — only assigned ones are selectable
    () => workOrders.filter((w) => (!createForm.project_id || w.project_id === createForm.project_id) && (w.contract_id || w.id === createForm.work_order_id)),
    [workOrders, createForm.project_id, createForm.work_order_id]
  )
  const detailWos = useMemo(
    () => workOrders.filter((w) => (!selectedPermit || w.project_id === selectedPermit.project_id) && (w.contract_id || w.id === selectedPermit?.work_order_id)),
    [workOrders, selectedPermit]
  )

  const handleFieldChange = useCallback((field: keyof Permit, value: unknown) => {
    if (!selectedId) return
    setRows((prev) => prev.map((r) => {
      if (r.id !== selectedId || r[field] === value) return r
      const updated = { ...r, [field]: value, _dirty: true }
      if (field === 'project_id') {
        const project = projects.find((p) => p.id === value)
        updated.project_name = project?.name
        updated.project_code = project?.code
        // Clear WO if it belongs to another project
        if (r.work_order_id) {
          const wo = workOrders.find((w) => w.id === r.work_order_id)
          if (wo && wo.project_id !== value) {
            updated.work_order_id = null
            updated.work_order_number = undefined
          }
        }
      }
      if (field === 'work_order_id') {
        updated.work_order_number = workOrders.find((w) => w.id === value)?.work_order_number
      }
      return updated
    }))
  }, [selectedId, projects, workOrders])

  const saveChanges = useCallback(async () => {
    const dirtyRows = rows.filter((r) => r._dirty)
    if (dirtyRows.length === 0) return
    setError(null)
    for (const row of dirtyRows) {
      const { error: err } = await supabase.from('permits').update({
        project_id: row.project_id,
        work_order_id: row.work_order_id || null,
        permit_type: row.permit_type,
        authority: row.authority,
        permit_number: row.permit_number,
        issue_date: row.issue_date || null,
        expiry_date: row.expiry_date || null,
        is_active: row.is_active,
      }).eq('id', row.id)
      if (err) { setError(err.message); return }
    }
    setRows((prev) => prev.map((r) => ({ ...r, _dirty: false })))
    setSuccess(t('permits:detail.saveSuccess', { count: dirtyRows.length }))
    setTimeout(() => setSuccess(null), 3000)
  }, [rows, t])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!createForm.project_id) { setError(t('permits:errors.projectRequired')); return }
    if (!createForm.permit_number.trim()) { setError(t('permits:errors.numberRequired')); return }

    const { data, error: err } = await supabase.from('permits').insert({
      project_id: createForm.project_id,
      work_order_id: createForm.work_order_id || null,
      permit_type: createForm.permit_type,
      authority: createForm.authority.trim(),
      permit_number: createForm.permit_number.trim(),
      issue_date: createForm.issue_date || null,
      expiry_date: createForm.expiry_date || null,
    }).select('*').single()
    if (err) { setError(err.message); return }
    setCreateModalOpen(false)
    setCreateForm(emptyCreateForm)
    await fetchData()
    if (data) setSelectedId((data as Permit).id)
  }

  const handleDelete = async () => {
    if (!deleteId) return
    const { error: err } = await supabase.from('permits').delete().eq('id', deleteId)
    if (err) { setError(err.message); setDeleteId(null); return }
    setRows((prev) => prev.filter((r) => r.id !== deleteId))
    if (selectedId === deleteId) setSelectedId(null)
    setDeleteId(null)
  }

  const expiryHint = (expiry: string | null) => {
    if (!expiry) return null
    const days = daysUntilExpiry(expiry)
    return days >= 0
      ? t('permits:detail.expiresIn', { days })
      : t('permits:detail.expiredDays', { days: -days })
  }

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col" style={{ height: 'calc(100vh - 7rem)' }}>
      <PageHeader
        title={t('permits:title')}
        subtitle={t('permits:subtitle')}
        action={isCompanyAdmin && <button onClick={() => setCreateModalOpen(true)} className="btn btn-primary"><Plus className="h-4 w-4" /> {t('permits:create.title')}</button>}
      />

      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {success && <div className="mb-4"><Alert type="success" message={success} /></div>}

      <div className="flex flex-1 gap-4 overflow-hidden min-h-0">
        {/* Left: Permit List */}
        <div className="w-80 flex-shrink-0 flex flex-col min-h-0">
          <div className="mb-3 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('permits:search')}
              className="input pl-10"
            />
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="input">
              <option value="">{t('permits:allProjects')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input">
              <option value="">{t('permits:allStatuses')}</option>
              {CHAIN_STATUSES.map((s) => (
                <option key={s} value={s}>{t(`permits:status.${s}`)}</option>
              ))}
            </select>
          </div>
          <div className="card flex-1 overflow-y-auto p-0">
            {filteredRows.length === 0 ? (
              <div className="p-4 text-sm text-gray-500 text-center">{t('permits:empty.noPermits')}</div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {filteredRows.map((permit) => (
                  <li key={permit.id}>
                    <button
                      onClick={() => setSelectedId(permit.id)}
                      className={cn(
                        'w-full text-left px-4 py-3 hover:bg-gray-50 transition-colors',
                        selectedId === permit.id && 'bg-brand-50 border-l-4 border-brand-600'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm">{permit.permit_number}</span>
                        <span className={cn('badge text-xs', statusColors[chainStatus(permit)])}>
                          {t(`permits:status.${chainStatus(permit)}`)}
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-1">{t(`permits:types.${permit.permit_type}`)}{permit.authority ? ` — ${permit.authority}` : ''}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{permit.project_name}</div>
                      {chainStatus(permit) !== 'closed' && chainExpiry(permit) && (
                        <div className="text-xs text-gray-400 mt-0.5">{formatDate(chainExpiry(permit))} · {expiryHint(chainExpiry(permit))}</div>
                      )}
                      {permit._dirty && <DirtyBadge dirty />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right: Detail Panel */}
        <div className="flex-1 overflow-y-auto min-h-0">
          {selectedPermit ? (
            <div className="space-y-6">
              <div className="card p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <div className="flex items-center gap-3">
                      <h2 className="text-xl font-semibold">{selectedPermit.permit_number}</h2>
                      <span className={cn('badge text-xs', statusColors[chainStatus(selectedPermit)])}>
                        {t(`permits:status.${chainStatus(selectedPermit)}`)}
                      </span>
                    </div>
                    <p className="text-sm text-gray-500">{selectedPermit.project_name}{selectedPermit.work_order_number ? ` — ${selectedPermit.work_order_number}` : ''}</p>
                    {chainStatus(selectedPermit) !== 'closed' && chainExpiry(selectedPermit) && (
                      <p className="text-xs text-gray-400 mt-0.5">{expiryHint(chainExpiry(selectedPermit))}</p>
                    )}
                  </div>
                  {isCompanyAdmin && (
                    <div className="flex items-center gap-2">
                      <button onClick={saveChanges} disabled={!isDirty} className="btn btn-primary btn-sm">
                        <Save className="h-4 w-4" /> {t('common:buttons.save')}
                      </button>
                      <button
                        onClick={() => setDeleteId(selectedPermit.id)}
                        className="btn btn-secondary btn-sm text-red-600"
                        title={t('permits:detail.delete')}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label">{t('permits:fields.permitNumber')}</label>
                    <input
                      type="text"
                      value={selectedPermit.permit_number}
                      onChange={(e) => handleFieldChange('permit_number', e.target.value)}
                      disabled={!isCompanyAdmin}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('permits:fields.type')}</label>
                    <select
                      value={selectedPermit.permit_type}
                      onChange={(e) => handleFieldChange('permit_type', e.target.value as PermitType)}
                      disabled={!isCompanyAdmin}
                      className="input"
                    >
                      {PERMIT_TYPES.map((type) => <option key={type} value={type}>{t(`permits:types.${type}`)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">{t('permits:fields.project')}</label>
                    <select
                      value={selectedPermit.project_id}
                      onChange={(e) => handleFieldChange('project_id', e.target.value)}
                      disabled={!isCompanyAdmin}
                      className="input"
                    >
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">{t('permits:fields.workOrder')}</label>
                    <select
                      value={selectedPermit.work_order_id ?? ''}
                      onChange={(e) => handleFieldChange('work_order_id', e.target.value || null)}
                      disabled={!isCompanyAdmin}
                      className="input"
                    >
                      <option value="">{t('permits:fields.noWorkOrder')}</option>
                      {detailWos.map((w) => <option key={w.id} value={w.id}>{w.work_order_number}</option>)}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="label">{t('permits:fields.authority')}</label>
                    <input
                      type="text"
                      value={selectedPermit.authority}
                      onChange={(e) => handleFieldChange('authority', e.target.value)}
                      disabled={!isCompanyAdmin}
                      className="input"
                      placeholder={t('permits:fields.authorityPlaceholder')}
                    />
                  </div>
                  <div>
                    <label className="label">{t('permits:fields.issueDate')}</label>
                    <input
                      type="date"
                      value={selectedPermit.issue_date ?? ''}
                      onChange={(e) => handleFieldChange('issue_date', e.target.value || null)}
                      disabled={!isCompanyAdmin}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('permits:fields.expiryDate')}</label>
                    <input
                      type="date"
                      value={selectedPermit.expiry_date ?? ''}
                      onChange={(e) => handleFieldChange('expiry_date', e.target.value || null)}
                      disabled={!isCompanyAdmin}
                      className="input"
                    />
                  </div>
                </div>

                {selectedPermit._dirty && <div className="mt-3"><DirtyBadge dirty /></div>}
              </div>

              <PermitIssuesPanel
                permitId={selectedPermit.id}
                onChanged={(list) => setIssuesByPermit((m) => { const n = new Map(m); n.set(selectedPermit.id, list); return n })}
              />

              <AttachmentList entityType="permit" entityId={selectedPermit.id} />
            </div>
          ) : (
            <div className="card flex h-full items-center justify-center">
              <p className="text-gray-500">{t('permits:empty.selectOrCreate')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Create Permit Modal */}
      <Modal open={createModalOpen} onClose={() => setCreateModalOpen(false)} title={t('permits:create.title')} size="lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('permits:fields.project')}</label>
              <select
                value={createForm.project_id}
                onChange={(e) => setCreateForm({ ...createForm, project_id: e.target.value, work_order_id: '' })}
                className="input"
                required
              >
                <option value="">{t('permits:create.selectProject')}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('permits:fields.workOrder')}</label>
              <select
                value={createForm.work_order_id}
                onChange={(e) => setCreateForm({ ...createForm, work_order_id: e.target.value })}
                className="input"
              >
                <option value="">{t('permits:fields.noWorkOrder')}</option>
                {createFormWos.map((w) => <option key={w.id} value={w.id}>{w.work_order_number}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('permits:fields.type')}</label>
              <select
                value={createForm.permit_type}
                onChange={(e) => setCreateForm({ ...createForm, permit_type: e.target.value as PermitType })}
                className="input"
              >
                {PERMIT_TYPES.map((type) => <option key={type} value={type}>{t(`permits:types.${type}`)}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('permits:fields.permitNumber')}</label>
              <input
                value={createForm.permit_number}
                onChange={(e) => setCreateForm({ ...createForm, permit_number: e.target.value })}
                className="input"
                required
              />
            </div>
            <div className="col-span-2">
              <label className="label">{t('permits:fields.authority')}</label>
              <input
                value={createForm.authority}
                onChange={(e) => setCreateForm({ ...createForm, authority: e.target.value })}
                className="input"
                placeholder={t('permits:fields.authorityPlaceholder')}
              />
            </div>
            <div>
              <label className="label">{t('permits:fields.issueDate')}</label>
              <input
                type="date"
                value={createForm.issue_date}
                onChange={(e) => setCreateForm({ ...createForm, issue_date: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="label">{t('permits:fields.expiryDate')}</label>
              <input
                type="date"
                value={createForm.expiry_date}
                onChange={(e) => setCreateForm({ ...createForm, expiry_date: e.target.value })}
                className="input"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setCreateModalOpen(false)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button type="submit" className="btn btn-primary">{t('common:buttons.create')}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteId !== null}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('permits:detail.delete')}
        message={t('permits:detail.deleteConfirm')}
        confirmLabel={t('common:buttons.delete')}
        danger
      />
    </div>
  )
}
