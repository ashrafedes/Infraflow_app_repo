import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { SubscriptionProvider } from '@/contexts/SubscriptionContext'
import { Layout } from '@/components/Layout'
import { AuthPage } from '@/pages/AuthPage'
import { CompanySetup } from '@/pages/CompanySetup'

// Pages are lazy-loaded: the initial bundle only ships the shell + auth,
// and each page (with its deps like react-data-grid/qrcode) downloads on
// first visit then stays cached by the browser.
const Dashboard = lazy(() => import('@/pages/Dashboard').then(m => ({ default: m.Dashboard })))
const ProjectsPage = lazy(() => import('@/pages/ProjectsPage').then(m => ({ default: m.ProjectsPage })))
const ProjectDetailPage = lazy(() => import('@/pages/ProjectDetailPage').then(m => ({ default: m.ProjectDetailPage })))
const DailyProgressPage = lazy(() => import('@/pages/DailyProgressPage').then(m => ({ default: m.DailyProgressPage })))
const ProjectControlPage = lazy(() => import('@/pages/ProjectControlPage').then(m => ({ default: m.ProjectControlPage })))
const WorkLocationsPage = lazy(() => import('@/pages/WorkLocationsPage').then(m => ({ default: m.WorkLocationsPage })))
const WarehousesPage = lazy(() => import('@/pages/WarehousesPage').then(m => ({ default: m.WarehousesPage })))
const MaterialsPage = lazy(() => import('@/pages/MaterialsPage').then(m => ({ default: m.MaterialsPage })))
const SuppliersPage = lazy(() => import('@/pages/SuppliersPage').then(m => ({ default: m.SuppliersPage })))
const ContractorsPage = lazy(() => import('@/pages/ContractorsPage').then(m => ({ default: m.ContractorsPage })))
const WorkOrdersPage = lazy(() => import('@/pages/WorkOrdersPage').then(m => ({ default: m.WorkOrdersPage })))
const AssignmentLetterPage = lazy(() => import('@/pages/AssignmentLetterPage').then(m => ({ default: m.AssignmentLetterPage })))
const WarehouseLetterPage = lazy(() => import('@/pages/WarehouseLetterPage').then(m => ({ default: m.WarehouseLetterPage })))
const DisbursementVoucherPage = lazy(() => import('@/pages/DisbursementVoucherPage').then(m => ({ default: m.DisbursementVoucherPage })))
const ContractorMaterialStatementPage = lazy(() => import('@/pages/ContractorMaterialStatementPage').then(m => ({ default: m.ContractorMaterialStatementPage })))
const InvoicePage = lazy(() => import('@/pages/InvoicePage').then(m => ({ default: m.InvoicePage })))
const ContractorStatementPage = lazy(() => import('@/pages/ContractorStatementPage').then(m => ({ default: m.ContractorStatementPage })))
const ContractsPage = lazy(() => import('@/pages/ContractsPage').then(m => ({ default: m.ContractsPage })))
const ContractDetailPage = lazy(() => import('@/pages/ContractDetailPage').then(m => ({ default: m.ContractDetailPage })))
const MovementsPage = lazy(() => import('@/pages/MovementsPage').then(m => ({ default: m.MovementsPage })))
const StockPage = lazy(() => import('@/pages/StockPage').then(m => ({ default: m.StockPage })))
const NewMovementPage = lazy(() => import('@/pages/NewMovementPage').then(m => ({ default: m.NewMovementPage })))
const MovementDetailPage = lazy(() => import('@/pages/MovementDetailPage').then(m => ({ default: m.MovementDetailPage })))
const DraftsInboxPage = lazy(() => import('@/pages/DraftsInboxPage').then(m => ({ default: m.DraftsInboxPage })))
const ReportsPage = lazy(() => import('@/pages/ReportsPage').then(m => ({ default: m.ReportsPage })))
const PermitsPage = lazy(() => import('@/pages/PermitsPage').then(m => ({ default: m.PermitsPage })))
const UsersPage = lazy(() => import('@/pages/UsersPage').then(m => ({ default: m.UsersPage })))
const CompanyAdminPage = lazy(() => import('@/pages/CompanyAdminPage').then(m => ({ default: m.CompanyAdminPage })))
const SuperAdminDashboard = lazy(() => import('@/pages/SuperAdminDashboard').then(m => ({ default: m.SuperAdminDashboard })))
const SuperAdminCompanies = lazy(() => import('@/pages/SuperAdminCompanies').then(m => ({ default: m.SuperAdminCompanies })))
const SuperAdminCompanyDetail = lazy(() => import('@/pages/SuperAdminCompanyDetail').then(m => ({ default: m.SuperAdminCompanyDetail })))
const SuperAdminSubscriptions = lazy(() => import('@/pages/SuperAdminSubscriptions').then(m => ({ default: m.SuperAdminSubscriptions })))
const SuperAdminPlans = lazy(() => import('@/pages/SuperAdminPlans').then(m => ({ default: m.SuperAdminPlans })))
const SuperAdminAuditLog = lazy(() => import('@/pages/SuperAdminAuditLog').then(m => ({ default: m.SuperAdminAuditLog })))
const SuperAdminUpgradeRequests = lazy(() => import('@/pages/SuperAdminUpgradeRequests').then(m => ({ default: m.SuperAdminUpgradeRequests })))
const SubscriptionPage = lazy(() => import('@/pages/SubscriptionPage').then(m => ({ default: m.SubscriptionPage })))

