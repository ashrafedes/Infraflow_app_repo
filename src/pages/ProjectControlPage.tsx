import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, EmptyState } from '@/components/ui'
import { OPEN_WO_STATUSES, WO_STAGES, woStage, woStatusColors, type WorkOrderStage } from '@/lib/workOrderStatus'
import { cn, formatNumber } from '@/lib/utils'
import { computeProjectProgress, plannedPct, varianceStatus } from '@/lib/progress'
import type { Project, ActivityProgress, ProjectCosts, ProjectProgressStatus, WorkOrderStatus } from '@/types'

interface ProjectControlRow {
  project: Project
  actualPct: number | null
  planPct: number | null
  variance: number | null
  status: ProjectProgressStatus
  consumedCost: number
  boqValue: number
  openWos: number
  woStatusCounts: Map<WorkOrderStage, number>
  expiringPermits: number
  overdueMilestones: number
}

const statusColors: Record<ProjectProgressStatus, string> = {
  on_track: 'badge-green',
  at_risk: 'badge-yellow',
  behind: 'badge-red',
  unknown: 'badge-gray',
}

export function ProjectControlPage() {
  const { t } = useTranslation('progress')
  const [rows, setRows] = useState<ProjectControlRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchData() {
      const today = new Date().toISOString().split('T')[0]
      const in30 = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]

      const [pr, ap, costs, wos, permits, ms, woProg, woItems] = await Promise.all([
        supabase.from('projects').select('*').eq('is_active', true).in('status', ['active', 'planned', 'on_hold']).order('name').limit(500),
        supabase.from('v_activity_progress').select('*').limit(3000),
        supabase.from('v_project_costs').select('*').limit(500),
        supabase.from('work_orders').select('project_id, status, contract_id').limit(2000),
        supabase.from('permits').select('project_id').gte('expiry_date', today).lte('expiry_date', in30).eq('is_active', true).limit(1000),
        supabase.from('milestones').select('project_id, planned_date, actual_date').is('actual_date', null).lt('planned_date', today).limit(1000),
        supabase.from('v_wo_material_summary').select('project_id, work_order_id, boq_quantity, consumed_quantity').limit(5000),
        supabase.from('work_order_items').select('project_id, activity_id, qty').limit(10000),
      ])

      const woQtyByProject = new Map<string, Map<string, number>>()
      ;((woItems.data ?? []) as { project_id: string; activity_id: string; qty: number }[]).forEach((i) => {
        const m = woQtyByProject.get(i.project_id) ?? new Map<string, number>()
        m.set(i.activity_id, (m.get(i.activity_id) ?? 0) + Number(i.qty))
        woQtyByProject.set(i.project_id, m)
      })

      const actByProject = new Map<string, ActivityProgress[]>()
      ;((ap.data ?? []) as ActivityProgress[]).forEach((a) => {
        const list = actByProject.get(a.project_id) ?? []
        list.push(a)
        actByProject.set(a.project_id, list)
      })

      const costMap = new Map(((costs.data ?? []) as ProjectCosts[]).map((c) => [c.project_id, c]))

      const openWoMap = new Map<string, number>()
      const statusMap = new Map<string, Map<WorkOrderStage, number>>()
      ;((wos.data ?? []) as { project_id: string; status: WorkOrderStatus; contract_id: string | null }[]).forEach((w) => {
        const counts = statusMap.get(w.project_id) ?? new Map<WorkOrderStage, number>()
        const status = woStage(w)
        counts.set(status, (counts.get(status) ?? 0) + 1)
        statusMap.set(w.project_id, counts)
        if (OPEN_WO_STATUSES.includes(w.status)) openWoMap.set(w.project_id, (openWoMap.get(w.project_id) ?? 0) + 1)
      })

      const permitMap = new Map<string, number>()
      ;((permits.data ?? []) as { project_id: string }[]).forEach((p) => {
        permitMap.set(p.project_id, (permitMap.get(p.project_id) ?? 0) + 1)
      })

      const overdueMap = new Map<string, number>()
      ;((ms.data ?? []) as { project_id: string }[]).forEach((m) => {
        overdueMap.set(m.project_id, (overdueMap.get(m.project_id) ?? 0) + 1)
      })

      // WO progress fallback per project
      const woByProject = new Map<string, { boq: number; used: number }[]>()
      const woLines = (woProg.data ?? []) as { project_id: string; work_order_id: string; boq_quantity: number; consumed_quantity: number }[]
      const woAgg = new Map<string, { project_id: string; boq: number; used: number }>()
      woLines.forEach((w) => {
        const cur = woAgg.get(w.work_order_id) ?? { project_id: w.project_id, boq: 0, used: 0 }
        cur.boq += Number(w.boq_quantity); cur.used += Number(w.consumed_quantity)
        woAgg.set(w.work_order_id, cur)
      })
      woAgg.forEach((v, woId) => {
        const list = woByProject.get(v.project_id) ?? []
        void woId
        list.push({ boq: v.boq, used: v.used })
        woByProject.set(v.project_id, list)
      })

      const result: ProjectControlRow[] = ((pr.data ?? []) as Project[]).map((p) => {
        const acts = actByProject.get(p.id) ?? []
        const woVals = (woByProject.get(p.id) ?? []).filter((v) => v.boq > 0).map((v) => Math.min(v.used / v.boq, 1) * 100)
        const woAvg = woVals.length ? woVals.reduce((a, b) => a + b, 0) / woVals.length : null
        const actual = computeProjectProgress(acts, woAvg, woQtyByProject.get(p.id))
        const planned = plannedPct(p.start_date, p.end_date)
        const variance = actual != null && planned != null ? actual - planned : null
        return {
          project: p,
          actualPct: actual,
          planPct: planned,
          variance,
          status: varianceStatus(actual, planned),
          consumedCost: costMap.get(p.id)?.consumed_cost ?? 0,
          boqValue: costMap.get(p.id)?.boq_value ?? 0,
          openWos: openWoMap.get(p.id) ?? 0,
          woStatusCounts: statusMap.get(p.id) ?? new Map(),
          expiringPermits: permitMap.get(p.id) ?? 0,
          overdueMilestones: overdueMap.get(p.id) ?? 0,
        }
      })

      // Sort worst-first: known variance ascending (most negative first), unknown last
      result.sort((a, b) => {
        if (a.variance == null && b.variance == null) return a.project.name.localeCompare(b.project.name)
        if (a.variance == null) return 1
        if (b.variance == null) return -1
        return a.variance - b.variance
      })

      setRows(result)
      setLoading(false)
    }
    fetchData()
  }, [])

  const behindCount = useMemo(() => rows.filter((r) => r.status === 'behind').length, [rows])

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <PageHeader
        title={t('progress:control.title')}
        subtitle={t('progress:control.subtitle', { behind: behindCount })}
      />

      {rows.length === 0 ? (
        <EmptyState message={t('progress:control.empty')} />
      ) : (
        <div className="card table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('progress:control.columns.project')}</th>
                <th className="text-right">{t('progress:control.columns.actual')}</th>
                <th className="text-right">{t('progress:control.columns.planned')}</th>
                <th className="text-right">{t('progress:control.columns.variance')}</th>
                <th>{t('progress:control.columns.status')}</th>
                <th className="text-right">{t('progress:control.columns.consumedCost')}</th>
                <th className="text-right">{t('progress:control.columns.boqValue')}</th>
                <th className="text-right">{t('progress:control.columns.openWos')}</th>
                <th>{t('progress:control.columns.woStatuses')}</th>
                <th className="text-right">{t('progress:control.columns.expiringPermits')}</th>
                <th className="text-right">{t('progress:control.columns.overdueMilestones')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.project.id}>
                  <td>
                    <Link to={`/projects/${r.project.id}`} className="font-medium text-brand-700 hover:underline">
                      {r.project.code} — {r.project.name}
                    </Link>
                    <div className="text-xs text-gray-400">{r.project.client ?? ''}</div>
                  </td>
                  <td className="text-right font-medium">{r.actualPct != null ? `${r.actualPct.toFixed(1)}%` : '—'}</td>
                  <td className="text-right">{r.planPct != null ? `${r.planPct.toFixed(1)}%` : '—'}</td>
                  <td className={cn('text-right font-medium', r.variance != null && r.variance < 0 && 'text-red-600')}>
                    {r.variance != null ? `${r.variance > 0 ? '+' : ''}${r.variance.toFixed(1)}%` : '—'}
                  </td>
                  <td><span className={cn('badge', statusColors[r.status])}>{t(`progress:status.${r.status}`)}</span></td>
                  <td className="text-right">{formatNumber(r.consumedCost)} {t('common:labels.sar')}</td>
                  <td className="text-right">{formatNumber(r.boqValue)} {t('common:labels.sar')}</td>
                  <td className="text-right">{r.openWos}</td>
                  <td>
                    <div className="flex min-w-40 flex-wrap gap-1">
                      {['unassigned' as const, ...WO_STAGES, 'on_hold' as const, 'cancelled' as const].filter((s) => r.woStatusCounts.has(s)).map((s) => (
                        <span key={s} className={cn('badge', woStatusColors[s])}>{t(`common:status.${s}`)}: {r.woStatusCounts.get(s)}</span>
                      ))}
                    </div>
                  </td>
                  <td className={cn('text-right', r.expiringPermits > 0 && 'text-amber-600 font-medium')}>{r.expiringPermits}</td>
                  <td className={cn('text-right', r.overdueMilestones > 0 && 'text-red-600 font-medium')}>{r.overdueMilestones}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
