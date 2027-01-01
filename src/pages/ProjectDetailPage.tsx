import { useEffect, useState, useCallback, useMemo } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader, LoadingSpinner, EmptyState, Alert, ConfirmDialog, PanelLoading } from '@/components/ui'
import { Datasheet, textCellEditor, numberEditor, checkboxCell, readOnlyCell, dateCellEditor } from '@/components/grid/Datasheet'
import { ArrowLeft, Plus, Save, Trash2, AlertTriangle } from 'lucide-react'
import { cn, formatDate, formatMoney } from '@/lib/utils'
import { computeProjectProgress, milestoneStatus, plannedPct } from '@/lib/progress'
import type { Column } from 'react-data-grid'
import type { Project, Activity, ActivityProgress, Milestone, ProjectProgressStatus, Material } from '@/types'

type Tab = 'details' | 'activities' | 'milestones' | 'materials'

const statusColors: Record<ProjectProgressStatus, string> = {
  on_track: 'badge-green',
  at_risk: 'badge-yellow',
  behind: 'badge-red',
  unknown: 'badge-gray',
}

interface ActivityRow extends Activity {
  _isNew?: boolean
  _dirty?: boolean
  _tempId?: string
  _progress?: ActivityProgress
}

interface MilestoneRow extends Milestone {
  _isNew?: boolean
  _dirty?: boolean
  _tempId?: string
}

let tempCounter = 0
const nextTempId = () => `_new_${++tempCounter}`

