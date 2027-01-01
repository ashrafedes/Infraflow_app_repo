import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, Modal, ConfirmDialog, LoadingSpinner, Alert, DirtyBadge } from '@/components/ui'
import { Plus, Save, Trash2, Search } from 'lucide-react'
import { BoqGrid } from '@/components/grid/BoqGrid'
import { AssignmentPanel } from '@/components/contracts/AssignmentPanel'
import { WorkItemsPanel } from '@/components/WorkItemsPanel'
import { AttachmentList } from '@/components/AttachmentList'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { WorkOrderStatusPanel } from '@/components/WorkOrderStatusPanel'
import { AsBuiltPanel } from '@/components/AsBuiltPanel'
import { BillingPanel } from '@/components/BillingPanel'
import { MaterialRequestsPanel } from '@/components/MaterialRequestsPanel'
import { PaymentsPanel } from '@/components/PaymentsPanel'
import { WoPermitsSummary } from '@/components/WoPermitsSummary'
import { woStage, woStatusColors } from '@/lib/workOrderStatus'
import { cn, formatMoney } from '@/lib/utils'
import type { WorkOrder, WorkOrderStatus, Project, WorkLocation, Material } from '@/types'

interface WorkOrderRow extends WorkOrder {
  _dirty?: boolean
}

