import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert } from '@/components/ui'
import { SearchableCombobox, type ComboboxItem } from '@/components/combobox/SearchableCombobox'
import { Save, Copy } from 'lucide-react'
import { cn, formatNumber } from '@/lib/utils'
import type { Project, Activity, Contractor } from '@/types'

// ============================================================================
// DailyEntryGrid — ASOC-style mass daily-progress entry
// Context: Project → Link/Section → grid of that project's activities.
// One read-only column per past link-date; only "today" is editable.
// One Save posts all rows. Negative qty = correction (allowed).
// ============================================================================

interface LinkEntry {
  activity_id: string
  entry_date: string
  qty_done: number
  contractor_id: string | null
}

interface RowState {
  qty: string            // today's typed value ('' = untouched)
  contractor_id: string  // today's contractor for the entry
}

export function DailyEntryGrid({ onSaved }: { onSaved?: () => void }) {
  const { t, i18n } = useTranslation(['progress', 'common'])
  const isAr = i18n.language === 'ar'
  const { profile } = useAuth()

  const today = new Date().toISOString().slice(0, 10)

  const [projects, setProjects] = useState<Project[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [contractors, setContractors] = useState<Contractor[]>([])
  const [linkEntries, setLinkEntries] = useState<LinkEntry[]>([])   // entries for this link
  const [doneByActivity, setDoneByActivity] = useState<Record<string, number>>({}) // project-wide done
  const [linkCodes, setLinkCodes] = useState<string[]>([])

  const [projectId, setProjectId] = useState('')
  const [linkCode, setLinkCode] = useState('')
  const [linkContractorId, setLinkContractorId] = useState('') // contractor assigned to the WO on this link
  const [linkWoId, setLinkWoId] = useState('')                // the link's work order (if any)
  const [linkUnassigned, setLinkUnassigned] = useState(false) // link's WO exists but has no contract yet
  const [rows, setRows] = useState<Record<string, RowState>>({})
  const [overrunOk, setOverrunOk] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  // Load reference data once
  useEffect(() => {
    Promise.all([
      supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('contractors').select('*').eq('is_active', true).order('name').limit(500),
    ]).then(([pr, con]) => {
      setProjects((pr.data ?? []) as Project[])
      setContractors((con.data ?? []) as Contractor[])
    })
  }, [])

  // Load activities + entries whenever project changes
  useEffect(() => {
    if (!projectId) {
      setActivities([]); setLinkEntries([]); setDoneByActivity({}); setLinkCodes([]); setRows({})
      return
    }
    Promise.all([
      supabase.from('activities').select('*').eq('project_id', projectId).eq('is_active', true).order('sequence').limit(500),
      supabase.from('progress_entries').select('activity_id, entry_date, qty_done, contractor_id, link_code').eq('project_id', projectId).limit(5000),
    ]).then(([act, en]) => {
      setActivities((act.data ?? []) as Activity[])
      const all = (en.data ?? []) as (LinkEntry & { link_code: string | null })[]
      // Project-wide done per activity (matches v_activity_progress semantics)
      const done: Record<string, number> = {}
      const links = new Set<string>()
      all.forEach((e) => {
        done[e.activity_id] = (done[e.activity_id] ?? 0) + Number(e.qty_done)
        if (e.link_code) links.add(e.link_code)
      })
      setDoneByActivity(done)
      setLinkCodes([...links].sort())
      setLinkEntries([])
      setRows({})
    })
  }, [projectId])

  // Load this link's entries when link changes
  useEffect(() => {
    if (!projectId || !linkCode.trim()) { setLinkEntries([]); setLinkContractorId(''); setLinkWoId(''); setLinkUnassigned(false); return }
    supabase
      .from('progress_entries')
      .select('activity_id, entry_date, qty_done, contractor_id')
      .eq('project_id', projectId)
      .eq('link_code', linkCode.trim())
      .limit(5000)
      .then(({ data }) => setLinkEntries((data ?? []) as LinkEntry[]))
    // The contractor the link's work order is assigned to = the row default.
    // A link whose work order exists but is not assigned yet blocks entry.
    supabase
      .from('work_orders')
      .select('id, contractor_id, contract_id')
      .eq('project_id', projectId)
      .eq('link_code', linkCode.trim())
      .order('created_at', { ascending: false })
      .limit(5)
      .then(({ data }) => {
        const wos = (data ?? []) as { id: string; contractor_id: string | null; contract_id: string | null }[]
        setLinkUnassigned(wos.length > 0 && wos.every((w) => !w.contract_id))
        setLinkContractorId(wos.find((w) => w.contractor_id)?.contractor_id ?? '')
        setLinkWoId(wos.length === 1 ? wos[0].id : '')
      })
  }, [projectId, linkCode])

  const projectItems: ComboboxItem[] = useMemo(
    () => projects.map((p) => ({ id: p.id, label: p.name, code: p.code })),
    [projects]
  )
  const linkItems: ComboboxItem[] = useMemo(
    () => linkCodes.map((l) => ({ id: l, label: l })),
    [linkCodes]
  )
  const contractorItems: ComboboxItem[] = useMemo(
    () => contractors.map((c) => ({ id: c.id, label: c.name })),
    [contractors]
  )

  const activityLabel = (a: Activity) => (isAr && a.name_ar ? a.name_ar : a.name_en)

  // Past dates that have entries for this link (ascending, excluding today)
  const pastDates = useMemo(
    () => [...new Set(linkEntries.filter((e) => e.entry_date !== today).map((e) => e.entry_date))].sort(),
    [linkEntries, today]
  )

  const qtyOn = (activityId: string, date: string) =>
    linkEntries.filter((e) => e.activity_id === activityId && e.entry_date === date)
      .reduce((a, e) => a + Number(e.qty_done), 0)

  // Usual contractor for a link = most recent non-null contractor on this link/activity
  const usualContractor = (activityId: string): string => {
    const hits = linkEntries
      .filter((e) => e.activity_id === activityId && e.contractor_id)
      .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
    if (hits[0]?.contractor_id) return hits[0].contractor_id
    const anyHit = linkEntries.filter((e) => e.contractor_id).sort((a, b) => b.entry_date.localeCompare(a.entry_date))
    return anyHit[0]?.contractor_id ?? linkContractorId
  }

  const setQty = (activityId: string, qty: string) =>
    setRows((prev) => ({ ...prev, [activityId]: { contractor_id: prev[activityId]?.contractor_id ?? usualContractor(activityId), qty } }))
  const setContractor = (activityId: string, contractor_id: string) =>
    setRows((prev) => ({ ...prev, [activityId]: { contractor_id, qty: prev[activityId]?.qty ?? '' } }))

  // Copy the most recent past date's quantities into today's inputs
  const copyYesterday = () => {
    const last = pastDates[pastDates.length - 1]
    if (!last) return
    const next: Record<string, RowState> = { ...rows }
    activities.forEach((a) => {
      const q = qtyOn(a.id, last)
      if (q !== 0) {
        next[a.id] = { qty: String(q), contractor_id: next[a.id]?.contractor_id ?? usualContractor(a.id) }
      }
    })
    setRows(next)
  }

  // Overrun detection: qty exceeds remaining by >20%
  const overrunActivities = useMemo(() => activities.filter((a) => {
    const qty = Number(rows[a.id]?.qty)
    if (!qty) return false
    const remaining = Number(a.target_qty) - (doneByActivity[a.id] ?? 0)
    return qty > remaining && qty - remaining > Math.abs(remaining) * 0.2
  }), [activities, rows, doneByActivity])

  const enteredCount = useMemo(
    () => activities.filter((a) => rows[a.id]?.qty?.trim() !== '' && rows[a.id]?.qty !== undefined).length,
    [activities, rows]
  )
  const loaded = projectId !== '' && linkCode.trim() !== ''

  const saveAll = async () => {
    setError(null)
    if (!loaded) { setError(t('progress:grid.selectContext')); return }
    if (linkUnassigned) { setError(t('progress:grid.notAssignedYet')); return }
    // Authoritative re-check: the link's WOs may resolve to unassigned orders.
    const { data: linkWos } = await supabase
      .from('work_orders').select('contract_id')
      .eq('project_id', projectId).eq('link_code', linkCode.trim()).limit(10)
    if (linkWos && linkWos.length > 0 && linkWos.every((w) => !w.contract_id)) {
      setLinkUnassigned(true); setError(t('progress:grid.notAssignedYet')); return
    }
    if (enteredCount === 0) { setError(t('progress:grid.nothingToSave')); return }
    if (overrunActivities.length > 0 && !overrunOk) { setError(t('progress:daily.overrunNeedsConfirm')); return }

    const payload = activities
      .filter((a) => rows[a.id]?.qty?.trim() !== '' && rows[a.id]?.qty !== undefined)
      .map((a) => ({
        company_id: profile!.company_id,
        entry_date: today,
        project_id: projectId,
        activity_id: a.id,
        link_code: linkCode.trim(),
        work_order_id: linkWoId || null,
        qty_done: Number(rows[a.id].qty),
        contractor_id: rows[a.id].contractor_id || null,
      }))
      .filter((r) => !isNaN(r.qty_done) && r.qty_done !== 0)

    if (payload.length === 0) { setError(t('progress:grid.nothingToSave')); return }

    setSaving(true)
    const { error: err } = await supabase.from('progress_entries').insert(payload)
    setSaving(false)
    if (err) { setError(err.message); return }
    setSuccess(t('progress:grid.saved', { count: payload.length }))
    setTimeout(() => setSuccess(null), 3000)
    setRows({})
    setOverrunOk(false)
    // Refresh link entries + done map
    const { data } = await supabase.from('progress_entries').select('activity_id, entry_date, qty_done, contractor_id').eq('project_id', projectId).eq('link_code', linkCode.trim()).limit(5000)
    setLinkEntries((data ?? []) as LinkEntry[])
    const { data: all } = await supabase.from('progress_entries').select('activity_id, qty_done').eq('project_id', projectId).limit(5000)
    const done: Record<string, number> = {}
    ;((all ?? []) as { activity_id: string; qty_done: number }[]).forEach((e) => { done[e.activity_id] = (done[e.activity_id] ?? 0) + Number(e.qty_done) })
    setDoneByActivity(done)
    onSaved?.()
  }

  const todayCell = (a: Activity, compact = false) => (
    <input
      type="number"
      step="any"
      value={rows[a.id]?.qty ?? ''}
      onChange={(e) => setQty(a.id, e.target.value)}
      className={cn(
        'w-full rounded border px-2 py-1 text-sm text-center',
        rows[a.id]?.qty ? 'border-brand-500 bg-brand-50 font-medium' : 'border-gray-200 bg-white',
        compact && 'mt-1'
      )}
      placeholder="0"
    />
  )

  const contractorCell = (a: Activity) => (
    <SearchableCombobox
      items={contractorItems}
      value={rows[a.id]?.contractor_id ?? usualContractor(a.id)}
      onChange={(v) => setContractor(a.id, v)}
      placeholder={t('progress:daily.noContractor')}
      className="w-36 text-xs"
    />
  )

  return (
    <div className="card mb-6 p-5">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-64">
          <label className="label">{t('progress:grid.project')} *</label>
          <SearchableCombobox items={projectItems} value={projectId} onChange={setProjectId} placeholder={t('progress:daily.selectProject')} />
        </div>
        <div className="w-56">
          <label className="label">{t('progress:grid.link')} *</label>
          <SearchableCombobox
            items={linkItems}
            value={linkCode}
            onChange={setLinkCode}
            onCreateNew={(q) => {
              const code = q.trim()
              if (!code) return
              // Register the code so the combobox keeps displaying it after selection
              if (!linkCodes.includes(code)) setLinkCodes((prev) => [...prev, code].sort())
              setLinkCode(code)
            }}
            createNewLabel={t('progress:grid.newLink')}
            placeholder={t('progress:daily.linkPlaceholder')}
          />
        </div>
        <div>
          <label className="label">{t('progress:grid.date')}</label>
          <input className="input w-36 bg-gray-50" value={today} readOnly />
        </div>
        {loaded && pastDates.length > 0 && (
          <button onClick={copyYesterday} className="btn btn-secondary btn-sm">
            <Copy className="h-4 w-4" /> {t('progress:grid.copyYesterday')}
          </button>
        )}
        {loaded && (
          <button onClick={saveAll} disabled={saving || enteredCount === 0} className="btn btn-primary btn-sm ms-auto">
            <Save className="h-4 w-4" /> {t('progress:grid.saveAll')}
          </button>
        )}
      </div>

      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}
      {success && <div className="mb-3"><Alert type="success" message={success} /></div>}
      {linkUnassigned && (
        <div className="mb-3"><Alert type="error" message={t('progress:grid.notAssignedYet')} /></div>
      )}

      {!loaded ? (
        <p className="py-6 text-center text-sm text-gray-400">{t('progress:grid.hint')}</p>
      ) : activities.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">{t('progress:grid.noActivities')}</p>
      ) : (
        <>
          {/* Desktop grid */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('progress:daily.columns.activity')}</th>
                  <th className="text-right">{t('progress:grid.target')}</th>
                  <th className="text-right">{t('progress:grid.totalDone')}</th>
                  <th className="text-right">{t('progress:grid.remaining')}</th>
                  {pastDates.map((d) => (
                    <th key={d} className="text-right text-gray-400">{d.slice(5)}</th>
                  ))}
                  <th className="bg-brand-50 text-center text-brand-700">{t('progress:grid.todayQty')}</th>
                  <th>{t('progress:daily.columns.contractor')}</th>
                </tr>
              </thead>
              <tbody>
                {activities.map((a) => {
                  const done = doneByActivity[a.id] ?? 0
                  const remaining = Number(a.target_qty) - done
                  const overrun = overrunActivities.includes(a)
                  return (
                    <tr key={a.id} className={cn(rows[a.id]?.qty && 'bg-brand-50/40')}>
                      <td className="font-medium">{activityLabel(a)} <span className="text-xs text-gray-400">({a.uom})</span></td>
                      <td className="text-right">{formatNumber(a.target_qty)}</td>
                      <td className="text-right">{formatNumber(done)}</td>
                      <td className={cn('text-right', remaining < 0 && 'text-red-600')}>{formatNumber(remaining)}</td>
                      {pastDates.map((d) => {
                        const q = qtyOn(a.id, d)
                        return <td key={d} className={cn('text-right text-gray-500', q < 0 && 'text-red-600')}>{q !== 0 ? formatNumber(q) : '—'}</td>
                      })}
                      <td className={cn('bg-brand-50/60 p-1', overrun && 'bg-amber-50')}>
                        <div className="w-28 mx-auto">{todayCell(a)}</div>
                      </td>
                      <td>{contractorCell(a)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-3 lg:hidden">
            {activities.map((a) => {
              const done = doneByActivity[a.id] ?? 0
              const remaining = Number(a.target_qty) - done
              const overrun = overrunActivities.includes(a)
              return (
                <div key={a.id} className={cn('rounded-lg border p-3', rows[a.id]?.qty ? 'border-brand-300 bg-brand-50/40' : 'border-gray-200')}>
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm">{activityLabel(a)}</span>
                    <span className="text-xs text-gray-500">
                      {formatNumber(done)}/{formatNumber(a.target_qty)} {a.uom} · {t('progress:grid.remaining')}: <span className={remaining < 0 ? 'text-red-600' : ''}>{formatNumber(remaining)}</span>
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs text-gray-500">{t('progress:grid.todayQty')}</label>
                      {todayCell(a, true)}
                      {overrun && <p className="mt-1 text-xs text-amber-600">{t('progress:daily.overrunNeedsConfirm')}</p>}
                    </div>
                    <div>
                      <label className="text-xs text-gray-500">{t('progress:daily.columns.contractor')}</label>
                      {contractorCell(a)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Overrun confirmation */}
          {overrunActivities.length > 0 && (
            <label className="mt-3 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
              <input type="checkbox" className="mt-0.5" checked={overrunOk} onChange={(e) => setOverrunOk(e.target.checked)} />
              <span>{t('progress:grid.overrunConfirm', { count: overrunActivities.length })}</span>
            </label>
          )}
        </>
      )}
    </div>
  )
}
