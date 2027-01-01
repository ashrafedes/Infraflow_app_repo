import { useEffect, useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, Alert, Modal, ConfirmDialog } from '@/components/ui'
import { SearchableCombobox, type ComboboxItem } from '@/components/combobox/SearchableCombobox'
import { DailyEntryGrid } from '@/components/progress/DailyEntryGrid'
import { useAuth } from '@/contexts/AuthContext'
import { Plus, Pencil, Trash2, Download, Upload, Copy } from 'lucide-react'
import { BulkImportModal } from '@/components/import/BulkImportModal'
import { formatDate, formatNumber } from '@/lib/utils'
import type { Project, WorkOrder, Activity, Contractor, ProgressEntry } from '@/types'

interface EntryRow extends ProgressEntry {
  _editing?: boolean
}

const emptyForm = {
  entry_date: new Date().toISOString().split('T')[0],
  project_id: '',
  work_order_id: '',
  activity_id: '',
  link_code: '',
  qty_done: '',
  contractor_id: '',
  notes: '',
  overrun_confirmed: false,
}

export function DailyProgressPage() {
  const { t, i18n } = useTranslation('progress')
  const isAr = i18n.language === 'ar'
  const { profile, user } = useAuth()
  const isCompanyAdmin = profile?.role === 'company_admin'
  const canBackdate = isCompanyAdmin || profile?.role === 'project_control'

  const [entries, setEntries] = useState<EntryRow[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [contractors, setContractors] = useState<Contractor[]>([])
  const [activityDone, setActivityDone] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  // Filters
  const [fProject, setFProject] = useState('')
  const [fActivity, setFActivity] = useState('')
  const [fContractor, setFContractor] = useState('')
  const [fFrom, setFFrom] = useState('')
  const [fTo, setFTo] = useState('')

  // Entry form modal
  const [formOpen, setFormOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    const [en, pr, wo, act, con, ap, profs] = await Promise.all([
      supabase.from('progress_entries')
        .select('*, projects(name), work_orders(work_order_number), contractors(name), activities(name_en, name_ar, uom)')
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(2000),
      supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('work_orders').select('id, project_id, work_order_number, status, contract_id').order('work_order_number').limit(1000),
      supabase.from('activities').select('*').eq('is_active', true).order('sequence').limit(1000),
      supabase.from('contractors').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('v_activity_progress').select('activity_id, done_qty').limit(2000),
      supabase.from('user_profiles').select('id, full_name').limit(500),
    ])
    const profileNames = new Map(((profs.data ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]))
    setEntries(((en.data ?? []) as (ProgressEntry & {
      projects?: { name: string } | null
      work_orders?: { work_order_number: string } | null
      contractors?: { name: string } | null
      activities?: { name_en: string; name_ar: string; uom: string } | null
    })[]).map((e) => ({
      ...e,
      project_name: e.projects?.name,
      work_order_number: e.work_orders?.work_order_number,
      contractor_name: e.contractors?.name,
      activity_name: isAr ? (e.activities?.name_ar || e.activities?.name_en) : e.activities?.name_en,
      activity_uom: e.activities?.uom,
      created_by_name: e.created_by ? profileNames.get(e.created_by) : undefined,
    })))
    setProjects((pr.data ?? []) as Project[])
    setWorkOrders((wo.data ?? []) as WorkOrder[])
    setActivities((act.data ?? []) as Activity[])
    setContractors((con.data ?? []) as Contractor[])
    const doneMap: Record<string, number> = {}
    ;((ap.data ?? []) as { activity_id: string; done_qty: number }[]).forEach((p) => { doneMap[p.activity_id] = Number(p.done_qty) })
    setActivityDone(doneMap)
    setLoading(false)
  }, [isAr])

  useEffect(() => { fetchData() }, [fetchData])

  // ============================================================================
  // Filtered list + totals
  // ============================================================================
  const filtered = useMemo(() => entries.filter((e) => {
    if (fProject && e.project_id !== fProject) return false
    if (fActivity && e.activity_id !== fActivity) return false
    if (fContractor && e.contractor_id !== fContractor) return false
    if (fFrom && e.entry_date < fFrom) return false
    if (fTo && e.entry_date > fTo) return false
    return true
  }), [entries, fProject, fActivity, fContractor, fFrom, fTo])

  const totalQty = useMemo(() => filtered.reduce((a, e) => a + Number(e.qty_done), 0), [filtered])

  // ============================================================================
  // Form helpers
  // ============================================================================
  const projectActivities = useMemo(
    () => activities.filter((a) => a.project_id === form.project_id),
    [activities, form.project_id]
  )
  const projectWos = useMemo(
    () => workOrders.filter((w) => w.project_id === form.project_id && w.contract_id != null),
    [workOrders, form.project_id]
  )
  const selectedActivity = useMemo(
    () => activities.find((a) => a.id === form.activity_id) ?? null,
    [activities, form.activity_id]
  )

  // Overrun check: qty would exceed remaining target by more than 20%
  const overrunInfo = useMemo(() => {
    if (!selectedActivity || selectedActivity.target_qty <= 0 || !form.qty_done) return null
    const done = activityDone[selectedActivity.id] ?? 0
    const editingQty = editingId ? (entries.find((e) => e.id === editingId)?.qty_done ?? 0) : 0
    const remaining = selectedActivity.target_qty - (done - Number(editingQty))
    const qty = Number(form.qty_done)
    if (qty - remaining > remaining * 0.2 && qty > remaining) {
      return { remaining, qty }
    }
    return null
  }, [selectedActivity, activityDone, form.qty_done, editingId, entries])

  const activityItems: ComboboxItem[] = useMemo(
    () => projectActivities.map((a) => ({ id: a.id, label: isAr && a.name_ar ? a.name_ar : a.name_en, code: a.code, subLabel: `${a.uom} · ${t('progress:daily.target')}: ${a.target_qty}` })),
    [projectActivities, isAr, t]
  )

  // ============================================================================
  // CRUD
  // ============================================================================
  const openCreate = () => {
    setEditingId(null)
    setForm({ ...emptyForm })
    setFormOpen(true)
  }

  const openDuplicate = (e: ProgressEntry) => {
    setEditingId(null)
    setForm({
      entry_date: new Date().toISOString().slice(0, 10),
      project_id: e.project_id,
      work_order_id: e.work_order_id ?? '',
      activity_id: e.activity_id,
      link_code: e.link_code ?? '',
      qty_done: String(e.qty_done),
      contractor_id: e.contractor_id ?? '',
      notes: e.notes ?? '',
      overrun_confirmed: false,
    })
    setFormOpen(true)
  }

  const openEdit = (e: ProgressEntry) => {
    setEditingId(e.id)
    setForm({
      entry_date: e.entry_date,
      project_id: e.project_id,
      work_order_id: e.work_order_id ?? '',
      activity_id: e.activity_id,
      link_code: e.link_code ?? '',
      qty_done: String(e.qty_done),
      contractor_id: e.contractor_id ?? '',
      notes: e.notes ?? '',
      overrun_confirmed: false,
    })
    setFormOpen(true)
  }

  const handleSave = async () => {
    setError(null)
    if (!form.project_id) { setError(t('progress:daily.projectRequired')); return }
    if (!form.activity_id) { setError(t('progress:daily.activityRequired')); return }
    const qty = Number(form.qty_done)
    if (!qty || qty <= 0) { setError(t('progress:daily.qtyRequired')); return }
    if (overrunInfo && !form.overrun_confirmed) { setError(t('progress:daily.overrunNeedsConfirm')); return }

    const payload = {
      company_id: profile!.company_id,
      entry_date: form.entry_date,
      project_id: form.project_id,
      work_order_id: form.work_order_id || null,
      activity_id: form.activity_id,
      link_code: form.link_code.trim() || null,
      qty_done: qty,
      contractor_id: form.contractor_id || null,
      notes: form.notes.trim() || null,
    }

    setSaving(true)
    const mapErr = (msg: string) => msg.includes('WO_NOT_ASSIGNED') ? t('progress:grid.notAssignedYet') : msg
    if (editingId) {
      const { error: err } = await supabase.from('progress_entries').update(payload).eq('id', editingId)
      if (err) { setError(mapErr(err.message)); setSaving(false); return }
    } else {
      const { error: err } = await supabase.from('progress_entries').insert(payload)
      if (err) { setError(mapErr(err.message)); setSaving(false); return }
    }
    setSaving(false)
    setFormOpen(false)
    setSuccess(t('progress:daily.saved'))
    setTimeout(() => setSuccess(null), 3000)
    await fetchData()
  }

  const handleDelete = async () => {
    if (!deleteId) return
    const { error: err } = await supabase.from('progress_entries').delete().eq('id', deleteId)
    if (err) { setError(err.message); setDeleteId(null); return }
    setDeleteId(null)
    await fetchData()
  }

  const canModify = (e: ProgressEntry) => isCompanyAdmin || e.created_by === user?.id

  // ============================================================================
  // CSV export
  // ============================================================================
  const exportCsv = () => {
    if (filtered.length === 0) return
    const headers = ['entry_date', 'project', 'work_order', 'activity', 'link_code', 'qty_done', 'uom', 'contractor', 'created_by', 'notes']
    const csv = [
      headers.join(','),
      ...filtered.map((e) => [
        e.entry_date, e.project_name ?? '', e.work_order_number ?? '', e.activity_name ?? '',
        e.link_code ?? '', e.qty_done, e.activity_uom ?? '', e.contractor_name ?? '',
        e.created_by_name ?? '', (e.notes ?? '').replace(/"/g, '""'),
      ].map((v) => `"${v}"`).join(',')),
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `daily_progress_${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <PageHeader
        title={t('progress:daily.title')}
        subtitle={t('progress:daily.subtitle')}
        action={
          <div className="flex gap-2">
            <button onClick={() => setImportOpen(true)} className="btn btn-secondary"><Upload className="h-4 w-4" /> {t('common:buttons.import')}</button>
            <button onClick={openCreate} className="btn btn-primary"><Plus className="h-4 w-4" /> {t('progress:daily.newEntry')}</button>
          </div>
        }
      />

      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {success && <div className="mb-4"><Alert type="success" message={success} /></div>}

      {/* Mass-entry grid — primary daily entry experience */}
      <DailyEntryGrid onSaved={fetchData} />

      {/* Filters */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <select className="input" value={fProject} onChange={(e) => { setFProject(e.target.value); setFActivity('') }}>
          <option value="">{t('progress:daily.allProjects')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input" value={fActivity} onChange={(e) => setFActivity(e.target.value)}>
          <option value="">{t('progress:daily.allActivities')}</option>
          {activities.filter((a) => !fProject || a.project_id === fProject).map((a) => (
            <option key={a.id} value={a.id}>{isAr && a.name_ar ? a.name_ar : a.name_en}</option>
          ))}
        </select>
        <select className="input" value={fContractor} onChange={(e) => setFContractor(e.target.value)}>
          <option value="">{t('progress:daily.allContractors')}</option>
          {contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input type="date" className="input" value={fFrom} onChange={(e) => setFFrom(e.target.value)} title={t('progress:daily.fromDate')} />
        <input type="date" className="input" value={fTo} onChange={(e) => setFTo(e.target.value)} title={t('progress:daily.toDate')} />
        <button onClick={exportCsv} className="btn btn-secondary btn-sm self-center"><Download className="h-4 w-4" /> {t('common:buttons.export')}</button>
      </div>

      {/* List */}
      <div className="card table-container">
        <table className="table">
          <thead>
            <tr>
              <th>{t('progress:daily.columns.date')}</th>
              <th>{t('progress:daily.columns.project')}</th>
              <th>{t('progress:daily.columns.workOrder')}</th>
              <th>{t('progress:daily.columns.activity')}</th>
              <th>{t('progress:daily.columns.link')}</th>
              <th className="text-right">{t('progress:daily.columns.qty')}</th>
              <th>{t('progress:daily.columns.contractor')}</th>
              <th>{t('progress:daily.columns.by')}</th>
              <th className="text-right">{t('movements:columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr><td colSpan={9} className="text-center text-gray-400 py-8">{t('progress:daily.empty')}</td></tr>
            )}
            {filtered.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap">{formatDate(e.entry_date)}</td>
                <td>{e.project_name}</td>
                <td>{e.work_order_number ?? '—'}</td>
                <td>{e.activity_name}</td>
                <td className="text-gray-500">{e.link_code ?? '—'}</td>
                <td className="text-right font-medium whitespace-nowrap">{formatNumber(e.qty_done)} {e.activity_uom}</td>
                <td>{e.contractor_name ?? '—'}</td>
                <td className="text-gray-500">{e.created_by_name ?? '—'}</td>
                <td className="text-right">
                  <div className="flex justify-end gap-1">
                    <button onClick={() => openDuplicate(e)} className="text-gray-400 hover:text-brand-600" title={t('progress:daily.duplicate')}>
                      <Copy className="h-4 w-4" />
                    </button>
                    {canModify(e) && (
                      <>
                        <button onClick={() => openEdit(e)} className="text-gray-400 hover:text-brand-600" title={t('common:buttons.edit')}>
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button onClick={() => setDeleteId(e.id)} className="text-gray-400 hover:text-red-600" title={t('common:buttons.delete')}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {filtered.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-gray-300 font-semibold">
                <td colSpan={5}>{t('progress:daily.totalFiltered', { count: filtered.length })}</td>
                <td className="text-right">{formatNumber(totalQty)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Entry modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? t('progress:daily.editEntry') : t('progress:daily.newEntry')}
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('progress:daily.columns.date')} *</label>
              <input
                type="date"
                className="input disabled:bg-gray-50"
                value={form.entry_date}
                onChange={(e) => setForm({ ...form, entry_date: e.target.value })}
                disabled={!canBackdate}
                title={canBackdate ? undefined : t('progress:daily.backdateRestricted')}
              />
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.project')} *</label>
              <select
                className="input"
                value={form.project_id}
                onChange={(e) => setForm({ ...form, project_id: e.target.value, work_order_id: '', activity_id: '' })}
              >
                <option value="">{t('progress:daily.selectProject')}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.workOrder')}</label>
              <select
                className="input"
                value={form.work_order_id}
                onChange={(e) => setForm({ ...form, work_order_id: e.target.value })}
                disabled={!form.project_id}
              >
                <option value="">{t('progress:daily.noWorkOrder')}</option>
                {projectWos.map((w) => <option key={w.id} value={w.id}>{w.work_order_number}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.activity')} *</label>
              <SearchableCombobox
                items={activityItems}
                value={form.activity_id}
                onChange={(v) => setForm({ ...form, activity_id: v })}
                placeholder={t('progress:daily.selectActivity')}
              />
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.link')}</label>
              <input className="input" value={form.link_code} onChange={(e) => setForm({ ...form, link_code: e.target.value })} placeholder={t('progress:daily.linkPlaceholder')} />
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.qty')} *{selectedActivity ? ` (${selectedActivity.uom})` : ''}</label>
              <input type="number" min="0" step="any" className="input" value={form.qty_done} onChange={(e) => setForm({ ...form, qty_done: e.target.value, overrun_confirmed: false })} />
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.contractor')}</label>
              <select className="input" value={form.contractor_id} onChange={(e) => setForm({ ...form, contractor_id: e.target.value })}>
                <option value="">{t('progress:daily.noContractor')}</option>
                {contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('progress:daily.columns.notes')}</label>
              <input className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>

          {overrunInfo && (
            <label className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.overrun_confirmed}
                onChange={(e) => setForm({ ...form, overrun_confirmed: e.target.checked })}
              />
              <span>
                {t('progress:daily.overrunWarn', {
                  qty: formatNumber(overrunInfo.qty),
                  remaining: formatNumber(overrunInfo.remaining),
                  uom: selectedActivity?.uom ?? '',
                })}
              </span>
            </label>
          )}

          <div className="flex justify-end gap-3">
            <button onClick={() => setFormOpen(false)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button onClick={handleSave} disabled={saving} className="btn btn-primary">
              {saving ? t('common:buttons.loading') : t('common:buttons.save')}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('progress:daily.deleteTitle')}
        message={t('progress:daily.deleteConfirm')}
        confirmLabel={t('common:buttons.delete')}
        danger
      />

      <BulkImportModal entity="progress" open={importOpen} onClose={() => setImportOpen(false)} onDone={fetchData} />
    </div>
  )
}