export function WorkOrdersPage() {
  const { t } = useTranslation('workOrders')
  const [rows, setRows] = useState<WorkOrderRow[]>([])
  const [progressByWo, setProgressByWo] = useState<Map<string, number>>(new Map())
  const [valueByWo, setValueByWo] = useState<Map<string, number>>(new Map())
  const [projects, setProjects] = useState<Project[]>([])
  const [locations, setLocations] = useState<WorkLocation[]>([])
  const [materials, setMaterials] = useState<Material[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [boqDirty, setBoqDirty] = useState(false)

  // Selected WO for detail panel
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // Create WO modal (immutable fields only) — ?create=1 opens it directly (Quick Entry)
  const [searchParams] = useSearchParams()
  const [createModalOpen, setCreateModalOpen] = useState(searchParams.get('create') === '1')
  const [createForm, setCreateForm] = useState({
    work_order_number: '', site_code: '', project_id: '', work_location_id: '',
    supervisor: '', start_date: '', end_date: '',
    class: '', subclass: '', operation_number: '', link_code: '',
  })

  // Detail-panel tabs + the unassigned queue filter + refresh signal for sections
  const [activeTab, setActiveTab] = useState<'overview' | 'items' | 'assignment' | 'materials' | 'docs'>('overview')
  const [listMode, setListMode] = useState<'all' | 'unassigned'>('all')
  const [refreshTick, setRefreshTick] = useState(0)

  const listRef = useRef<HTMLDivElement>(null)

  const fetchValues = useCallback(async () => {
    const { data, error: err } = await supabase.from('v_work_order_value').select('work_order_id, total_value').limit(1000)
    if (err) { setError(err.message); return }
    setValueByWo(new Map((data ?? []).map((v) => [v.work_order_id as string, Number(v.total_value)])))
  }, [])

  const fetchData = async () => {
    const [wo, pr, wl, mat, sum] = await Promise.all([
      supabase.from('work_orders').select('*, projects!inner(name, code), work_locations!inner(name, code), contractors(name)').order('work_order_number').limit(1000),
      supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('work_locations').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('materials').select('*').eq('is_active', true).order('item_number').limit(1000),
      supabase.from('v_wo_material_summary').select('work_order_id, boq_quantity, consumed_quantity').limit(10000),
    ])

    const totals = new Map<string, { boq: number; consumed: number }>()
    ;((sum.data ?? []) as { work_order_id: string; boq_quantity: number; consumed_quantity: number }[]).forEach((r) => {
      const t = totals.get(r.work_order_id) ?? { boq: 0, consumed: 0 }
      t.boq += Number(r.boq_quantity)
      t.consumed += Number(r.consumed_quantity)
      totals.set(r.work_order_id, t)
    })
    const progress = new Map<string, number>()
    totals.forEach((v, id) => {
      progress.set(id, v.boq > 0 ? Math.min(100, Math.max(0, Math.round((v.consumed / v.boq) * 100))) : 0)
    })
    setProgressByWo(progress)

    const flatRows = ((wo.data ?? []) as any[]).map((r) => ({
      ...r,
      project_name: r.projects?.name ?? r.project_name,
      project_code: r.projects?.code ?? r.project_code,
      work_location_name: r.work_locations?.name ?? r.work_location_name,
      work_location_code: r.work_locations?.code ?? r.work_location_code,
      contractor_name: r.contractors?.name ?? r.contractor_name,
    })) as WorkOrderRow[]
    setRows(flatRows)
    setProjects((pr.data ?? []) as Project[])
    setLocations((wl.data ?? []) as WorkLocation[])
    setMaterials((mat.data ?? []) as unknown as Material[])
  }

  useEffect(() => {
    setLoading(true)
    Promise.all([fetchData(), fetchValues()]).finally(() => setLoading(false))
  }, [fetchValues])

  // Deep-link ?wo=<id> selects that WO; otherwise auto-select the first row
  const woParam = searchParams.get('wo')
  useEffect(() => {
    if (woParam && rows.some((r) => r.id === woParam)) {
      if (selectedId !== woParam) setSelectedId(woParam)
      return
    }
    if (!selectedId && rows.length > 0) {
      setSelectedId(rows[0].id)
    }
  }, [rows, selectedId, woParam])

  const selectedWo = useMemo(() => rows.find((r) => r.id === selectedId) ?? null, [rows, selectedId])

  // Stable reference so BoqGrid doesn't re-derive rows on every parent render.
  const woMaterials = useMemo(
    () => materials.filter((m) => !m.project_id || m.project_id === selectedWo?.project_id),
    [materials, selectedWo?.project_id],
  )

  const dirtyRowIds = useMemo(() => {
    const ids = new Set<string>()
    rows.forEach((r) => { if (r._dirty) ids.add(r.id) })
    return ids
  }, [rows])

  const isHeaderDirty = dirtyRowIds.size > 0
  const isDirty = isHeaderDirty || boqDirty

  useUnsavedChanges({ isDirty })

  // ============================================================================
  // Save header changes (inline edits to supervisor, status, dates, contractor)
  // ============================================================================
  const saveHeader = useCallback(async () => {
    const dirtyRows = rows.filter((r) => r._dirty)
    if (dirtyRows.length === 0) return
    setError(null)
    let allOk = true
    for (const row of dirtyRows) {
      const payload = {
        work_order_number: row.work_order_number,
        site_code: row.site_code || null,
        project_id: row.project_id,
        work_location_id: row.work_location_id,
        supervisor: row.supervisor,
        contractor_id: row.contractor_id || null,
        contract_id: row.contract_id,
        assigned_at: row.assigned_at,
        start_date: row.start_date || null,
        end_date: row.end_date || null,
        class: row.class || null,
        subclass: row.subclass || null,
        operation_number: row.operation_number || null,
        link_code: row.link_code || null,
      }
      const { error: err } = await supabase.from('work_orders').update(payload).eq('id', row.id)
      if (err) { setError(err.message); allOk = false; break }
    }
    if (allOk) {
      setRows((prev) => prev.map((r) => ({ ...r, _dirty: false })))
      setSuccess(t('workOrders:detail.saveSuccess', { count: dirtyRows.length }))
      setTimeout(() => setSuccess(null), 3000)
    }
  }, [rows])

  // ============================================================================
  // Handle header field changes
  // ============================================================================
  const handleHeaderFieldChange = useCallback((field: keyof WorkOrder, value: unknown) => {
    if (!selectedId) return
    setRows((prev) => prev.map((r) => {
      if (r.id !== selectedId) return r
      const updated = { ...r, [field]: value }
      // Check if actually changed
      const prevRow = prev.find((p) => p.id === selectedId)
      if (prevRow && prevRow[field] === value) return r
      // The assignment contract belongs to the previous contractor
      if (field === 'contractor_id') Object.assign(updated, { contract_id: null, assigned_at: null })
      return { ...updated, _dirty: true }
    }))
  }, [selectedId])

  // Handle project/work_location change — updates both the id and display name
  const handleProjectChange = useCallback((projectId: string) => {
    if (!selectedId) return
    const project = projects.find((p) => p.id === projectId)
    setRows((prev) => prev.map((r) => {
      if (r.id !== selectedId) return r
      if (r.project_id === projectId) return r
      return { ...r, project_id: projectId, project_name: project?.name, project_code: project?.code, _dirty: true }
    }))
  }, [selectedId, projects])

  const handleWorkLocationChange = useCallback((locationId: string) => {
    if (!selectedId) return
    const loc = locations.find((l) => l.id === locationId)
    setRows((prev) => prev.map((r) => {
      if (r.id !== selectedId) return r
      if (r.work_location_id === locationId) return r
      return { ...r, work_location_id: locationId, work_location_name: loc?.name, work_location_code: loc?.code, _dirty: true }
    }))
  }, [selectedId, locations])

  // ============================================================================
  // Create new WO (modal for immutable fields)
  // ============================================================================
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!createForm.work_order_number.trim()) { setError(t('workOrders:create.errors.woNumberRequired')); return }
    if (!createForm.project_id) { setError(t('workOrders:create.errors.projectRequired')); return }
    if (!createForm.work_location_id) { setError(t('workOrders:create.errors.workLocationRequired')); return }
    if (!createForm.supervisor.trim()) { setError(t('workOrders:create.errors.supervisorRequired')); return }

    const payload = {
      work_order_number: createForm.work_order_number.trim(),
      site_code: createForm.site_code || null,
      project_id: createForm.project_id,
      work_location_id: createForm.work_location_id,
      supervisor: createForm.supervisor.trim(),
      // A WO is issued by Design with NO contractor — assignment is a separate
      // stage handled by assign_work_order() (Assignment panel).
      contractor_id: null,
      status: 'not_started' as WorkOrderStatus,
      start_date: createForm.start_date || null,
      end_date: createForm.end_date || null,
      class: createForm.class || null,
      subclass: createForm.subclass || null,
      operation_number: createForm.operation_number.trim() || null,
      link_code: createForm.link_code.trim() || null,
    }
    const { data, error: err } = await supabase.from('work_orders').insert(payload).select('*').single()
    if (err) { setError(err.message); return }
    setCreateModalOpen(false)
    setCreateForm({ work_order_number: '', site_code: '', project_id: '', work_location_id: '', supervisor: '', start_date: '', end_date: '', class: '', subclass: '', operation_number: '', link_code: '' })
    fetchData()
    // Select the new WO
    if (data) setSelectedId((data as WorkOrder).id)
  }

  // ============================================================================
  // Delete WO
  // ============================================================================
  const handleDelete = async () => {
    if (!deleteId) return
    await supabase.from('work_orders').delete().eq('id', deleteId)
    if (selectedId === deleteId) setSelectedId(null)
    setDeleteId(null)
    fetchData()
  }

  // ============================================================================
  // Keyboard shortcuts
  // ============================================================================
  useKeyboardShortcuts({
    onNew: () => setCreateModalOpen(true),
    onSave: saveHeader,
    onCancel: () => { if (isDirty) fetchData() },
  }, [isDirty, rows, saveHeader])

  const refreshAll = useCallback(() => {
    setRefreshTick((x) => x + 1)
    fetchData()
    fetchValues()
  }, [fetchValues])

  const filteredRows = useMemo(() => {
    let result = rows
    if (listMode === 'unassigned') {
      result = result.filter((r) => woStage(r) === 'unassigned')
    }
    if (projectFilter) {
      result = result.filter((r) => r.project_id === projectFilter)
    }
    if (search.trim()) {
      const q = search.toLowerCase()
      result = result.filter(
        (r) =>
          r.work_order_number.toLowerCase().includes(q) ||
          (r.site_code ?? '').toLowerCase().includes(q) ||
          (r.project_name ?? '').toLowerCase().includes(q) ||
          (r.work_location_name ?? '').toLowerCase().includes(q)
      )
    }
    return result
  }, [rows, search, projectFilter, listMode])

  const unassignedCount = useMemo(() => rows.filter((r) => woStage(r) === 'unassigned').length, [rows])

  const tabs = useMemo(() => ([
    { id: 'overview', label: t('workOrders:tabs.overview') },
    { id: 'items', label: t('workOrders:tabs.items') },
    { id: 'assignment', label: t('workOrders:tabs.assignment') },
    { id: 'materials', label: t('workOrders:tabs.materials') },
    { id: 'docs', label: t('workOrders:tabs.docs') },
  ] as const), [t])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col" style={{ height: 'calc(100vh - 7rem)' }}>
      <PageHeader
        title={t('workOrders:title')}
        subtitle={t('workOrders:subtitle')}
        action={<button onClick={() => setCreateModalOpen(true)} className="btn btn-primary"><Plus className="h-4 w-4" /> {t('workOrders:create.title')}</button>}
      />

      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {success && <div className="mb-4"><Alert type="success" message={success} /></div>}

      <div className="flex flex-1 gap-4 overflow-hidden min-h-0">
        {/* Left: WO List */}
        <div className="w-80 flex-shrink-0 flex flex-col min-h-0">
          <div className="mb-3 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('workOrders:search')}
              className="input pl-10"
            />
          </div>
          <div className="mb-3">
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="input"
            >
              <option value="">{t('workOrders:allProjects')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {/* Assignment queue filter */}
          <div className="mb-3 flex rounded-lg border border-gray-200 bg-gray-50 p-1 text-xs">
            <button
              onClick={() => setListMode('all')}
              className={cn('flex-1 rounded-md px-2 py-1.5 font-medium transition-colors', listMode === 'all' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700')}
            >
              {t('workOrders:queue.all')}
            </button>
            <button
              onClick={() => setListMode('unassigned')}
              className={cn('flex-1 rounded-md px-2 py-1.5 font-medium transition-colors', listMode === 'unassigned' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700')}
            >
              {t('workOrders:queue.unassigned')}
              {unassignedCount > 0 && <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-amber-700">{unassignedCount}</span>}
            </button>
          </div>
          <div ref={listRef} className="card flex-1 overflow-y-auto p-0">
            {filteredRows.length === 0 ? (
              <div className="p-4 text-sm text-gray-500 text-center">{t('workOrders:empty.noWorkOrders')}</div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {filteredRows.map((wo) => (
                  <li key={wo.id}>
                    <button
                      onClick={() => setSelectedId(wo.id)}
                      className={cn(
                        'w-full text-left px-4 py-3 hover:bg-gray-50 transition-colors',
                        selectedId === wo.id && 'bg-brand-50 border-l-4 border-brand-600'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm">{wo.work_order_number}</span>
                        <span className={cn('badge text-xs', woStatusColors[woStage(wo)])}>{t(`common:status.${woStage(wo)}`)}</span>
                      </div>
                      {wo.site_code && (
                        <div className="text-xs text-gray-500 mt-1 font-mono">{wo.site_code}</div>
                      )}
                      <div className="text-xs text-gray-500 mt-0.5">{wo.project_name}</div>
                      <div className="text-xs text-gray-400">{wo.work_location_name}{wo.subclass ? ` · ${wo.subclass}` : ''}</div>
                      {valueByWo.has(wo.id) && (
                        <div className="text-xs font-medium text-gray-700">{t('workOrders:items.total')}: {formatMoney(valueByWo.get(wo.id))}</div>
                      )}
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-brand-500"
                            style={{ width: `${progressByWo.get(wo.id) ?? 0}%` }}
                          />
                        </div>
                        <span className="text-xs text-gray-500 w-8 text-right">{progressByWo.get(wo.id) ?? 0}%</span>
                      </div>
                      {wo._dirty && <DirtyBadge dirty />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right: Detail Panel */}
        <div className="flex-1 overflow-y-auto min-h-0">
          {selectedWo ? (
            <div className="space-y-6">
              {/* Header card with inline-editable fields */}
              <div className="card p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-xl font-semibold">{selectedWo.work_order_number}</h2>
                    <p className="text-sm text-gray-500">{selectedWo.project_name} — {selectedWo.work_location_name}</p>
                    <div className="mt-2 flex items-center gap-2 max-w-xs">
                      <div className="h-2 flex-1 rounded-full bg-gray-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-brand-500"
                          style={{ width: `${progressByWo.get(selectedWo.id) ?? 0}%` }}
                        />
                      </div>
                      <span className="text-sm font-medium text-gray-700">{progressByWo.get(selectedWo.id) ?? 0}%</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={saveHeader} disabled={!isHeaderDirty} className="btn btn-primary btn-sm" title={t('workOrders:detail.saveHeaderTitle')}>
                      <Save className="h-3 w-3" /> {t('workOrders:detail.saveHeader')}
                    </button>
                    <button onClick={() => setDeleteId(selectedWo.id)} className="btn btn-danger btn-sm" title={t('workOrders:detail.deleteWo')}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                  {/* Editable header fields */}
                  <div>
                    <label className="label">{t('workOrders:detail.woNumber')}</label>
                    <input
                      type="text"
                      value={selectedWo.work_order_number}
                      onChange={(e) => handleHeaderFieldChange('work_order_number', e.target.value)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.siteCode')}</label>
                    <input
                      type="text"
                      value={selectedWo.site_code ?? ''}
                      onChange={(e) => handleHeaderFieldChange('site_code', e.target.value || null)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.project')}</label>
                    <select
                      value={selectedWo.project_id}
                      onChange={(e) => handleProjectChange(e.target.value)}
                      className="input"
                    >
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.workLocation')}</label>
                    <select
                      value={selectedWo.work_location_id}
                      onChange={(e) => handleWorkLocationChange(e.target.value)}
                      className="input"
                    >
                      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.class')}</label>
                    <input
                      type="text"
                      value={selectedWo.class ?? ''}
                      onChange={(e) => handleHeaderFieldChange('class', e.target.value || null)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.subclass')}</label>
                    <input
                      type="text"
                      value={selectedWo.subclass ?? ''}
                      onChange={(e) => handleHeaderFieldChange('subclass', e.target.value || null)}
                      className="input"
                    />
                  </div>

                  <div>
                    <label className="label">{t('workOrders:detail.operationNumber')}</label>
                    <input
                      type="text"
                      value={selectedWo.operation_number ?? ''}
                      onChange={(e) => handleHeaderFieldChange('operation_number', e.target.value || null)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.linkCode')}</label>
                    <input
                      type="text"
                      value={selectedWo.link_code ?? ''}
                      onChange={(e) => handleHeaderFieldChange('link_code', e.target.value || null)}
                      className="input"
                    />
                  </div>
                  {/* Editable fields */}
                  <div>
                    <label className="label">{t('workOrders:detail.supervisor')}</label>
                    <input
                      type="text"
                      value={selectedWo.supervisor}
                      onChange={(e) => handleHeaderFieldChange('supervisor', e.target.value)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.contractor')}</label>
                    {/* Contractor is attached only through the Assign action (assignment tab) */}
                    <div className="input bg-gray-50 text-gray-700">
                      {selectedWo.contractor_name ?? t('workOrders:queue.notAssignedYet')}
                    </div>
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.startDate')}</label>
                    <input
                      type="date"
                      value={selectedWo.start_date ?? ''}
                      onChange={(e) => handleHeaderFieldChange('start_date', e.target.value || null)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">{t('workOrders:detail.endDate')}</label>
                    <input
                      type="date"
                      value={selectedWo.end_date ?? ''}
                      onChange={(e) => handleHeaderFieldChange('end_date', e.target.value || null)}
                      className="input"
                    />
                  </div>
                </div>

                {isHeaderDirty && <div className="mt-3"><DirtyBadge dirty /></div>}
              </div>

              {/* Tab bar */}
              <div className="flex gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                      activeTab === tab.id ? 'bg-white text-brand-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activeTab === 'overview' && (
                <div className="card p-6">
                  <WorkOrderStatusPanel workOrderId={selectedWo.id} status={selectedWo.status} assigned={!!selectedWo.contract_id} onChanged={refreshAll} />
                </div>
              )}

              {activeTab === 'items' && (
                <>
                  <div className="card p-6">
                    <WorkItemsPanel workOrderId={selectedWo.id} projectId={selectedWo.project_id} onChange={fetchValues} />
                  </div>
                  <div className="card p-6"><AsBuiltPanel workOrder={selectedWo} refresh={refreshTick} onChanged={refreshAll} /></div>
                  <div className="card p-6"><BillingPanel workOrder={selectedWo} refresh={refreshTick} onChanged={refreshAll} /></div>
                </>
              )}

              {activeTab === 'assignment' && (
                <>
                  <div className="card p-6"><AssignmentPanel workOrder={selectedWo} refresh={refreshTick} onAssigned={refreshAll} /></div>
                  <div className="card p-6"><PaymentsPanel workOrder={selectedWo} refresh={refreshTick} onChanged={refreshAll} /></div>
                </>
              )}

              {activeTab === 'materials' && (
                <>
                  <div className="card p-6"><MaterialRequestsPanel workOrder={selectedWo} refresh={refreshTick} onChanged={refreshAll} /></div>
                  <div className="card p-6">
                    <BoqGrid
                      workOrderId={selectedWo.id}
                      materials={woMaterials}
                      onDirtyChange={setBoqDirty}
                    />
                  </div>
                </>
              )}

              {activeTab === 'docs' && (
                <>
                  <div className="card p-6"><WoPermitsSummary workOrderId={selectedWo.id} refresh={refreshTick} /></div>
                  <AttachmentList entityType="work_order" entityId={selectedWo.id} />
                </>
              )}
            </div>
          ) : (
            <div className="card flex h-full items-center justify-center">
              <p className="text-gray-500">{t('workOrders:empty.selectOrCreate')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Create WO Modal (immutable fields) */}
      <Modal open={createModalOpen} onClose={() => setCreateModalOpen(false)} title={t('workOrders:create.title')} size="lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('workOrders:detail.woNumber')}</label>
              <input value={createForm.work_order_number} onChange={(e) => setCreateForm({ ...createForm, work_order_number: e.target.value })} className="input" required autoFocus />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.siteCode')}</label>
              <input value={createForm.site_code} onChange={(e) => setCreateForm({ ...createForm, site_code: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.project')}</label>
              <select value={createForm.project_id} onChange={(e) => setCreateForm({ ...createForm, project_id: e.target.value })} className="input" required>
                <option value="">{t('workOrders:create.selectProject')}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('workOrders:detail.workLocation')}</label>
              <select value={createForm.work_location_id} onChange={(e) => setCreateForm({ ...createForm, work_location_id: e.target.value })} className="input" required>
                <option value="">{t('workOrders:create.selectLocation')}</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('workOrders:detail.supervisor')}</label>
              <input value={createForm.supervisor} onChange={(e) => setCreateForm({ ...createForm, supervisor: e.target.value })} className="input" required />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.contractor')}</label>
              <div className="input bg-gray-50 text-gray-500">{t('workOrders:create.assignedLater')}</div>
            </div>
            <div>
              <label className="label">{t('workOrders:detail.startDate')}</label>
              <input type="date" value={createForm.start_date} onChange={(e) => setCreateForm({ ...createForm, start_date: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.endDate')}</label>
              <input type="date" value={createForm.end_date} onChange={(e) => setCreateForm({ ...createForm, end_date: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.class')}</label>
              <input value={createForm.class} onChange={(e) => setCreateForm({ ...createForm, class: e.target.value })} className="input" placeholder="e.g. OSP" />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.subclass')}</label>
              <input value={createForm.subclass} onChange={(e) => setCreateForm({ ...createForm, subclass: e.target.value })} className="input" placeholder="e.g. Civil, Fiber" />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.operationNumber')}</label>
              <input value={createForm.operation_number} onChange={(e) => setCreateForm({ ...createForm, operation_number: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('workOrders:detail.linkCode')}</label>
              <input value={createForm.link_code} onChange={(e) => setCreateForm({ ...createForm, link_code: e.target.value })} className="input" />
            </div>
          </div>
          {error && <Alert type="error" message={error} />}
          <p className="text-xs text-gray-500">{t('workOrders:create.statusDefault')}</p>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setCreateModalOpen(false)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button type="submit" className="btn btn-primary">{t('common:buttons.create')}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('workOrders:delete.title')}
        message={t('workOrders:delete.message')}
        confirmLabel={t('common:buttons.delete')}
        danger
      />
    </div>
  )
}
