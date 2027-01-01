import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { NavLink, Link, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/contexts/AuthContext'
import { useLanguage } from '@/contexts/LanguageContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type { UserRole } from '@/types'
import logoUrl from '@/assets/logo.png'
import {
  LayoutDashboard, FolderKanban, MapPin, Warehouse, Package,
  Truck, HardHat, ClipboardList, ArrowLeftRight, FileBarChart,
  Users, LogOut, Building2, CreditCard, Settings,
  ScrollText, FileUp, Languages, FileBadge, Gauge, CalendarCheck, ShieldCheck,
  PlusCircle, PackagePlus, PackageMinus, Search, Menu, X, Inbox, FileSignature,
} from 'lucide-react'

interface NavItem {
  to: string
  labelKey: string
  icon: typeof LayoutDashboard
  adminOnly?: boolean
  roles?: UserRole[]
  badgeCount?: number
}

interface NavGroup {
  labelKey?: string
  items: NavItem[]
}

// ============================================================================
// Workflow-ordered nav (order = the working day, not the data model)
// ============================================================================
function buildCompanyNav(permitsBadge: number, draftsBadge: number): NavGroup[] {
  return [
    {
      items: [
        { to: '/', labelKey: 'layout:nav.dashboard', icon: LayoutDashboard },
      ],
    },
    {
      labelKey: 'layout:sections.operations',
      items: [
        { to: '/daily-progress', labelKey: 'layout:nav.dailyProgress', icon: CalendarCheck },
        { to: '/movements', labelKey: 'layout:nav.movements', icon: ArrowLeftRight },
        { to: '/stock', labelKey: 'layout:nav.stock', icon: Package },
        { to: '/work-orders', labelKey: 'layout:nav.workOrders', icon: ClipboardList },
        { to: '/drafts', labelKey: 'layout:nav.aiDrafts', icon: Inbox, badgeCount: draftsBadge },
      ],
    },
    {
      labelKey: 'layout:sections.projects',
      items: [
        { to: '/projects', labelKey: 'layout:nav.projects', icon: FolderKanban, adminOnly: true },
        { to: '/contracts', labelKey: 'layout:nav.contracts', icon: FileSignature, roles: ['company_admin', 'project_control', 'project_manager'] },
        { to: '/project-control', labelKey: 'layout:nav.projectControl', icon: Gauge },
        { to: '/permits', labelKey: 'layout:nav.permits', icon: FileBadge, badgeCount: permitsBadge },
        { to: '/work-locations', labelKey: 'layout:nav.workLocations', icon: MapPin, adminOnly: true },
      ],
    },
    {
      labelKey: 'layout:sections.inventory',
      items: [
        { to: '/materials', labelKey: 'layout:nav.materials', icon: Package, adminOnly: true },
        { to: '/warehouses', labelKey: 'layout:nav.warehouses', icon: Warehouse, adminOnly: true },
        { to: '/suppliers', labelKey: 'layout:nav.suppliers', icon: Truck, adminOnly: true },
        { to: '/contractors', labelKey: 'layout:nav.contractors', icon: HardHat, adminOnly: true },
      ],
    },
    {
      items: [
        { to: '/reports', labelKey: 'layout:nav.reports', icon: FileBarChart },
      ],
    },
    {
      labelKey: 'layout:sections.administration',
      items: [
        { to: '/users', labelKey: 'layout:nav.users', icon: Users, adminOnly: true },
        { to: '/subscription', labelKey: 'layout:nav.subscription', icon: CreditCard },
        { to: '/company-admin', labelKey: 'layout:nav.adminConsole', icon: ShieldCheck, adminOnly: true },
      ],
    },
  ]
}

const superAdminNavGroups: NavGroup[] = [
  {
    labelKey: 'layout:sections.platform',
    items: [
      { to: '/admin', labelKey: 'layout:nav.dashboard', icon: LayoutDashboard },
      { to: '/admin/companies', labelKey: 'layout:nav.companies', icon: Building2 },
      { to: '/admin/subscriptions', labelKey: 'layout:nav.subscriptions', icon: CreditCard },
      { to: '/admin/plans', labelKey: 'layout:nav.plansFeatures', icon: Settings },
      { to: '/admin/audit-log', labelKey: 'layout:nav.auditLog', icon: ScrollText },
      { to: '/admin/subscription-requests', labelKey: 'layout:nav.upgradeRequests', icon: FileUp },
    ],
  },
]

// ============================================================================
// Quick Entry tasks — the four daily actions
// ============================================================================
const QUICK_TASKS = [
  { to: '/movements/new?type=receipt', labelKey: 'layout:quick.newReceipt', icon: PackagePlus, descKey: 'layout:quick.newReceiptDesc' },
  { to: '/movements/new?type=issue', labelKey: 'layout:quick.newIssue', icon: PackageMinus, descKey: 'layout:quick.newIssueDesc' },
  { to: '/daily-progress', labelKey: 'layout:quick.recordProgress', icon: CalendarCheck, descKey: 'layout:quick.recordProgressDesc' },
  { to: '/work-orders?create=1', labelKey: 'layout:quick.newWorkOrder', icon: ClipboardList, descKey: 'layout:quick.newWorkOrderDesc' },
]
export { QUICK_TASKS }

// ============================================================================
// Global search — matches WOs, projects, materials, permits
// ============================================================================
interface SearchHit { kind: string; id: string; label: string; sub: string; to: string }

function GlobalSearch() {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => { setQ(''); setHits([]); setOpen(false) }, [location.pathname])

  useEffect(() => {
    const query = q.trim()
    if (query.length < 2) { setHits([]); return }
    const like = `%${query}%`
    let cancelled = false
    Promise.all([
      supabase.from('work_orders').select('id, work_order_number, site_code').or(`work_order_number.ilike.${like},site_code.ilike.${like}`).limit(4),
      supabase.from('projects').select('id, code, name').or(`code.ilike.${like},name.ilike.${like}`).limit(4),
      supabase.from('materials').select('id, item_number, short_description').or(`item_number.ilike.${like},short_description.ilike.${like}`).limit(4),
      supabase.from('permits').select('id, permit_number, authority').or(`permit_number.ilike.${like},authority.ilike.${like}`).limit(4),
    ]).then(([wo, pr, ma, pe]) => {
      if (cancelled) return
      const results: SearchHit[] = [
        ...((wo.data ?? []) as { id: string; work_order_number: string; site_code: string | null }[]).map((r) => ({
          kind: 'wo', id: r.id, label: r.work_order_number, sub: r.site_code ?? '', to: `/work-orders`,
        })),
        ...((pr.data ?? []) as { id: string; code: string; name: string }[]).map((r) => ({
          kind: 'project', id: r.id, label: r.name, sub: r.code, to: `/projects/${r.id}`,
        })),
        ...((ma.data ?? []) as { id: string; item_number: string; short_description: string }[]).map((r) => ({
          kind: 'material', id: r.id, label: r.item_number, sub: r.short_description, to: `/materials`,
        })),
        ...((pe.data ?? []) as { id: string; permit_number: string | null; authority: string | null }[]).map((r) => ({
          kind: 'permit', id: r.id, label: r.permit_number ?? '', sub: r.authority ?? '', to: `/permits`,
        })),
      ]
      setHits(results)
    })
    return () => { cancelled = true }
  }, [q])

  return (
    <div className="relative hidden md:block">
      <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={t('layout:search.placeholder')}
        className="input w-56 ps-9 lg:w-72"
      />
      {open && hits.length > 0 && (
        <div className="absolute start-0 top-full z-50 mt-1 w-80 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          {hits.map((h) => (
            <button
              key={`${h.kind}-${h.id}`}
              onMouseDown={(e) => { e.preventDefault(); navigate(h.to) }}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-gray-50"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-gray-900">{h.label || '—'}</span>
                <span className="block truncate text-xs text-gray-400">{h.sub}</span>
              </span>
              <span className="badge badge-gray shrink-0">{t(`layout:search.kinds.${h.kind}`)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ============================================================================
// Nav rendering
// ============================================================================
function NavGroups({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4 p-3">
      {groups.map((group, gi) => (
        <div key={group.labelKey ?? `g${gi}`}>
          {group.labelKey && (
            <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              {t(group.labelKey)}
            </p>
          )}
          <div className="space-y-0.5">
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/' || item.to === '/admin'}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                    isActive ? 'bg-brand-50 text-brand-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  )
                }
              >
                <item.icon className="h-5 w-5 shrink-0" />
                <span className="flex-1 truncate">{t(item.labelKey)}</span>
                {item.badgeCount != null && item.badgeCount > 0 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                    {item.badgeCount}
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

// ============================================================================
// Layout
// ============================================================================
export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { profile, signOut, isSuperAdmin } = useAuth()
  const { lang, dir, toggleLang } = useLanguage()
  const navigate = useNavigate()
  const location = useLocation()
  const [quickOpen, setQuickOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [permitsBadge, setPermitsBadge] = useState(0)
  const [draftsBadge, setDraftsBadge] = useState(0)

  useEffect(() => { setQuickOpen(false); setMobileNavOpen(false) }, [location.pathname])

  // Permits expiring within 30 days + pending AI drafts — nav badges
  useEffect(() => {
    if (isSuperAdmin) return
    const today = new Date().toISOString().slice(0, 10)
    const horizon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    supabase
      .from('permits')
      .select('id', { count: 'exact', head: true })
      .gte('expiry_date', today)
      .lte('expiry_date', horizon)
      .then(({ count }) => setPermitsBadge(count ?? 0))
    supabase
      .from('ai_drafts')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending', 'attachment_only'])
      .then(({ count }) => setDraftsBadge(count ?? 0))
  }, [isSuperAdmin, location.pathname])

  const handleSignOut = async () => {
    await signOut()
    navigate('/')
  }

  const groups = useMemo(
    () => (isSuperAdmin ? superAdminNavGroups : buildCompanyNav(permitsBadge, draftsBadge)),
    [isSuperAdmin, permitsBadge, draftsBadge]
  )

  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => (!item.adminOnly || profile?.role === 'company_admin')
          && (!item.roles || (!!profile && item.roles.includes(profile.role)))
      ),
    }))
    .filter((group) => group.items.length > 0)

  return (
    <div className="min-h-screen bg-gray-50" dir={dir}>
      {/* ============ Top bar ============ */}
      <header className="fixed top-0 inset-x-0 z-50 h-14 border-b border-gray-200 bg-white px-4 shadow-sm">
        <div className="flex h-full items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button className="rounded-lg p-2 hover:bg-gray-50 lg:hidden" onClick={() => setMobileNavOpen(true)} title={t('layout:sidebar.expand')}>
              <Menu className="h-5 w-5" />
            </button>
            <Link to="/" className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg bg-white">
                <img src={logoUrl} alt="InfraFlow" className="h-full w-full object-contain" />
              </div>
              <span className="hidden text-lg font-bold text-gray-900 sm:block">InfraFlow</span>
            </Link>
          </div>

          <div className="flex flex-1 items-center justify-end gap-2">
            {!isSuperAdmin && <GlobalSearch />}

            {/* Quick Entry */}
            {!isSuperAdmin && (
              <div className="relative">
                <button
                  onClick={() => setQuickOpen((v) => !v)}
                  className="btn btn-primary"
                  title={t('layout:quick.title')}
                >
                  <PlusCircle className="h-4 w-4" />
                  <span className="hidden sm:inline">{t('layout:quick.title')}</span>
                </button>
                {quickOpen && (
                  <div className="absolute end-0 top-full z-50 mt-1 w-64 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
                    {QUICK_TASKS.map((task) => (
                      <button
                        key={task.to}
                        onClick={() => { setQuickOpen(false); navigate(task.to) }}
                        className="flex w-full items-start gap-3 px-3 py-2.5 text-start hover:bg-gray-50"
                      >
                        <task.icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                        <span>
                          <span className="block text-sm font-medium text-gray-900">{t(task.labelKey)}</span>
                          <span className="block text-xs text-gray-400">{t(task.descKey)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="hidden text-start md:block">
              <p className="text-sm font-medium text-gray-900">
                {isSuperAdmin ? t('layout:user.superAdmin') : profile?.full_name}
              </p>
              <p className="text-xs text-gray-500">
                {isSuperAdmin ? t('layout:user.platformAdmin') : profile?.email}
              </p>
            </div>

            <button onClick={toggleLang} className="flex items-center gap-2 rounded-lg p-2 text-sm font-medium text-gray-600 hover:bg-gray-50" title={lang === 'en' ? 'Switch to Arabic' : 'Switch to English'}>
              <Languages className="h-5 w-5" />
              <span className="hidden md:inline">{lang === 'en' ? 'العربية' : 'English'}</span>
            </button>

            <button onClick={handleSignOut} className="flex items-center gap-2 rounded-lg p-2 text-sm font-medium text-gray-600 hover:bg-gray-50" title={t('layout:user.signOut')}>
              <LogOut className="h-5 w-5" />
              <span className="hidden md:inline">{t('layout:user.signOut')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* ============ Sidebar (desktop, fixed — same on every page/session) ============ */}
      <aside className="fixed bottom-0 start-0 top-14 z-40 hidden w-56 overflow-y-auto border-e border-gray-200 bg-white lg:block">
        <NavGroups groups={visibleGroups} />
      </aside>

      {/* ============ Mobile nav drawer ============ */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => setMobileNavOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div
            className="absolute inset-y-0 start-0 w-72 overflow-y-auto bg-white pt-14 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button onClick={() => setMobileNavOpen(false)} className="absolute end-3 top-3 rounded-lg p-1 hover:bg-gray-100">
              <X className="h-5 w-5" />
            </button>
            <NavGroups groups={visibleGroups} onNavigate={() => setMobileNavOpen(false)} />
          </div>
        </div>
      )}

      {/* ============ Mobile bottom bar — the 4 daily tasks + More ============ */}
      {!isSuperAdmin && (
        <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-200 bg-white lg:hidden">
          {QUICK_TASKS.map((task) => {
            const active = location.pathname === task.to.split('?')[0]
            return (
              <Link
                key={task.to}
                to={task.to}
                className={cn('flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium', active ? 'text-brand-600' : 'text-gray-500')}
              >
                <task.icon className="h-5 w-5" />
                <span className="max-w-full truncate px-0.5">{t(task.labelKey)}</span>
              </Link>
            )
          })}
          <button
            onClick={() => setMobileNavOpen(true)}
            className={cn('flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium', mobileNavOpen ? 'text-brand-600' : 'text-gray-500')}
          >
            <Menu className="h-5 w-5" />
            <span>{t('layout:nav.more')}</span>
          </button>
        </nav>
      )}

      {/* ============ Main content ============ */}
      <main className="min-h-screen px-4 pb-24 pt-[4.5rem] md:px-6 lg:ms-56 lg:pb-6">
        {children}
      </main>
    </div>
  )
}