function PageFallback() {
  return (
    <div className="flex h-64 items-center justify-center text-gray-400">Loading...</div>
  )
}

function ProtectedRoutes() {
  const { profile, loading, needsCompanySetup, isSuperAdmin } = useAuth()

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-gray-500">Loading...</div>
      </div>
    )
  }

  if (!profile && !isSuperAdmin) {
    return <AuthPage />
  }

  if (needsCompanySetup && !isSuperAdmin) {
    return <CompanySetup />
  }

  if (isSuperAdmin) {
    return (
      <Layout>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/admin" element={<SuperAdminDashboard />} />
            <Route path="/admin/companies" element={<SuperAdminCompanies />} />
            <Route path="/admin/companies/:id" element={<SuperAdminCompanyDetail />} />
            <Route path="/admin/subscriptions" element={<SuperAdminSubscriptions />} />
            <Route path="/admin/plans" element={<SuperAdminPlans />} />
            <Route path="/admin/audit-log" element={<SuperAdminAuditLog />} />
            <Route path="/admin/subscription-requests" element={<SuperAdminUpgradeRequests />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </Suspense>
      </Layout>
    )
  }

  return (
    <SubscriptionProvider>
      <Layout>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/daily-progress" element={<DailyProgressPage />} />
            <Route path="/project-control" element={<ProjectControlPage />} />
            <Route path="/work-locations" element={<WorkLocationsPage />} />
            <Route path="/permits" element={<PermitsPage />} />
            <Route path="/warehouses" element={<WarehousesPage />} />
            <Route path="/materials" element={<MaterialsPage />} />
            <Route path="/suppliers" element={<SuppliersPage />} />
            <Route path="/contractors" element={<ContractorsPage />} />
            <Route path="/contractors/:id/statement" element={<ContractorStatementPage />} />
            <Route path="/contractors/:id/material-statement" element={<ContractorMaterialStatementPage />} />
            <Route path="/work-orders" element={<WorkOrdersPage />} />
            <Route path="/work-orders/:id" element={<WoRedirect />} />
            <Route path="/work-orders/:id/assignment-letter" element={<AssignmentLetterPage />} />
            <Route path="/material-requests/:id/letter" element={<WarehouseLetterPage />} />
            <Route path="/disbursements/:id/voucher" element={<DisbursementVoucherPage />} />
            <Route path="/invoices/:id" element={<InvoicePage />} />
            <Route path="/contracts" element={<ContractsPage />} />
            <Route path="/contracts/:id" element={<ContractDetailPage />} />
            <Route path="/movements" element={<MovementsPage />} />
            <Route path="/stock" element={<StockPage />} />
            <Route path="/movements/new" element={<NewMovementPage />} />
            <Route path="/movements/:id" element={<MovementDetailPage />} />
            <Route path="/drafts" element={<DraftsInboxPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/company-admin" element={<CompanyAdminPage />} />
            <Route path="/users" element={<UsersPage />} />
            <Route path="/subscription" element={<SubscriptionPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Layout>
    </SubscriptionProvider>
  )
}

/** Legacy /work-orders/:id links land on the main page with the WO selected. */
function WoRedirect() {
  const { id } = useParams()
  return <Navigate to={`/work-orders?wo=${id}`} replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/*" element={<ProtectedRoutes />} />
    </Routes>
  )
}
