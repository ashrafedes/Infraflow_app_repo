import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { SubscriptionProvider } from '@/contexts/SubscriptionContext'
import { Layout } from '@/components/Layout'
import { AuthPage } from '@/pages/AuthPage'
import { CompanySetup } from '@/pages/CompanySetup'
import { Dashboard } from '@/pages/Dashboard'
import { ProjectsPage } from '@/pages/ProjectsPage'
import { ProjectDetailPage } from '@/pages/ProjectDetailPage'
import { DailyProgressPage } from '@/pages/DailyProgressPage'
import { ProjectControlPage } from '@/pages/ProjectControlPage'
import { WorkLocationsPage } from '@/pages/WorkLocationsPage'
import { WarehousesPage } from '@/pages/WarehousesPage'
import { MaterialsPage } from '@/pages/MaterialsPage'
import { SuppliersPage } from '@/pages/SuppliersPage'
import { ContractorsPage } from '@/pages/ContractorsPage'
import { WorkOrdersPage } from '@/pages/WorkOrdersPage'
import { AssignmentLetterPage } from '@/pages/AssignmentLetterPage'
import { WarehouseLetterPage } from '@/pages/WarehouseLetterPage'
import { DisbursementVoucherPage } from '@/pages/DisbursementVoucherPage'
import { ContractorMaterialStatementPage } from '@/pages/ContractorMaterialStatementPage'
import { InvoicePage } from '@/pages/InvoicePage'
import { ContractorStatementPage } from '@/pages/ContractorStatementPage'
import { ContractsPage } from '@/pages/ContractsPage'
import { ContractDetailPage } from '@/pages/ContractDetailPage'
import { MovementsPage } from '@/pages/MovementsPage'
import { StockPage } from '@/pages/StockPage'
import { NewMovementPage } from '@/pages/NewMovementPage'
import { MovementDetailPage } from '@/pages/MovementDetailPage'
import { DraftsInboxPage } from '@/pages/DraftsInboxPage'
import { ReportsPage } from '@/pages/ReportsPage'
import { PermitsPage } from '@/pages/PermitsPage'
import { UsersPage } from '@/pages/UsersPage'
import { CompanyAdminPage } from '@/pages/CompanyAdminPage'
import { SuperAdminDashboard } from '@/pages/SuperAdminDashboard'
import { SuperAdminCompanies } from '@/pages/SuperAdminCompanies'
import { SuperAdminCompanyDetail } from '@/pages/SuperAdminCompanyDetail'
import { SuperAdminSubscriptions } from '@/pages/SuperAdminSubscriptions'
import { SuperAdminPlans } from '@/pages/SuperAdminPlans'
import { SuperAdminAuditLog } from '@/pages/SuperAdminAuditLog'
import { SuperAdminUpgradeRequests } from '@/pages/SuperAdminUpgradeRequests'
import { SubscriptionPage } from '@/pages/SubscriptionPage'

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
      </Layout>
    )
  }

  return (
    <SubscriptionProvider>
      <Layout>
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
