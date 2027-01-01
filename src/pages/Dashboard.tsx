import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { OPEN_WO_STATUSES } from '@/lib/workOrderStatus'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader, LoadingSpinner, FeatureGate, LockedState } from '@/components/ui'
import { FEATURES } from '@/lib/entitlements'
import { formatNumber, formatDate } from '@/lib/utils'
import { ArrowLeftRight, Package, ClipboardList, AlertTriangle, TrendingUp, FileBadge, Gauge } from 'lucide-react'
import { QUICK_TASKS } from '@/components/Layout'
import type { MovementDetail, WarehouseBalance, ActivityProgress, Project, PermitIssue } from '@/types'
import { permitStatus, daysUntilExpiry } from '@/pages/PermitsPage'
import { effectivePermitExpiry, permitChainStatus } from '@/lib/permitChain'
import { computeProjectProgress, plannedPct, varianceStatus } from '@/lib/progress'

interface ExpiringPermit {
  id: string
  permit_number: string
  expiry_date: string | null
  project_name?: string
}

export function Dashboard() {
  const { t } = useTranslation('dashboard')
  const { profile } = useAuth()
  const [loading, setLoading] = useState(true)
  const [recentMovements, setRecentMovements] = useState<MovementDetail[]>([])
  const [warehouseBalances, setWarehouseBalances] = useState<WarehouseBalance[]>([])
  const [trend, setTrend] = useState<number[]>([])
  const [stockValue, setStockValue] = useState({ total: 0, noCostItems: 0 })
  const [woUtilization, setWoUtilization] = useState({ avg: 0, count: 0 })
  const [expiringPermits, setExpiringPermits] = useState<ExpiringPermit[]>([])
  const [stats, setStats] = useState({ workOrders: 0, materials: 0, movements: 0, lowStock: 0 })
  const [projectsBehind, setProjectsBehind] = useState(0)

  useEffect(() => {
    async function fetchData() {
      const since = new Date()
      since.setDate(since.getDate() - 29)
      const sinceStr = since.toISOString().slice(0, 10)
      const permitHorizon = new Date()
      permitHorizon.setDate(permitHorizon.getDate() + 30)
      const permitHorizonStr = permitHorizon.toISOString().slice(0, 10)

      const [movements, balances, woCount, matCount, mvCount, trendRows, matCosts, activeWos, woSummary, permits, projectsRes, actProgress, woItems, permitIssues] = await Promise.all([
        supabase
          .from('v_movement_details')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(10),
        supabase
          .from('v_warehouse_balance')
          .select('*')
          .order('current_balance', { ascending: true })
          .limit(1000),
        supabase.from('work_orders').select('id', { count: 'exact', head: true }).in('status', OPEN_WO_STATUSES),
        supabase.from('materials').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase.from('material_movements').select('id', { count: 'exact', head: true }),
        supabase.from('material_movements').select('movement_date').gte('movement_date', sinceStr).limit(5000),
        supabase.from('materials').select('id, unit_cost').not('unit_cost', 'is', null),
        supabase.from('work_orders').select('id').in('status', OPEN_WO_STATUSES).limit(1000),
        supabase.from('v_wo_material_summary').select('work_order_id, project_id, boq_quantity, consumed_quantity').limit(10000),
        supabase.from('permits').select('id, permit_number, permit_type, expiry_date, projects(name)').eq('is_active', true).lte('expiry_date', permitHorizonStr).order('expiry_date').limit(50),
        supabase.from('projects').select('id, code, name, client, start_date, end_date, status').eq('is_active', true).limit(500),
        supabase.from('v_activity_progress').select('project_id, activity_id, target_qty, done_qty, progress_pct').limit(3000),
        supabase.from('work_order_items').select('project_id, activity_id, qty').limit(10000),
        supabase.from('permit_issues').select('permit_id, issue_type, expiry_date').limit(5000),
      ])

      setRecentMovements((movements.data ?? []) as MovementDetail[])
      const allBalances = (balances.data ?? []) as WarehouseBalance[]
      setWarehouseBalances(allBalances.slice(0, 10))
      const costByMaterial = new Map(((matCosts.data ?? []) as { id: string; unit_cost: number }[]).map((m) => [m.id, m.unit_cost]))
      let valueTotal = 0
      let noCostItems = 0
      allBalances.forEach((b) => {
        const cost = costByMaterial.get(b.material_id)
        if (cost == null) { noCostItems++; return }
        valueTotal += b.current_balance * cost
      })
      setStockValue({ total: valueTotal, noCostItems })
      const activeWoIds = new Set(((activeWos.data ?? []) as { id: string }[]).map((w) => w.id))
      const woTotals = new Map<string, { boq: number; consumed: number }>()
      ;((woSummary.data ?? []) as { work_order_id: string; boq_quantity: number; consumed_quantity: number }[]).forEach((r) => {
        if (!activeWoIds.has(r.work_order_id)) return
        const t = woTotals.get(r.work_order_id) ?? { boq: 0, consumed: 0 }
        t.boq += Number(r.boq_quantity)
        t.consumed += Number(r.consumed_quantity)
        woTotals.set(r.work_order_id, t)
      })
      const progressValues = [...woTotals.values()]
        .filter((v) => v.boq > 0)
        .map((v) => Math.min(100, (v.consumed / v.boq) * 100))
      setWoUtilization({
        avg: progressValues.length > 0 ? Math.round(progressValues.reduce((a, b) => a + b, 0) / progressValues.length) : 0,
        count: progressValues.length,
      })

      // "Projects Behind" strip — same computation as Project Control page
      const woRows = (woSummary.data ?? []) as { work_order_id: string; project_id: string; boq_quantity: number; consumed_quantity: number }[]
      const woByProject = new Map<string, Map<string, { boq: number; used: number }>>()
      woRows.forEach((r) => {
        const perWo = woByProject.get(r.project_id) ?? new Map<string, { boq: number; used: number }>()
        const cur = perWo.get(r.work_order_id) ?? { boq: 0, used: 0 }
        cur.boq += Number(r.boq_quantity); cur.used += Number(r.consumed_quantity)
        perWo.set(r.work_order_id, cur)
        woByProject.set(r.project_id, perWo)
      })
      const actsByProject = new Map<string, ActivityProgress[]>()
      ;((actProgress.data ?? []) as ActivityProgress[]).forEach((a) => {
        const list = actsByProject.get(a.project_id) ?? []
        list.push(a)
        actsByProject.set(a.project_id, list)
      })
      const woQtyByProject = new Map<string, Map<string, number>>()
      ;((woItems.data ?? []) as { project_id: string; activity_id: string; qty: number }[]).forEach((i) => {
        const m = woQtyByProject.get(i.project_id) ?? new Map<string, number>()
        m.set(i.activity_id, (m.get(i.activity_id) ?? 0) + Number(i.qty))
        woQtyByProject.set(i.project_id, m)
      })
      let behind = 0
      ;((projectsRes.data ?? []) as Project[]).forEach((p) => {
        const woVals = [...(woByProject.get(p.id)?.values() ?? [])]
          .filter((v) => v.boq > 0).map((v) => Math.min(v.used / v.boq, 1) * 100)
        const woAvg = woVals.length ? woVals.reduce((a, b) => a + b, 0) / woVals.length : null
        const actual = computeProjectProgress(actsByProject.get(p.id) ?? [], woAvg, woQtyByProject.get(p.id))
        const planned = plannedPct(p.start_date, p.end_date)
        if (varianceStatus(actual, planned) === 'behind') behind++
      })
      setProjectsBehind(behind)
      const issuesByPermit = new Map<string, { issue_type: string; expiry_date: string | null }[]>()
      ;((permitIssues.data ?? []) as { permit_id: string; issue_type: string; expiry_date: string | null }[]).forEach((i) => {
        const list = issuesByPermit.get(i.permit_id) ?? []
        list.push(i)
        issuesByPermit.set(i.permit_id, list)
      })
      setExpiringPermits(((permits.data ?? []) as { id: string; permit_number: string; expiry_date: string | null; projects: { name: string }[] }[])
        // The issue chain wins: closed permits and extended permits leave the queue
        .filter((p) => {
          const issues = issuesByPermit.get(p.id) ?? []
          const status = permitChainStatus({ expiry_date: p.expiry_date }, issues as PermitIssue[])
          const eff = effectivePermitExpiry({ expiry_date: p.expiry_date }, issues as PermitIssue[])
          return (status === 'expiring' || status === 'expired') && eff !== null && eff <= permitHorizonStr
        })
        .map((p) => ({
          id: p.id,
          permit_number: p.permit_number,
          expiry_date: effectivePermitExpiry({ expiry_date: p.expiry_date }, (issuesByPermit.get(p.id) ?? []) as PermitIssue[]),
          project_name: (Array.isArray(p.projects) ? p.projects[0] : p.projects)?.name,
        })))
      const byDay = new Map<string, number>()
      ;((trendRows.data ?? []) as { movement_date: string }[]).forEach((r) => {
        byDay.set(r.movement_date, (byDay.get(r.movement_date) ?? 0) + 1)
      })
      setTrend(Array.from({ length: 30 }, (_, i) => {
        const d = new Date()
        d.setDate(d.getDate() - (29 - i))
        return byDay.get(d.toISOString().slice(0, 10)) ?? 0
      }))
      setStats({
        workOrders: woCount.count ?? 0,
        materials: matCount.count ?? 0,
        movements: mvCount.count ?? 0,
        lowStock: (balances.data ?? []).filter((b: { current_balance: number }) => b.current_balance <= 0).length,
      })
      setLoading(false)
    }
    fetchData()
  }, [])

  if (loading) return <LoadingSpinner />

  const statCards = [
    { label: t('dashboard:stats.activeWorkOrders'), value: stats.workOrders, icon: ClipboardList, color: 'text-blue-600' },
    { label: t('dashboard:stats.activeMaterials'), value: stats.materials, icon: Package, color: 'text-green-600' },
    { label: t('dashboard:stats.totalMovements'), value: stats.movements, icon: ArrowLeftRight, color: 'text-purple-600' },
    { label: t('dashboard:stats.lowStock'), value: stats.lowStock, icon: AlertTriangle, color: 'text-red-600' },
  ]

  return (
    <div>
      <PageHeader title={t('dashboard:title')} subtitle={t('dashboard:welcome', { name: profile?.full_name })} />

      {/* Daily task action cards */}
      <div className="grid grid-cols-2 gap-4 mb-6 lg:grid-cols-4">
        {QUICK_TASKS.map((task) => (
          <Link key={task.to} to={task.to} className="card p-5 transition-colors hover:border-brand-300 hover:bg-brand-50/40">
            <task.icon className="h-8 w-8 text-brand-600" />
            <p className="mt-3 font-semibold text-gray-900">{t(task.labelKey)}</p>
            <p className="mt-0.5 text-xs text-gray-500">{t(task.descKey)}</p>
          </Link>
        ))}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4 mb-6 lg:grid-cols-4">
        {statCards.map((stat) => (
          <div key={stat.label} className="card p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-500">{stat.label}</p>
                <p className="text-2xl font-bold mt-1">{formatNumber(stat.value)}</p>
              </div>
              <stat.icon className={`h-8 w-8 ${stat.color}`} />
            </div>
          </div>
        ))}
      </div>

      {/* Needs attention strip */}
      <div className="card mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">{t('dashboard:needsAttention')}</span>
        <Link to="/permits" className="flex items-center gap-2 text-sm font-medium hover:underline">
          <FileBadge className={`h-4 w-4 ${expiringPermits.length > 0 ? 'text-amber-500' : 'text-gray-400'}`} />
          {t('dashboard:permitsExpiringCount', { count: expiringPermits.length })}
          <span className={`badge ${expiringPermits.length > 0 ? 'badge-yellow' : 'badge-gray'}`}>{formatNumber(expiringPermits.length)}</span>
        </Link>
        <Link to="/project-control" className="flex items-center gap-2 text-sm font-medium hover:underline">
          <Gauge className={`h-4 w-4 ${projectsBehind > 0 ? 'text-red-500' : 'text-green-600'}`} />
          {t('dashboard:projectsBehind', { count: projectsBehind })}
          <span className={`badge ${projectsBehind > 0 ? 'badge-red' : 'badge-green'}`}>{formatNumber(projectsBehind)}</span>
        </Link>
        <Link to="/materials" className="flex items-center gap-2 text-sm font-medium hover:underline">
          <AlertTriangle className={`h-4 w-4 ${stats.lowStock > 0 ? 'text-red-500' : 'text-gray-400'}`} />
          {t('dashboard:lowStockCount', { count: stats.lowStock })}
          <span className={`badge ${stats.lowStock > 0 ? 'badge-red' : 'badge-gray'}`}>{formatNumber(stats.lowStock)}</span>
        </Link>
      </div>

      {/* Permits Expiring (30 days) */}
      <div className="card p-5 mb-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <FileBadge className={`h-5 w-5 ${expiringPermits.length > 0 ? 'text-amber-500' : 'text-gray-400'}`} />
            <h2 className="font-semibold">{t('dashboard:sections.permitsExpiring')}</h2>
            <span className={`badge ${expiringPermits.length > 0 ? 'badge-yellow' : 'badge-gray'}`}>{formatNumber(expiringPermits.length)}</span>
          </div>
          <Link to="/permits" className="text-sm text-brand-600 hover:underline">{t('dashboard:sections.viewAll')}</Link>
        </div>
        {expiringPermits.length === 0 ? (
          <p className="text-sm text-gray-500">{t('dashboard:empty.noExpiringPermits')}</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {expiringPermits.slice(0, 5).map((p) => {
              const status = permitStatus(p.expiry_date)
              const days = p.expiry_date ? daysUntilExpiry(p.expiry_date) : null
              return (
                <li key={p.id} className="flex items-center justify-between py-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-medium text-sm">{p.permit_number}</span>
                    <span className="text-xs text-gray-500 truncate">{p.project_name}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs text-gray-500">
                      {p.expiry_date ? formatDate(p.expiry_date) : ''}
                      {days !== null && (days >= 0
                        ? ` · ${t('dashboard:permits.expiresIn', { days })}`
                        : ` · ${t('dashboard:permits.expiredDays', { days: -days })}`)}
                    </span>
                    <span className={`badge text-xs ${status === 'expired' ? 'badge-red' : 'badge-yellow'}`}>
                      {t(`dashboard:permits.status.${status}`)}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent Movements */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">{t('dashboard:sections.recentMovements')}</h2>
            <Link to="/movements" className="text-sm text-brand-600 hover:underline">{t('dashboard:sections.viewAll')}</Link>
          </div>
          {recentMovements.length === 0 ? (
            <p className="text-sm text-gray-500 py-8 text-center">{t('dashboard:empty.noMovements')}</p>
          ) : (
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('dashboard:columns.number')}</th>
                    <th>{t('dashboard:columns.date')}</th>
                    <th>{t('dashboard:columns.type')}</th>
                    <th>{t('dashboard:columns.item')}</th>
                    <th className="text-right">{t('dashboard:columns.qty')}</th>
                  </tr>
                </thead>
                <tbody>
                  {recentMovements.slice(0, 8).map((m) => (
                    <tr key={m.line_id}>
                      <td className="font-medium">{m.movement_number}</td>
                      <td>{formatDate(m.movement_date)}</td>
                      <td><span className="badge badge-blue">{m.movement_type}</span></td>
                      <td className="whitespace-nowrap">{m.item_number}</td>
                      <td className="text-right">{formatNumber(m.quantity)} {m.uom}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Low Stock */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">{t('dashboard:sections.warehouseStock')}</h2>
            <TrendingUp className="h-5 w-5 text-gray-400" />
          </div>
          {warehouseBalances.length === 0 ? (
            <p className="text-sm text-gray-500 py-8 text-center">{t('dashboard:empty.noStock')}</p>
          ) : (
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('dashboard:columns.item')}</th>
                    <th>{t('common:labels.warehouse')}</th>
                    <th className="text-right">{t('dashboard:columns.balance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {warehouseBalances.map((b) => (
                    <tr key={`${b.warehouse_id}-${b.material_id}`}>
                      <td className="whitespace-nowrap">{b.item_number}</td>
                      <td>{b.warehouse_code}</td>
                      <td className={`text-right font-medium ${b.current_balance <= 0 ? 'text-red-600' : ''}`}>
                        {formatNumber(b.current_balance)} {b.uom}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Advanced Dashboard (entitlement-gated) */}
      <div className="mt-6">
        <FeatureGate feature={FEATURES.ADVANCED_DASHBOARD} fallback={
          <LockedState feature="advanced_dashboard" message={t('dashboard:advanced.lockedMessage')} />
        }>
          <div className="card p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold">{t('dashboard:sections.advancedAnalytics')}</h2>
              <TrendingUp className="h-5 w-5 text-brand-600" />
            </div>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-lg border border-gray-100 p-4">
                <p className="text-xs text-gray-500">{t('dashboard:advanced.movementTrend')}</p>
                <p className="text-lg font-semibold mt-1">{formatNumber(stats.movements)} {t('dashboard:advanced.total')}</p>
                {stats.movements === 0 ? (
                  <p className="text-xs text-gray-400 mt-2 h-12">{t('dashboard:empty.noMovements')}</p>
                ) : (
                  <div className="mt-2 flex items-end gap-px h-12">
                    {trend.map((count, i) => (
                      <div
                        key={i}
                        className={`flex-1 rounded-t ${count > 0 ? 'bg-brand-500' : 'bg-gray-100'}`}
                        style={{ height: count > 0 ? `${Math.max(10, (count / Math.max(...trend, 1)) * 100)}%` : '4%' }}
                        title={`${count}`}
                      />
                    ))}
                  </div>
                )}
              </div>
              <div className="rounded-lg border border-gray-100 p-4">
                <p className="text-xs text-gray-500">{t('dashboard:advanced.stockValue')}</p>
                <p className="text-lg font-semibold mt-1">{formatNumber(stockValue.total)} {t('dashboard:advanced.sar')}</p>
                <p className="text-xs text-gray-400 mt-2">
                  {stockValue.noCostItems > 0
                    ? t('dashboard:advanced.noCostSet', { count: stockValue.noCostItems })
                    : t('dashboard:advanced.allPriced')}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 p-4">
                <p className="text-xs text-gray-500">{t('dashboard:advanced.woUtilization')}</p>
                <p className="text-lg font-semibold mt-1">{formatNumber(woUtilization.avg)}%</p>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100 overflow-hidden">
                  <div className="h-full rounded-full bg-brand-500" style={{ width: `${woUtilization.avg}%` }} />
                </div>
                <p className="text-xs text-gray-400 mt-2">
                  {woUtilization.count > 0
                    ? t('dashboard:advanced.acrossWos', { count: woUtilization.count })
                    : t('dashboard:advanced.noBoqYet')}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 p-4">
                <p className="text-xs text-gray-500">{t('dashboard:advanced.lowStockAlerts')}</p>
                <p className="text-lg font-semibold mt-1 text-red-600">{formatNumber(stats.lowStock)} {t('dashboard:advanced.items')}</p>
                <p className="text-xs text-gray-400 mt-2">{t('dashboard:advanced.enableReorder')}</p>
              </div>
            </div>
          </div>
        </FeatureGate>
      </div>
    </div>
  )
}