export function ProjectDetailPage() {
  const { t, i18n } = useTranslation(['progress', 'common', 'masterData'])
  const { id } = useParams<{ id: string }>()
  const { profile } = useAuth()
  const isAr = i18n.language === 'ar'
  const isAdmin = profile?.role === 'company_admin'

  const [project, setProject] = useState<Project | null>(null)
  const [activities, setActivities] = useState<ActivityRow[]>([])
  const [milestones, setMilestones] = useState<MilestoneRow[]>([])
  const [progress, setProgress] = useState<ActivityProgress[]>([])
  const [woProgressAvg, setWoProgressAvg] = useState<number | null>(null)
  const [woQtyByActivity, setWoQtyByActivity] = useState<Map<string, number>>(new Map())
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('activities')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'activity' | 'milestone'; id: string } | null>(null)
  const [details, setDetails] = useState<Partial<Project>>({})
  const [savingDetails, setSavingDetails] = useState(false)

  // Materials tab — project-scoped materials + their stock + recent movements
  interface ProjMaterial extends Omit<Material, 'category_name'> { category_name?: string | null }
  interface ProjMovement {
    id: string
    movement_number: string
    movement_type: string
    created_at: string
    source_warehouse_id: string | null
    destination_warehouse_id: string | null
    material_movement_lines?: { quantity: number; materials?: { item_number: string }[] | { item_number: string } | null }[]
  }
  const [projMaterials, setProjMaterials] = useState<ProjMaterial[]>([])
  const [projStock, setProjStock] = useState<Map<string, number>>(new Map())
  const [projMovements, setProjMovements] = useState<ProjMovement[]>([])
  const [projWarehouses, setProjWarehouses] = useState<Map<string, string>>(new Map())
  const [matLoaded, setMatLoaded] = useState(false)
  const [matLoading, setMatLoading] = useState(false)

  const fetchProjectMaterials = useCallback(async () => {
    if (!id || matLoaded || matLoading) return
    setMatLoading(true)
    const [mats, stock, mvs, whs] = await Promise.all([
      supabase.from('materials').select('*, material_categories(name)').eq('project_id', id).order('item_number').limit(500),
      supabase.from('v_project_warehouse_stock').select('material_id, balance').eq('project_id', id).limit(5000),
      supabase.from('material_movements')
        .select('id, movement_number, movement_type, created_at, source_warehouse_id, destination_warehouse_id, material_movement_lines(quantity, materials(item_number))')
        .eq('project_id', id).order('created_at', { ascending: false }).limit(50),
      supabase.from('warehouses').select('id, name').eq('is_active', true).limit(500),
    ])
    setProjMaterials(((mats.data ?? []) as (ProjMaterial & { material_categories?: { name: string } | null })[])
      .map((m) => ({ ...m, category_name: m.material_categories?.name ?? null })))
    const st = new Map<string, number>()
    ;((stock.data ?? []) as { material_id: string; balance: number }[]).forEach((s) => {
      st.set(s.material_id, (st.get(s.material_id) ?? 0) + Number(s.balance))
    })
    setProjStock(st)
    setProjMovements((mvs.data ?? []) as unknown as ProjMovement[])
    setProjWarehouses(new Map(((whs.data ?? []) as { id: string; name: string }[]).map((w) => [w.id, w.name])))
    setMatLoaded(true)
    setMatLoading(false)
  }, [id, matLoaded, matLoading])

  useEffect(() => { if (tab === 'materials') fetchProjectMaterials() }, [tab, fetchProjectMaterials])

  const fetchData = useCallback(async () => {
    if (!id) return
    const [pr, act, ms, ap, wo, woItems] = await Promise.all([
      supabase.from('projects').select('*').eq('id', id).single(),
      supabase.from('activities').select('*').eq('project_id', id).order('sequence').limit(500),
      supabase.from('milestones').select('*').eq('project_id', id).order('planned_date').limit(500),
      supabase.from('v_activity_progress').select('*').eq('project_id', id).order('sequence').limit(500),
      supabase.from('v_wo_material_summary').select('work_order_id, boq_quantity, consumed_quantity').eq('project_id', id).limit(2000),
      supabase.from('work_order_items').select('activity_id, qty').eq('project_id', id).limit(5000),
    ])
    setProject((pr.data ?? null) as Project | null)
    setDetails((pr.data ?? {}) as Partial<Project>)
    setActivities((act.data ?? []) as ActivityRow[])
    setMilestones((ms.data ?? []) as MilestoneRow[])
    setProgress((ap.data ?? []) as ActivityProgress[])
    // Fallback: WO-level progress average when no activities
    const wos = (wo.data ?? []) as { work_order_id: string; boq_quantity: number; consumed_quantity: number }[]
    if (wos.length > 0) {
      const perWo = new Map<string, { boq: number; used: number }>()
      wos.forEach((w) => {
        const cur = perWo.get(w.work_order_id) ?? { boq: 0, used: 0 }
        cur.boq += Number(w.boq_quantity); cur.used += Number(w.consumed_quantity)
        perWo.set(w.work_order_id, cur)
      })
      const vals = [...perWo.values()].filter((v) => v.boq > 0).map((v) => Math.min(v.used / v.boq, 1) * 100)
      setWoProgressAvg(vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null)
    } else {
      setWoProgressAvg(null)
    }
    // WO-planned quantities per activity — denominator when the BOQ target is unset
    const woQty = new Map<string, number>()
    ;((woItems.data ?? []) as { activity_id: string; qty: number }[]).forEach((i) => {
      woQty.set(i.activity_id, (woQty.get(i.activity_id) ?? 0) + Number(i.qty))
    })
    setWoQtyByActivity(woQty)
    setLoading(false)
  }, [id])

  useEffect(() => { fetchData() }, [fetchData])

  const progressMap = useMemo(() => new Map(progress.map((p) => [p.activity_id, p])), [progress])

  const { actualPct, planPct, status } = useMemo(() => {
    const actual = computeProjectProgress(progress, woProgressAvg, woQtyByActivity)
    const planned = plannedPct(project?.start_date ?? null, project?.end_date ?? null)
    let st: ProjectProgressStatus = 'unknown'
    if (actual != null && planned != null) {
      const variance = actual - planned
      st = variance >= -5 ? 'on_track' : variance > -15 ? 'at_risk' : 'behind'
    }
    return { actualPct: actual, planPct: planned, status: st }
  }, [progress, woProgressAvg, woQtyByActivity, project])

  const overdueMilestone = useMemo(
    () => milestones.find((m) => milestoneStatus(m) === 'overdue'),
    [milestones]
  )

  const weightSum = useMemo(
    () => milestones.reduce((a, m) => a + (Number(m.weight) || 0), 0),
    [milestones]
  )

  const dirty = useMemo(
    () => activities.some((a) => a._dirty) || milestones.some((m) => m._dirty),
    [activities, milestones]
  )

  // ============================================================================
  // Activities CRUD
  // ============================================================================
  const addActivity = () => {
    const tempId = nextTempId()
    setActivities((prev) => [...prev, {
      id: tempId, company_id: '', project_id: id!, code: '', name_en: '', name_ar: '',
      uom: 'm', target_qty: 0, unit_price: 0, sequence: (prev.length + 1) * 10, is_active: true,
      created_at: new Date().toISOString(), _isNew: true, _dirty: true, _tempId: tempId,
    }])
  }

  const saveActivities = async () => {
    setError(null)
    const dirtyRows = activities.filter((a) => a._dirty)
    for (const row of dirtyRows) {
      if (!row.name_en.trim()) { setError(t('common:validation.nameRequired')); return }
      const payload = {
        company_id: profile!.company_id,
        project_id: id, code: row.code.trim() || `ACT-${row.sequence}`, name_en: row.name_en.trim(),
        name_ar: row.name_ar.trim(), uom: row.uom || 'm',
        target_qty: Number(row.target_qty) || 0, unit_price: Number(row.unit_price) || 0, sequence: Number(row.sequence) || 0,
        is_active: row.is_active,
      }
      if (row._isNew) {
        const { error: err } = await supabase.from('activities').insert(payload)
        if (err) { setError(err.message); return }
      } else {
        const { error: err } = await supabase.from('activities').update(payload).eq('id', row.id)
        if (err) { setError(err.message); return }
      }
    }
    setSuccess(t('progress:activities.saved', { count: dirtyRows.length }))
    setTimeout(() => setSuccess(null), 3000)
    await fetchData()
  }

  // Cell-anchored paste for the activities grid: fills rows/columns from the
  // focused cell; computed columns consume their slot but are skipped.
  const ACTIVITY_PASTE_KEYS = ['code', 'name_en', 'name_ar', 'uom', 'target_qty', 'unit_price', '_value', 'sequence', '_done', '_pct', 'is_active', '_actions']
  const NUMERIC_KEYS = new Set(['target_qty', 'unit_price', 'sequence'])
  const handleActivityPaste = useCallback(({ startRowIdx, startColumnKey, cells }: { startRowIdx: number; startColumnKey: string | null; cells: string[][] }) => {
    if (!isAdmin) return
    const startCol = Math.max(0, ACTIVITY_PASTE_KEYS.indexOf(startColumnKey ?? 'code'))
    setActivities((prev) => {
      const next = [...prev]
      cells.forEach((cellsRow, r) => {
        const idx = startRowIdx + r
        let row = next[idx]
        if (!row) {
          const tempId = nextTempId()
          row = {
            id: tempId, company_id: '', project_id: id!, code: '', name_en: '', name_ar: '',
            uom: 'm', target_qty: 0, unit_price: 0, sequence: (next.length + 1) * 10, is_active: true,
            created_at: new Date().toISOString(), _isNew: true, _dirty: true, _tempId: tempId,
          }
          next.push(row)
        }
        row = { ...row, _dirty: true }
        next[idx] = row
        cellsRow.forEach((val, c) => {
          const key = ACTIVITY_PASTE_KEYS[startCol + c]
          if (!key || key.startsWith('_')) return
          if (NUMERIC_KEYS.has(key)) {
            ;(row as unknown as Record<string, unknown>)[key] = val === '' ? 0 : (parseFloat(val) || 0)
          } else if (key === 'is_active') {
            row.is_active = !/^(0|false|no|inactive)$/i.test(val)
          } else {
            ;(row as unknown as Record<string, unknown>)[key] = val
          }
        })
      })
      return next
    })
  }, [isAdmin, id])

  // ============================================================================
  // Milestones CRUD
  // ============================================================================
  const addMilestone = () => {
    const tempId = nextTempId()
    setMilestones((prev) => [...prev, {
      id: tempId, company_id: '', project_id: id!, name: '', planned_date: null,
      actual_date: null, weight: null, created_at: new Date().toISOString(),
      _isNew: true, _dirty: true, _tempId: tempId,
    }])
  }

  const saveMilestones = async () => {
    setError(null)
    const dirtyRows = milestones.filter((m) => m._dirty)
    const isoDate = /^\d{4}-\d{2}-\d{2}$/
    for (const row of dirtyRows) {
      if (!row.name.trim()) { setError(t('common:validation.nameRequired')); return }
      if ((row.planned_date && !isoDate.test(row.planned_date)) || (row.actual_date && !isoDate.test(row.actual_date))) {
        setError(t('common:validation.invalidDate')); return
      }
      const w = row.weight === null || row.weight === undefined || row.weight === ('' as unknown) ? null : Number(row.weight)
      const payload = {
        company_id: profile!.company_id,
        project_id: id, name: row.name.trim(),
        planned_date: row.planned_date || null, actual_date: row.actual_date || null,
        weight: w !== null && isNaN(w) ? null : w,
      }
      if (row._isNew) {
        const { error: err } = await supabase.from('milestones').insert(payload)
        if (err) { setError(err.message); return }
      } else {
        const { error: err } = await supabase.from('milestones').update(payload).eq('id', row.id)
        if (err) { setError(err.message); return }
      }
    }
    setSuccess(t('progress:milestones.saved', { count: dirtyRows.length }))
    setTimeout(() => setSuccess(null), 3000)
    await fetchData()
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    const { kind, id: rowId } = deleteTarget
    if (kind === 'activity') {
      const row = activities.find((a) => (a._isNew ? a._tempId : a.id) === rowId)
      if (row?._isNew) setActivities((prev) => prev.filter((a) => a._tempId !== rowId))
      else {
        const { error: err } = await supabase.from('activities').delete().eq('id', rowId)
        if (err) { setError(err.message); setDeleteTarget(null); return }
        setActivities((prev) => prev.filter((a) => a.id !== rowId))
      }
    } else {
      const row = milestones.find((m) => (m._isNew ? m._tempId : m.id) === rowId)
      if (row?._isNew) setMilestones((prev) => prev.filter((m) => m._tempId !== rowId))
      else {
        const { error: err } = await supabase.from('milestones').delete().eq('id', rowId)
        if (err) { setError(err.message); setDeleteTarget(null); return }
        setMilestones((prev) => prev.filter((m) => m.id !== rowId))
      }
    }
    setDeleteTarget(null)
  }

  const saveDetails = async () => {
    if (!id) return
    setSavingDetails(true)
    setError(null)
    const { error: err } = await supabase.from('projects').update({
      code: details.code, name: details.name, client: details.client || null,
      start_date: details.start_date || null, end_date: details.end_date || null,
      status: details.status || 'active', description: details.description || null,
      is_active: details.is_active,
    }).eq('id', id)
    setSavingDetails(false)
    if (err) { setError(err.message); return }
    setSuccess(t('common:messages.saved'))
    setTimeout(() => setSuccess(null), 3000)
    await fetchData()
  }

  // ============================================================================
  // Grid columns
  // ============================================================================
  const activityColumns: readonly Column<ActivityRow>[] = useMemo(() => [
    { key: 'code', name: t('common:labels.code'), width: 90, editable: () => isAdmin, renderEditCell: textCellEditor<ActivityRow>(), cellClass: 'font-medium' },
    { key: 'name_en', name: t('progress:activities.nameEn'), width: 180, editable: () => isAdmin, renderEditCell: textCellEditor<ActivityRow>() },
    { key: 'name_ar', name: t('progress:activities.nameAr'), width: 180, editable: () => isAdmin, renderEditCell: textCellEditor<ActivityRow>() },
    { key: 'uom', name: t('progress:activities.uom'), width: 80, editable: () => isAdmin, renderEditCell: textCellEditor<ActivityRow>() },
    { key: 'target_qty', name: t('progress:activities.targetQty'), width: 110, editable: () => isAdmin, renderEditCell: numberEditor<ActivityRow>(), renderCell: readOnlyCell<ActivityRow>((v) => String(v ?? 0)) },
    { key: 'unit_price', name: t('progress:activities.unitPrice'), width: 120, editable: () => isAdmin, renderEditCell: numberEditor<ActivityRow>({ min: 0 }), renderCell: readOnlyCell<ActivityRow>((v) => formatMoney(Number(v ?? 0))) },
    {
      key: '_value', name: t('progress:activities.value'), width: 130, sortable: false,
      renderCell: ({ row }) => <span>{formatMoney(Number(row.target_qty || 0) * Number(row.unit_price || 0))}</span>,
    },
    { key: 'sequence', name: t('progress:activities.sequence'), width: 80, editable: () => isAdmin, renderEditCell: numberEditor<ActivityRow>() },
    {
      key: '_done', name: t('progress:activities.done'), width: 110, sortable: false,
      renderCell: ({ row }) => {
        const p = row._isNew ? undefined : progressMap.get(row.id)
        return <span>{p ? `${p.done_qty} ${p.uom}` : '—'}</span>
      },
    },
    {
      key: '_pct', name: t('progress:activities.progressPct'), width: 100, sortable: false,
      renderCell: ({ row }) => {
        const p = row._isNew ? undefined : progressMap.get(row.id)
        if (!p) return <span>—</span>
        // Fall back to the WO BOQ quantity when the project target is unset
        const effTarget = Number(p.target_qty) > 0 ? Number(p.target_qty) : (woQtyByActivity.get(p.activity_id) ?? 0)
        const pct = effTarget > 0 ? (Number(p.done_qty) / effTarget) * 100 : p.progress_pct
        const over = pct > 100
        return (
          <span className={cn(over && 'text-amber-600 font-medium')}>
            {Math.min(pct, 100).toFixed(0)}%{over && ` (+${(pct - 100).toFixed(0)}%)`}
          </span>
        )
      },
    },
    { key: 'is_active', name: t('common:labels.isActive'), width: 70, renderCell: checkboxCell<ActivityRow>({ disabled: () => !isAdmin }) },
    {
      key: '_actions', name: '', width: 50, sortable: false,
      renderCell: ({ row }) => isAdmin && (
        <button
          onClick={(e) => { e.stopPropagation(); setDeleteTarget({ kind: 'activity', id: row._isNew ? row._tempId! : row.id }) }}
          className="text-gray-400 hover:text-red-600"
          title={t('common:buttons.delete')}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      ),
    },
  ], [t, progressMap, woQtyByActivity, isAdmin])

  const milestoneColumns: readonly Column<MilestoneRow>[] = useMemo(() => [
    { key: 'name', name: t('common:labels.name'), width: 220, editable: () => isAdmin, renderEditCell: textCellEditor<MilestoneRow>(), cellClass: 'font-medium' },
    { key: 'planned_date', name: t('progress:milestones.plannedDate'), width: 130, editable: () => isAdmin, renderEditCell: dateCellEditor<MilestoneRow>(), renderCell: readOnlyCell<MilestoneRow>((v) => v ? formatDate(v as string) : '—') },
    { key: 'actual_date', name: t('progress:milestones.actualDate'), width: 130, editable: () => isAdmin, renderEditCell: dateCellEditor<MilestoneRow>(), renderCell: readOnlyCell<MilestoneRow>((v) => v ? formatDate(v as string) : '—') },
    { key: 'weight', name: t('progress:milestones.weight'), width: 90, editable: () => isAdmin, renderEditCell: numberEditor<MilestoneRow>(), renderCell: readOnlyCell<MilestoneRow>((v) => v == null ? '—' : `${v}%`) },
    {
      key: '_status', name: t('progress:milestones.status'), width: 110, sortable: false,
      renderCell: ({ row }) => {
        const s = milestoneStatus(row)
        const color = s === 'done' ? 'badge-green' : s === 'overdue' ? 'badge-red' : 'badge-gray'
        return <span className={cn('badge', color)}>{t(`progress:milestones.statuses.${s}`)}</span>
      },
    },
    {
      key: '_actions', name: '', width: 50, sortable: false,
      renderCell: ({ row }) => isAdmin && (
        <button
          onClick={(e) => { e.stopPropagation(); setDeleteTarget({ kind: 'milestone', id: row._isNew ? row._tempId! : row.id }) }}
          className="text-gray-400 hover:text-red-600"
          title={t('common:buttons.delete')}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      ),
    },
  ], [t, isAdmin])

  if (loading) return <LoadingSpinner />
  if (!project) return <EmptyState message={t('progress:projectNotFound')} />

  const tabs: { key: Tab; label: string }[] = [
    { key: 'details', label: t('progress:tabs.details') },
    { key: 'activities', label: t('progress:tabs.activities') },
    { key: 'milestones', label: t('progress:tabs.milestones') },
    { key: 'materials', label: t('progress:tabs.materials') },
  ]

  return (
    <div>
      <Link to="/projects" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700">
        <ArrowLeft className="h-4 w-4" /> {t('progress:backToProjects')}
      </Link>

      <PageHeader
        title={`${project.code} — ${project.name}`}
        subtitle={project.client ?? undefined}
        action={
          <div className="flex items-center gap-3">
            {actualPct != null && (
              <div className="text-sm">
                <span className="text-gray-500">{t('progress:actual')}: </span>
                <span className="font-semibold">{actualPct.toFixed(0)}%</span>
                {planPct != null && (
                  <span className="text-gray-500"> / {t('progress:planned')}: {planPct.toFixed(0)}%</span>
                )}
              </div>
            )}
            <span className={cn('badge', statusColors[status])}>{t(`progress:status.${status}`)}</span>
          </div>
        }
      />

      {overdueMilestone && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4" />
          {t('progress:milestones.overdueFlag', { name: overdueMilestone.name, date: overdueMilestone.planned_date ? formatDate(overdueMilestone.planned_date) : '—' })}
        </div>
      )}

      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {success && <div className="mb-4"><Alert type="success" message={success} /></div>}

      {/* Tabs */}
      <div className="mb-4 flex gap-2">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={cn('btn btn-sm', tab === tb.key ? 'btn-primary' : 'btn-secondary')}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === 'details' && (
        <div className="card p-6 max-w-3xl">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('common:labels.code')}</label>
              <input className="input" disabled={!isAdmin} value={details.code ?? ''} onChange={(e) => setDetails((d) => ({ ...d, code: e.target.value }))} />
            </div>
            <div>
              <label className="label">{t('common:labels.name')}</label>
              <input className="input" disabled={!isAdmin} value={details.name ?? ''} onChange={(e) => setDetails((d) => ({ ...d, name: e.target.value }))} />
            </div>
            <div>
              <label className="label">{t('masterData:projects.columns.client')}</label>
              <input className="input" disabled={!isAdmin} value={details.client ?? ''} onChange={(e) => setDetails((d) => ({ ...d, client: e.target.value }))} />
            </div>
            <div>
              <label className="label">{t('masterData:projects.columns.status')}</label>
              <select className="input" disabled={!isAdmin} value={details.status ?? 'active'} onChange={(e) => setDetails((d) => ({ ...d, status: e.target.value as Project['status'] }))}>
                {(['planned', 'active', 'on_hold', 'completed'] as const).map((s) => (
                  <option key={s} value={s}>{t(`masterData:projects.status.${s}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">{t('masterData:projects.columns.startDate')}</label>
              <input type="date" className="input" disabled={!isAdmin} value={details.start_date ?? ''} onChange={(e) => setDetails((d) => ({ ...d, start_date: e.target.value }))} />
            </div>
            <div>
              <label className="label">{t('masterData:projects.columns.endDate')}</label>
              <input type="date" className="input" disabled={!isAdmin} value={details.end_date ?? ''} onChange={(e) => setDetails((d) => ({ ...d, end_date: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="label">{t('masterData:projects.columns.description')}</label>
              <textarea className="input" rows={3} disabled={!isAdmin} value={details.description ?? ''} onChange={(e) => setDetails((d) => ({ ...d, description: e.target.value }))} />
            </div>
          </div>
          {isAdmin && (
            <div className="mt-4 flex justify-end">
              <button onClick={saveDetails} disabled={savingDetails} className="btn btn-primary">
                <Save className="h-4 w-4" /> {savingDetails ? t('common:buttons.loading') : t('common:buttons.save')}
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'activities' && (
        <div className="flex flex-col" style={{ height: 'calc(100vh - 22rem)' }}>
          <div className="mb-3 text-sm">
            <span className="text-gray-500">{t('progress:activities.boqTotal')}: </span>
            <span className="font-semibold">{formatMoney(activities.reduce((sum, a) => sum + Number(a.target_qty || 0) * Number(a.unit_price || 0), 0))}</span>
          </div>
          {isAdmin && (
            <div className="mb-3 flex items-center gap-3">
              <button onClick={addActivity} className="btn btn-secondary btn-sm"><Plus className="h-4 w-4" /> {t('progress:activities.add')}</button>
              <button onClick={saveActivities} disabled={!dirty} className="btn btn-primary btn-sm"><Save className="h-4 w-4" /> {t('common:buttons.saveAll')}</button>
            </div>
          )}
          <div className="card flex-1 overflow-hidden p-0">
            <Datasheet<ActivityRow>
              columns={activityColumns}
              rows={activities}
              onPasteCells={handleActivityPaste}
              onRowsChange={(newRows) => setActivities((prev) => newRows.map((nr) => {
                const prevRow = prev.find((pr) => (pr._isNew ? pr._tempId : pr.id) === (nr._isNew ? nr._tempId : nr.id))
                if (prevRow && JSON.stringify({ ...prevRow, _dirty: undefined }) !== JSON.stringify({ ...nr, _dirty: undefined })) {
                  return { ...nr, _dirty: true }
                }
                return nr
              }))}
              rowKeyGetter={(r) => (r._isNew ? r._tempId! : r.id)}
              emptyMessage={t('progress:activities.empty')}
              rowHeight={36}
            />
          </div>
        </div>
      )}

      {tab === 'milestones' && (
        <div className="flex flex-col" style={{ height: 'calc(100vh - 22rem)' }}>
          <div className="mb-3 flex items-center gap-3">
            {isAdmin && (
              <>
                <button onClick={addMilestone} className="btn btn-secondary btn-sm"><Plus className="h-4 w-4" /> {t('progress:milestones.add')}</button>
                <button onClick={saveMilestones} disabled={!dirty} className="btn btn-primary btn-sm"><Save className="h-4 w-4" /> {t('common:buttons.saveAll')}</button>
              </>
            )}
            {Math.abs(weightSum - 100) > 0.01 && milestones.length > 0 && (
              <span className="text-xs text-amber-600">{t('progress:milestones.weightWarn', { sum: weightSum })}</span>
            )}
          </div>
          <div className="card flex-1 overflow-hidden p-0">
            <Datasheet<MilestoneRow>
              columns={milestoneColumns}
              rows={milestones}
              onRowsChange={(newRows) => setMilestones((prev) => newRows.map((nr) => {
                const prevRow = prev.find((pr) => (pr._isNew ? pr._tempId : pr.id) === (nr._isNew ? nr._tempId : nr.id))
                if (prevRow && JSON.stringify({ ...prevRow, _dirty: undefined }) !== JSON.stringify({ ...nr, _dirty: undefined })) {
                  return { ...nr, _dirty: true }
                }
                return nr
              }))}
              rowKeyGetter={(r) => (r._isNew ? r._tempId! : r.id)}
              emptyMessage={t('progress:milestones.empty')}
              rowHeight={36}
            />
          </div>
        </div>
      )}

      {tab === 'materials' && (
        <div className="space-y-6">
          <div className="card p-6">
            <h3 className="mb-3 font-semibold">{t('progress:projMaterials.title')}</h3>
            {matLoading ? (
              <PanelLoading />
            ) : projMaterials.length === 0 ? (
              <p className="py-3 text-sm text-gray-500">{t('progress:projMaterials.empty')}</p>
            ) : (
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('progress:projMaterials.itemNumber')}</th>
                      <th>{t('progress:projMaterials.description')}</th>
                      <th>{t('progress:projMaterials.category')}</th>
                      <th>{t('progress:projMaterials.uom')}</th>
                      <th className="!text-end">{t('progress:projMaterials.unitCost')}</th>
                      <th className="!text-end">{t('progress:projMaterials.stock')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projMaterials.map((m) => (
                      <tr key={m.id}>
                        <td className="font-medium font-mono text-sm">{m.item_number}</td>
                        <td>{m.short_description}</td>
                        <td className="text-sm text-gray-500">{m.category_name ?? '—'}</td>
                        <td className="text-sm text-gray-500">{m.uom}</td>
                        <td className="text-end">{m.unit_cost != null ? formatMoney(m.unit_cost) : '—'}</td>
                        <td className="text-end font-semibold">{(projStock.get(m.id) ?? 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card p-6">
            <h3 className="mb-3 font-semibold">{t('progress:projMaterials.recentMovements')}</h3>
            {projMovements.length === 0 ? (
              <p className="py-3 text-sm text-gray-500">{t('progress:projMaterials.noMovements')}</p>
            ) : (
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('common:labels.number')}</th>
                      <th>{t('common:labels.type')}</th>
                      <th>{t('common:labels.date')}</th>
                      <th>{t('progress:projMaterials.description')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projMovements.map((mv) => (
                      <tr key={mv.id}>
                        <td className="font-medium">{mv.movement_number}</td>
                        <td><span className="badge badge-gray">{mv.movement_type}</span></td>
                        <td className="text-sm text-gray-500">{formatDate(mv.created_at)}</td>
                        <td className="text-sm text-gray-600">
                          {(mv.material_movement_lines ?? [])
                            .map((l) => `${(Array.isArray(l.materials) ? l.materials[0] : l.materials)?.item_number ?? ''} × ${l.quantity}`)
                            .join(', ')}
                          {mv.source_warehouse_id || mv.destination_warehouse_id
                            ? ` · ${projWarehouses.get(mv.source_warehouse_id ?? '') ?? ''}${mv.source_warehouse_id && mv.destination_warehouse_id ? ' → ' : ''}${projWarehouses.get(mv.destination_warehouse_id ?? '') ?? ''}`
                            : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={t('common:buttons.delete')}
        message={deleteTarget?.kind === 'activity' ? t('progress:activities.deleteConfirm') : t('progress:milestones.deleteConfirm')}
        confirmLabel={t('common:buttons.delete')}
        danger
      />

      {/* keep isAr referenced for future bilingual name display */}
      <span className="hidden">{isAr ? '' : ''}</span>
    </div>
  )
}
