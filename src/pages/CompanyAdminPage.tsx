import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useSubscription } from '@/contexts/SubscriptionContext'
import { PageHeader, LoadingSpinner } from '@/components/ui'
import { formatNumber, formatDate, cn } from '@/lib/utils'
import {
  Users, FolderKanban, MapPin, Warehouse, Package, Truck, HardHat,
  ClipboardList, ArrowLeftRight, FileBadge, CalendarCheck, CreditCard,
  FileBarChart, ChevronRight, Building2, ShieldCheck, UserCog,
} from 'lucide-react'

interface Tile {
  to: string
  icon: typeof Users
  labelKey: string
  descKey: string
  count?: number | null
}

interface TileGroup {
  titleKey: string
  tiles: Tile[]
}

const COUNT_TABLES = {
  projects: 'projects',
  workLocations: 'work_locations',
  warehouses: 'warehouses',
  materials: 'materials',
  suppliers: 'suppliers',
  contractors: 'contractors',
  workOrders: 'work_orders',
  movements: 'material_movements',
  permits: 'permits',
  progressEntries: 'progress_entries',
} as const

export function CompanyAdminPage() {
  const { t } = useTranslation(['admin', 'common', 'contracts'])
  const { profile } = useAuth()
  const { info: sub } = useSubscription()
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [companyName, setCompanyName] = useState('')
  const [showValues, setShowValues] = useState(true)
  const [settingError, setSettingError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const isAdmin = profile?.role === 'company_admin'

  useEffect(() => {
    if (!isAdmin) { setLoading(false); return }
    async function fetchData() {
      const entries = Object.entries(COUNT_TABLES)
      const [companyRes, ...countRes] = await Promise.all([
        supabase.from('companies').select('name, assignment_show_values').eq('id', profile!.company_id).single(),
        ...entries.map(([, table]) =>
          supabase.from(table).select('id', { count: 'exact', head: true }))
      ])
      if (companyRes.data) { setCompanyName(companyRes.data.name); setShowValues(companyRes.data.assignment_show_values) }
      const next: Record<string, number> = {}
      entries.forEach(([key], i) => { next[key] = countRes[i].count ?? 0 })
      setCounts(next)
      setLoading(false)
    }
    fetchData()
  }, [isAdmin, profile?.company_id])

  const toggleShowValues = async (value: boolean) => {
    setShowValues(value); setSettingError(null)
    const { error } = await supabase.from('companies').update({ assignment_show_values: value }).eq('id', profile!.company_id)
    if (error) { setShowValues(!value); setSettingError(error.message) }
  }

  if (!isAdmin) return <Navigate to="/" replace />
  if (loading) return <LoadingSpinner />

  const groups: TileGroup[] = [
    {
      titleKey: 'admin:groups.team',
      tiles: [
        { to: '/users', icon: Users, labelKey: 'admin:tiles.users', descKey: 'admin:tiles.usersDesc', count: sub?.active_users },
        { to: '/users', icon: UserCog, labelKey: 'admin:tiles.scopes', descKey: 'admin:tiles.scopesDesc' },
      ],
    },
    {
      titleKey: 'admin:groups.masterData',
      tiles: [
        { to: '/projects', icon: FolderKanban, labelKey: 'admin:tiles.projects', descKey: 'admin:tiles.projectsDesc', count: counts.projects },
        { to: '/work-locations', icon: MapPin, labelKey: 'admin:tiles.workLocations', descKey: 'admin:tiles.workLocationsDesc', count: counts.workLocations },
        { to: '/warehouses', icon: Warehouse, labelKey: 'admin:tiles.warehouses', descKey: 'admin:tiles.warehousesDesc', count: counts.warehouses },
        { to: '/materials', icon: Package, labelKey: 'admin:tiles.materials', descKey: 'admin:tiles.materialsDesc', count: counts.materials },
        { to: '/suppliers', icon: Truck, labelKey: 'admin:tiles.suppliers', descKey: 'admin:tiles.suppliersDesc', count: counts.suppliers },
        { to: '/contractors', icon: HardHat, labelKey: 'admin:tiles.contractors', descKey: 'admin:tiles.contractorsDesc', count: counts.contractors },
      ],
    },
    {
      titleKey: 'admin:groups.operations',
      tiles: [
        { to: '/work-orders', icon: ClipboardList, labelKey: 'admin:tiles.workOrders', descKey: 'admin:tiles.workOrdersDesc', count: counts.workOrders },
        { to: '/movements', icon: ArrowLeftRight, labelKey: 'admin:tiles.movements', descKey: 'admin:tiles.movementsDesc', count: counts.movements },
        { to: '/permits', icon: FileBadge, labelKey: 'admin:tiles.permits', descKey: 'admin:tiles.permitsDesc', count: counts.permits },
        { to: '/daily-progress', icon: CalendarCheck, labelKey: 'admin:tiles.dailyProgress', descKey: 'admin:tiles.dailyProgressDesc', count: counts.progressEntries },
        { to: '/reports', icon: FileBarChart, labelKey: 'admin:tiles.reports', descKey: 'admin:tiles.reportsDesc' },
      ],
    },
    {
      titleKey: 'admin:groups.billing',
      tiles: [
        { to: '/subscription', icon: CreditCard, labelKey: 'admin:tiles.subscription', descKey: 'admin:tiles.subscriptionDesc' },
      ],
    },
  ]

  const statusBadge = sub
    ? cn('badge',
        sub.status === 'active' ? 'badge-green' :
        sub.status === 'trial' ? 'badge-blue' :
        sub.status === 'suspended' ? 'badge-gray' : 'badge-red')
    : 'badge badge-gray'

  return (
    <div>
      <PageHeader
        title={t('admin:title')}
        subtitle={companyName ? `${companyName} · ${t('admin:subtitle')}` : t('admin:subtitle')}
      />

      {/* Company summary strip */}
      <div className="card p-5 mb-6">
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <Building2 className="h-6 w-6" />
            </div>
            <div>
              <p className="font-semibold text-lg leading-tight">{companyName || '—'}</p>
              <p className="text-sm text-gray-500">{t('admin:summary.adminAs', { name: profile?.full_name })}</p>
            </div>
          </div>
          <div className="flex items-center gap-6 flex-wrap">
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide">{t('admin:summary.plan')}</p>
              <div className="flex items-center gap-2 mt-1">
                <span className="font-medium">{sub?.plan_name ?? '—'}</span>
                {sub && <span className={statusBadge}>{t(`common:status.${sub.status}`)}</span>}
              </div>
            </div>
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide">{t('admin:summary.users')}</p>
              <p className="mt-1 font-medium">
                {sub ? `${formatNumber(sub.active_users)} / ${formatNumber(sub.max_users)}` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide">
                {sub?.status === 'trial' ? t('admin:summary.trialEnds') : t('admin:summary.periodEnd')}
              </p>
              <p className="mt-1 font-medium">
                {sub?.status === 'trial'
                  ? (sub.trial_ends_at ? formatDate(sub.trial_ends_at) : '—')
                  : (sub?.current_period_end ? formatDate(sub.current_period_end) : '—')}
              </p>
            </div>
            <div className="flex items-center gap-2 text-brand-600">
              <ShieldCheck className="h-5 w-5" />
              <span className="text-sm font-medium">{t('admin:summary.fullAccess')}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card mb-6 p-4">
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={showValues} onChange={(e) => toggleShowValues(e.target.checked)} />
          {t('contracts:showValues')}
        </label>
        {settingError && <p className="mt-2 text-sm text-red-600">{settingError}</p>}
      </div>

      {/* Module groups */}
      <div className="grid gap-6 lg:grid-cols-2">
        {groups.map((group) => (
          <div key={group.titleKey}>
            <h2 className="mb-3 text-sm font-semibold text-gray-500 uppercase tracking-wide">
              {t(group.titleKey)}
            </h2>
            <div className="space-y-2">
              {group.tiles.map((tile) => (
                <Link
                  key={tile.labelKey}
                  to={tile.to}
                  className="card flex items-center gap-4 p-4 transition-all hover:ring-2 hover:ring-brand-300"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-100 text-gray-600">
                    <tile.icon className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{t(tile.labelKey)}</span>
                      {tile.count != null && (
                        <span className="badge badge-blue">{formatNumber(tile.count)}</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 truncate">{t(tile.descKey)}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-gray-400 rtl:rotate-180" />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
