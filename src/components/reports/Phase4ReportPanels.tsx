import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { OPEN_WO_STATUSES } from '@/lib/workOrderStatus'
import { LoadingSpinner } from '@/components/ui'
import { formatDate, formatNumber, cn } from '@/lib/utils'
import { computeProjectProgress, plannedPct, varianceStatus } from '@/lib/progress'
import type { ActivityProgress, Project, ProjectCosts, ProjectProgressStatus, WorkOrderStatus } from '@/types'

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv = [headers.join(','), ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${filename}_${new Date().toISOString().split('T')[0]}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

// ============================================================================
// Daily Progress Report
// ============================================================================
interface DailyRow {
  entry_date: string
  project_name: string
  activity_name: string
  activity_id: string
  uom: string
  contractor_name: string
  link_code: string
  qty_done: number
  cumulative: number
  progress_pct: number
}

export function DailyProgressReport({ search }: { search: string }) {
  const { t, i18n } = useTranslation(['progress', 'reports', 'common'])
  const isAr = i18n.language === 'ar'
  const [rows, setRows] = useState<DailyRow[]>([])
  const [loading, setLoading] = useState(true)
  const [projectFilter, setProjectFilter] = useState('')
  const [activityFilter, setActivityFilter] = useState('')
  const [contractorFilter, setContractorFilter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [activityOptions, setActivityOptions] = useState<{ id: string; label: string }[]>([])
  const [contractorOptions, setContractorOptions] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    async function fetchData() {
      const [en, pr, act, con, ap] = await Promise.all([
        supabase.from('progress_entries')
          .select('entry_date, project_id, activity_id, link_code, qty_done, contractor_id, projects(name), activities(name_en, name_ar, uom), contractors(name)')
          .order('entry_date')
          .limit(5000),
        supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
        supabase.from('activities').select('id, project_id, name_en, name_ar').eq('is_active', true).order('sequence').limit(2000),
        supabase.from('contractors').select('id, name').order('name').limit(500),
        supabase.from('v_activity_progress').select('activity_id, target_qty, done_qty, progress_pct').limit(2000),
      ])
      setProjects((pr.data ?? []) as Project[])
      setActivityOptions(((act.data ?? []) as { id: string; name_en: string; name_ar: string }[]).map((a) => ({
        id: a.id, label: isAr && a.name_ar ? a.name_ar : a.name_en,
      })))
      setContractorOptions((con.data ?? []) as { id: string; name: string }[])

      const targetMap = new Map(((ap.data ?? []) as ActivityProgress[]).map((p) => [p.activity_id, Number(p.target_qty)]))
      const raw = ((en.data ?? []) as {
        entry_date: string; project_id: string; activity_id: string; link_code: string | null
        qty_done: number; contractor_id: string | null
        projects?: { name: string }[] | { name: string } | null
        activities?: { name_en: string; name_ar: string; uom: string }[] | { name_en: string; name_ar: string; uom: string } | null
        contractors?: { name: string }[] | { name: string } | null
      }[]).map((e) => ({
        ...e,
        projects: Array.isArray(e.projects) ? e.projects[0] : e.projects,
        activities: Array.isArray(e.activities) ? e.activities[0] : e.activities,
        contractors: Array.isArray(e.contractors) ? e.contractors[0] : e.contractors,
      }))

      // cumulative per activity, entries already sorted by date
      const cumMap = new Map<string, number>()
      const mapped: DailyRow[] = raw.map((e) => {
        const cum = (cumMap.get(e.activity_id) ?? 0) + Number(e.qty_done)
        cumMap.set(e.activity_id, cum)
        return {
          entry_date: e.entry_date,
          project_name: e.projects?.name ?? '',
          activity_name: isAr && e.activities?.name_ar ? e.activities.name_ar : (e.activities?.name_en ?? ''),
          activity_id: e.activity_id,
          uom: e.activities?.uom ?? '',
          contractor_name: e.contractors?.name ?? '',
          link_code: e.link_code ?? '',
          qty_done: Number(e.qty_done),
          cumulative: cum,
          progress_pct: (() => {
            const target = targetMap.get(e.activity_id) ?? 0
            return target > 0 ? (cum / target) * 100 : 0
          })(),
        }
      })
      setRows(mapped.sort((a, b) => b.entry_date.localeCompare(a.entry_date)))
      setLoading(false)
    }
    fetchData()
  }, [isAr])

  const filtered = useMemo(() => rows.filter((r) => {
    if (projectFilter && !r.project_name.includes(projectFilter)) return false
    if (activityFilter && r.activity_id !== activityFilter) return false
    if (contractorFilter && r.contractor_name !== contractorFilter) return false
    if (from && r.entry_date < from) return false
    if (to && r.entry_date > to) return false
    if (search) {
      const q = search.toLowerCase()
      return [r.project_name, r.activity_name, r.contractor_name, r.link_code].some((v) => v.toLowerCase().includes(q))
    }
    return true
  }), [rows, projectFilter, activityFilter, contractorFilter, from, to, search])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-2 mb-3 flex-wrap no-print">
        <select className="input input-compact max-w-40" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
          <option value="">{t('progress:daily.allProjects')}</option>
          {projects.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
        <select className="input input-compact max-w-40" value={activityFilter} onChange={(e) => setActivityFilter(e.target.value)}>
          <option value="">{t('progress:daily.allActivities')}</option>
          {activityOptions.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        <select className="input input-compact max-w-40" value={contractorFilter} onChange={(e) => setContractorFilter(e.target.value)}>
          <option value="">{t('progress:daily.allContractors')}</option>
          {contractorOptions.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
        </select>
        <input type="date" className="input input-compact w-36" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" className="input input-compact w-36" value={to} onChange={(e) => setTo(e.target.value)} />
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => downloadCsv('daily_progress_report',
            ['date', 'project', 'activity', 'link', 'qty', 'uom', 'cumulative', 'progress_pct', 'contractor'],
            filtered.map((r) => [r.entry_date, r.project_name, r.activity_name, r.link_code, r.qty_done, r.uom, r.cumulative, `${r.progress_pct.toFixed(1)}%`, r.contractor_name]))}
        >
          {t('common:buttons.export')}
        </button>
      </div>
      <div className="card table-container flex-1 overflow-auto">
        <table className="table">
          <thead>
            <tr>
              <th>{t('progress:daily.columns.date')}</th>
              <th>{t('progress:daily.columns.project')}</th>
              <th>{t('progress:daily.columns.activity')}</th>
              <th>{t('progress:daily.columns.link')}</th>
              <th className="text-right">{t('progress:daily.columns.qty')}</th>
              <th className="text-right">{t('progress:reports.cumulative')}</th>
              <th className="text-right">{t('progress:activities.progressPct')}</th>
              <th>{t('progress:daily.columns.contractor')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={8} className="text-center text-gray-400 py-8">{t('progress:daily.empty')}</td></tr>}
            {filtered.map((r, i) => (
              <tr key={i}>
                <td className="whitespace-nowrap">{formatDate(r.entry_date)}</td>
                <td>{r.project_name}</td>
                <td>{r.activity_name}</td>
                <td className="text-gray-500">{r.link_code || '—'}</td>
                <td className="text-right font-medium">{formatNumber(r.qty_done)} {r.uom}</td>
                <td className="text-right">{formatNumber(r.cumulative)} {r.uom}</td>
                <td className={cn('text-right', r.progress_pct > 100 && 'text-amber-600 font-medium')}>
                  {Math.min(r.progress_pct, 100).toFixed(0)}%{r.progress_pct > 100 && ` (+${(r.progress_pct - 100).toFixed(0)}%)`}
                </td>
                <td>{r.contractor_name || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ============================================================================
// Project Control Summary Report
// ============================================================================
interface ControlRow {
  project: Project
  actualPct: number | null
  planPct: number | null
  variance: number | null
  status: ProjectProgressStatus
  consumedCost: number
  boqValue: number
  openWos: number
}

const statusColors: Record<ProjectProgressStatus, string> = {
  on_track: 'badge-green', at_risk: 'badge-yellow', behind: 'badge-red', unknown: 'badge-gray',
}

export function ProjectControlReport({ search }: { search: string }) {
  const { t } = useTranslation(['progress', 'reports', 'common'])
  const [rows, setRows] = useState<ControlRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchData() {
      const [pr, ap, costs, wos, woProg] = await Promise.all([
        supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
        supabase.from('v_activity_progress').select('*').limit(3000),
        supabase.from('v_project_costs').select('*').limit(500),
        supabase.from('work_orders').select('project_id, status').limit(2000),
        supabase.from('v_wo_material_summary').select('project_id, work_order_id, boq_quantity, consumed_quantity').limit(5000),
      ])

      const actByProject = new Map<string, ActivityProgress[]>()
      ;((ap.data ?? []) as ActivityProgress[]).forEach((a) => {
        const list = actByProject.get(a.project_id) ?? []
        list.push(a); actByProject.set(a.project_id, list)
      })
      const costMap = new Map(((costs.data ?? []) as ProjectCosts[]).map((c) => [c.project_id, c]))
      const openWoMap = new Map<string, number>()
      ;((wos.data ?? []) as { project_id: string; status: WorkOrderStatus }[]).forEach((w) => {
        if (OPEN_WO_STATUSES.includes(w.status)) openWoMap.set(w.project_id, (openWoMap.get(w.project_id) ?? 0) + 1)
      })
      const woByProject = new Map<string, Map<string, { boq: number; used: number }>>()
      ;((woProg.data ?? []) as { project_id: string; work_order_id: string; boq_quantity: number; consumed_quantity: number }[]).forEach((w) => {
        const perWo = woByProject.get(w.project_id) ?? new Map<string, { boq: number; used: number }>()
        const cur = perWo.get(w.work_order_id) ?? { boq: 0, used: 0 }
        cur.boq += Number(w.boq_quantity); cur.used += Number(w.consumed_quantity)
        perWo.set(w.work_order_id, cur)
        woByProject.set(w.project_id, perWo)
      })

      const result: ControlRow[] = ((pr.data ?? []) as Project[]).map((p) => {
        const woVals = [...(woByProject.get(p.id)?.values() ?? [])].filter((v) => v.boq > 0).map((v) => Math.min(v.used / v.boq, 1) * 100)
        const woAvg = woVals.length ? woVals.reduce((a, b) => a + b, 0) / woVals.length : null
        const actual = computeProjectProgress(actByProject.get(p.id) ?? [], woAvg)
        const planned = plannedPct(p.start_date, p.end_date)
        const variance = actual != null && planned != null ? actual - planned : null
        return {
          project: p, actualPct: actual, planPct: planned, variance,
          status: varianceStatus(actual, planned),
          consumedCost: costMap.get(p.id)?.consumed_cost ?? 0,
          boqValue: costMap.get(p.id)?.boq_value ?? 0,
          openWos: openWoMap.get(p.id) ?? 0,
        }
      })
      result.sort((a, b) => (a.variance ?? 999) - (b.variance ?? 999))
      setRows(result)
      setLoading(false)
    }
    fetchData()
  }, [])

  const filtered = useMemo(() => {
    if (!search) return rows
    const q = search.toLowerCase()
    return rows.filter((r) => r.project.name.toLowerCase().includes(q) || r.project.code.toLowerCase().includes(q))
  }, [rows, search])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col h-full">
      <div className="flex justify-end mb-3 no-print">
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => downloadCsv('project_control_summary',
            ['project', 'planned_pct', 'actual_pct', 'variance', 'status', 'consumed_cost', 'boq_value', 'open_wos'],
            filtered.map((r) => [r.project.name, r.planPct?.toFixed(1) ?? '', r.actualPct?.toFixed(1) ?? '', r.variance?.toFixed(1) ?? '', r.status, r.consumedCost, r.boqValue, r.openWos]))}
        >
          {t('common:buttons.export')}
        </button>
      </div>
      <div className="card table-container flex-1 overflow-auto">
        <table className="table">
          <thead>
            <tr>
              <th>{t('progress:control.columns.project')}</th>
              <th className="text-right">{t('progress:control.columns.planned')}</th>
              <th className="text-right">{t('progress:control.columns.actual')}</th>
              <th className="text-right">{t('progress:control.columns.variance')}</th>
              <th>{t('progress:control.columns.status')}</th>
              <th className="text-right">{t('progress:control.columns.consumedCost')}</th>
              <th className="text-right">{t('progress:control.columns.boqValue')}</th>
              <th className="text-right">{t('progress:control.columns.openWos')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.project.id}>
                <td><Link to={`/projects/${r.project.id}`} className="font-medium text-brand-700 hover:underline">{r.project.name}</Link></td>
                <td className="text-right">{r.planPct != null ? `${r.planPct.toFixed(1)}%` : '—'}</td>
                <td className="text-right">{r.actualPct != null ? `${r.actualPct.toFixed(1)}%` : '—'}</td>
                <td className={cn('text-right font-medium', r.variance != null && r.variance < 0 && 'text-red-600')}>
                  {r.variance != null ? `${r.variance > 0 ? '+' : ''}${r.variance.toFixed(1)}%` : '—'}
                </td>
                <td><span className={cn('badge', statusColors[r.status])}>{t(`progress:status.${r.status}`)}</span></td>
                <td className="text-right">{formatNumber(r.consumedCost)}</td>
                <td className="text-right">{formatNumber(r.boqValue)}</td>
                <td className="text-right">{r.openWos}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ============================================================================
// Contractor Performance Report
// ============================================================================
interface ContractorRow {
  contractor_id: string | null
  contractor_name: string
  woTotal: number
  woByStatus: Record<string, number>
  consumedByUom: Record<string, number>
  entryCount: number
}

export function ContractorPerformanceReport({ search }: { search: string }) {
  const { t } = useTranslation(['progress', 'reports', 'common'])
  const [rows, setRows] = useState<ContractorRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchData() {
      const [wos, woSummary, entries, cons] = await Promise.all([
        supabase.from('work_orders').select('id, contractor_id, status').limit(2000),
        supabase.from('v_wo_material_summary').select('work_order_id, uom, consumed_quantity').limit(5000),
        supabase.from('progress_entries').select('contractor_id').not('contractor_id', 'is', null).limit(5000),
        supabase.from('contractors').select('id, name').limit(500),
      ])

      const conName = new Map(((cons.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]))
      const woToCon = new Map<string, string | null>()
      const map = new Map<string | null, ContractorRow>()
      const get = (conId: string | null): ContractorRow => {
        if (!map.has(conId)) {
          map.set(conId, {
            contractor_id: conId,
            contractor_name: conId ? (conName.get(conId) ?? '—') : t('common:labels.noContractor'),
            woTotal: 0, woByStatus: {}, consumedByUom: {}, entryCount: 0,
          })
        }
        return map.get(conId)!
      }

      ;((wos.data ?? []) as { id: string; contractor_id: string | null; status: string }[]).forEach((w) => {
        woToCon.set(w.id, w.contractor_id)
        if (!w.contractor_id) return
        const r = get(w.contractor_id)
        r.woTotal++
        r.woByStatus[w.status] = (r.woByStatus[w.status] ?? 0) + 1
      })

      ;((woSummary.data ?? []) as { work_order_id: string; uom: string; consumed_quantity: number }[]).forEach((s) => {
        const conId = woToCon.get(s.work_order_id)
        if (!conId) return
        const r = get(conId)
        const uom = s.uom || '?'
        r.consumedByUom[uom] = (r.consumedByUom[uom] ?? 0) + Number(s.consumed_quantity)
      })

      ;((entries.data ?? []) as { contractor_id: string }[]).forEach((e) => {
        get(e.contractor_id).entryCount++
      })

      setRows([...map.values()].sort((a, b) => b.entryCount - a.entryCount || b.woTotal - a.woTotal))
      setLoading(false)
    }
    fetchData()
  }, [t])

  const filtered = useMemo(() => {
    if (!search) return rows
    const q = search.toLowerCase()
    return rows.filter((r) => r.contractor_name.toLowerCase().includes(q))
  }, [rows, search])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col h-full">
      <div className="flex justify-end mb-3 no-print">
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => downloadCsv('contractor_performance',
            ['contractor', 'wo_total', 'wo_by_status', 'consumed_by_uom', 'entries'],
            filtered.map((r) => [
              r.contractor_name, r.woTotal,
              Object.entries(r.woByStatus).map(([s, c]) => `${s}:${c}`).join('; '),
              Object.entries(r.consumedByUom).map(([u, q]) => `${q} ${u}`).join('; '),
              r.entryCount,
            ]))}
        >
          {t('common:buttons.export')}
        </button>
      </div>
      <div className="card table-container flex-1 overflow-auto">
        <table className="table">
          <thead>
            <tr>
              <th>{t('progress:daily.columns.contractor')}</th>
              <th className="text-right">{t('progress:reports.woCount')}</th>
              <th>{t('progress:control.columns.status')}</th>
              <th>{t('progress:reports.consumedQty')}</th>
              <th className="text-right">{t('progress:reports.entryCount')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={5} className="text-center text-gray-400 py-8">{t('common:messages.noData')}</td></tr>}
            {filtered.map((r) => (
              <tr key={r.contractor_id ?? '_none'}>
                <td className="font-medium">{r.contractor_name}</td>
                <td className="text-right">{r.woTotal}</td>
                <td>
                  <div className="flex gap-1 flex-wrap">
                    {Object.entries(r.woByStatus).map(([s, c]) => (
                      <span key={s} className="badge badge-gray">{s}: {c}</span>
                    ))}
                    {Object.keys(r.woByStatus).length === 0 && '—'}
                  </div>
                </td>
                <td>
                  <div className="flex gap-1 flex-wrap">
                    {Object.entries(r.consumedByUom).map(([u, q]) => (
                      <span key={u} className="badge badge-blue">{formatNumber(q)} {u}</span>
                    ))}
                    {Object.keys(r.consumedByUom).length === 0 && '—'}
                  </div>
                </td>
                <td className="text-right">{r.entryCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
