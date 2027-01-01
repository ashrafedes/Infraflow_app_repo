// ============================================================================
// Database Types — matches the approved schema exactly
// ============================================================================

export type UserRole = 'company_admin' | 'warehouse_man' | 'inspector' | 'project_control' | 'project_manager'

export type MovementType = 'RECEIPT' | 'ISSUE' | 'USAGE' | 'TRANSFER' | 'RETURN' | 'ADJUSTMENT'

export type AdjustmentType = 'increase' | 'decrease'

export type WarehouseType = 'main' | 'sub'

export type WorkOrderStatus =
  | 'active' // legacy value, same as in_progress
  | 'unassigned' // stored when not_started without a contract (غير معمد)
  | 'not_started' | 'in_progress' | 'completed' | 'pat' | 'handover' | 'under_billing' | 'billed'
  | 'on_hold' | 'cancelled'

export type ScopeType = 'project' | 'work_location' | 'warehouse' | 'work_order'

// ============================================================================
// Table Row Types
// ============================================================================

export interface Company {
  id: string
  name: string
  created_at: string
}

export interface UserProfile {
  id: string
  company_id: string
  full_name: string
  email: string
  role: UserRole
  is_active: boolean
  created_at: string
  preferred_language?: 'en' | 'ar'
}

export interface UserScopeAssignment {
  id: string
  user_id: string
  company_id: string
  project_id: string | null
  work_location_id: string | null
  warehouse_id: string | null
  work_order_id: string | null
  created_at: string
}

export type ProjectStatus = 'planned' | 'active' | 'on_hold' | 'completed'

export interface Project {
  id: string
  company_id: string
  code: string
  name: string
  client: string | null
  start_date: string | null
  end_date: string | null
  status: ProjectStatus
  description: string | null
  is_active: boolean
  created_at: string
}

export interface WorkLocation {
  id: string
  company_id: string
  code: string
  name: string
  is_active: boolean
  created_at: string
}

export interface Warehouse {
  id: string
  company_id: string
  code: string
  name: string
  warehouse_type: WarehouseType
  work_location_id: string | null
  is_active: boolean
  created_at: string
  // Joined fields
  work_location_name?: string
  work_location_code?: string
}

export interface MaterialCategory {
  id: string
  company_id: string
  name: string
  created_at: string
}

export interface Material {
  id: string
  company_id: string
  item_number: string
  short_description: string
  long_description: string | null
  category_id: string | null
  uom: string
  unit_cost: number | null
  is_active: boolean
  project_id: string | null
  created_at: string
  // Joined fields
  category_name?: string
  project_name?: string
}

export interface Supplier {
  id: string
  company_id: string
  code: string
  name: string
  contact_info: string | null
  is_active: boolean
  created_at: string
}

export interface Contractor {
  id: string
  company_id: string
  name: string
  contact_info: string | null
  is_active: boolean
  created_at: string
}

export interface WorkOrder {
  id: string
  company_id: string
  work_order_number: string
  site_code: string | null
  project_id: string
  work_location_id: string
  supervisor: string
  contractor_id: string | null
  status: WorkOrderStatus
  start_date: string | null
  end_date: string | null
  created_at: string
  class: string | null
  subclass: string | null
  operation_number: string | null
  link_code: string | null
  contract_id: string | null
  assignment_number: string | null
  assigned_at: string | null
  assigned_by: string | null
  po_percentage: number | null
  forecast_start_date: string | null
  forecast_end_date: string | null
  // Joined fields
  project_name?: string
  project_code?: string
  work_location_name?: string
  work_location_code?: string
  contractor_name?: string
}

export type ContractStatus = 'draft' | 'active' | 'completed' | 'terminated'
export type PaymentModel = 'unit_price' | 'percentage'

export interface Contract {
  id: string
  company_id: string
  contractor_id: string
  name: string
  contract_number: string
  start_date: string | null
  end_date: string | null
  status: ContractStatus
  payment_model: PaymentModel
  percentage: number | null
  notes: string | null
  created_at: string
  contractor_name?: string
}

export type AsBuiltStatus = 'draft' | 'submitted' | 'approved'

/** Per-WO As-Built record — one per work order; billed quantities need client approval. */
export interface AsBuilt {
  work_order_id: string
  company_id: string
  status: AsBuiltStatus
  submitted_at: string | null
  submitted_by: string | null
  client_approver: string | null
  client_approval_date: string | null
  recorded_by: string | null
  rejection_reason: string | null
  created_at: string
}

export interface AsBuiltItem {
  id: string
  company_id: string
  work_order_id: string
  activity_id: string
  qty: number
}

/** WO work item — references a project BOQ item (activity); priced via activities.unit_price. */
export interface WorkOrderItem {
  id: string
  company_id: string
  project_id: string
  work_order_id: string
  activity_id: string
  qty: number
  created_at: string
}

export interface WorkOrderBOQ {
  id: string
  company_id: string
  work_order_id: string
  material_id: string
  planned_quantity: number
  created_at: string
  // Joined fields
  item_number?: string
  short_description?: string
  uom?: string
}

export interface MaterialMovement {
  id: string
  company_id: string
  movement_number: string
  movement_date: string
  movement_type: MovementType
  supplier_id: string | null
  source_warehouse_id: string | null
  source_work_order_id: string | null
  destination_warehouse_id: string | null
  destination_work_order_id: string | null
  contractor_id: string | null
  responsible_user_id: string
  adjustment_type: AdjustmentType | null
  adjustment_reason: string | null
  notes: string | null
  project_id: string | null
  created_at: string
  // Joined fields
  responsible_user_name?: string
  supplier_name?: string
  source_warehouse_name?: string
  source_warehouse_code?: string
  source_work_order_number?: string
  destination_warehouse_name?: string
  destination_warehouse_code?: string
  destination_work_order_number?: string
  contractor_name?: string
}

export interface MaterialMovementLine {
  id: string
  movement_id: string
  company_id: string
  material_id: string
  quantity: number
  notes: string | null
  // Joined fields
  item_number?: string
  short_description?: string
  uom?: string
}

// ============================================================================
// View Types
// ============================================================================

export interface WarehouseBalance {
  company_id: string
  warehouse_id: string
  material_id: string
  received: number
  transfer_in: number
  returned_in: number
  adjustment_positive: number
  issued: number
  transfer_out: number
  adjustment_negative: number
  current_balance: number
  // Joined fields
  warehouse_name?: string
  warehouse_code?: string
  item_number?: string
  short_description?: string
  category_name?: string
  uom?: string
}

export interface WorkOrderBalance {
  company_id: string
  work_order_id: string
  material_id: string
  issued: number
  transfer_in: number
  used: number
  transfer_out: number
  returned_out: number
  on_hand: number
  consumed: number
  // Joined fields
  item_number?: string
  short_description?: string
  uom?: string
}

export interface ContractorBalance {
  company_id: string
  contractor_id: string
  material_id: string
  transferred_in: number
  returned_out: number
  current_balance: number
  // WO-scoped postings (post-050)
  work_order_id?: string
  work_order_number?: string
  issued?: number
  consumed?: number
  // Joined fields
  contractor_name?: string
  item_number?: string
  short_description?: string
  uom?: string
}

export interface MovementDetail {
  company_id: string
  movement_id: string
  movement_number: string
  movement_date: string
  movement_type: MovementType
  adjustment_type: AdjustmentType | null
  adjustment_reason: string | null
  notes: string | null
  created_at: string
  source_warehouse_code: string | null
  source_warehouse_name: string | null
  source_work_order_number: string | null
  source_site_code: string | null
  supplier_code: string | null
  supplier_name: string | null
  destination_warehouse_code: string | null
  destination_warehouse_name: string | null
  destination_work_order_number: string | null
  destination_site_code: string | null
  contractor_name: string | null
  responsible_user_name: string
  line_id: string
  material_id: string
  item_number: string
  short_description: string
  uom: string
  quantity: number
  line_notes: string | null
  is_reversal: boolean
  reversed_movement_id: string | null
  reversed_movement_number: string | null
  project_id: string | null
  project_code: string | null
  project_name: string | null
}

export interface WOMaterialSummary {
  company_id: string
  work_order_id: string
  work_order_number: string
  site_code: string | null
  work_location_id: string
  work_location_name: string
  project_id: string
  project_name: string
  material_id: string
  item_number: string
  short_description: string
  uom: string
  boq_quantity: number
  issued_quantity: number
  used_quantity: number
  transferred_quantity: number
  returned_quantity: number
  remaining_quantity: number
  consumed_quantity: number
}

// ============================================================================
// SaaS Subscription Types
// ============================================================================

export type SubscriptionStatus = 'trial' | 'active' | 'suspended' | 'expired' | 'cancelled'

export interface Feature {
  feature_key: string
  feature_name: string
  description: string | null
  category: 'core' | 'advanced' | 'addon'
}

export interface SubscriptionPlan {
  id: string
  plan_code: string
  plan_name: string
  description: string | null
  trial_duration_days: number | null
  default_max_users: number
  is_system_plan: boolean
  sort_order: number
  is_active: boolean
  price_amount: number | null
  price_currency: string | null
  billing_period: 'monthly' | 'yearly' | null
  created_at: string
  updated_at: string
}

export interface PlanFeature {
  id: string
  plan_id: string
  feature_key: string
  is_enabled: boolean
}

export interface Subscription {
  id: string
  company_id: string
  plan_id: string
  status: SubscriptionStatus
  trial_started_at: string | null
  trial_ends_at: string | null
  current_period_start: string | null
  current_period_end: string | null
  max_users_override: boolean
  max_users: number | null
  suspended_at: string | null
  suspended_reason: string | null
  created_at: string
  updated_at: string
}

export interface SubscriptionFeatureOverride {
  id: string
  subscription_id: string
  feature_key: string
  is_enabled: boolean
}

export interface SubscriptionInfo {
  plan_code: string
  plan_name: string
  status: SubscriptionStatus
  max_users: number
  active_users: number
  trial_ends_at: string | null
  current_period_start: string | null
  current_period_end: string | null
  suspended_reason: string | null
}

export interface SubscriptionAuditLog {
  id: string
  company_id: string
  action: string
  old_value: Record<string, unknown> | null
  new_value: Record<string, unknown> | null
  performed_by: string | null
  performed_at: string
}

// ============================================================================
// Upgrade Request Types
// ============================================================================

export type UpgradeRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface SubscriptionUpgradeRequest {
  id: string
  company_id: string
  requested_by: string
  current_plan_id: string
  requested_plan_id: string
  status: UpgradeRequestStatus
  requested_at: string
  reviewed_by: string | null
  reviewed_at: string | null
  admin_notes: string | null
  rejection_reason: string | null
  created_at: string
  updated_at: string
  // Joined fields
  company_name?: string
  current_plan_name?: string
  current_plan_code?: string
  requested_plan_name?: string
  requested_plan_code?: string
  requested_by_email?: string
  reviewed_by_email?: string
}

// ============================================================================
// Permit Types
// ============================================================================

export type PermitType = 'excavation' | 'municipality' | 'coordination' | 'other'

/** Computed from expiry_date — not stored. */
export type PermitStatus = 'valid' | 'expiring' | 'expired'

export interface Permit {
  id: string
  company_id: string
  project_id: string
  work_order_id: string | null
  permit_type: PermitType
  authority: string
  permit_number: string
  issue_date: string | null
  expiry_date: string | null
  is_active: boolean
  created_at: string
  // joined fields
  project_name?: string
  project_code?: string
  work_order_number?: string
}

// ============================================================================
// Attachment Types
// ============================================================================

export type AttachmentEntityType = 'work_order' | 'movement' | 'permit' | 'contract' | 'permit_issue' | 'material_request' | 'invoice'

export interface Attachment {
  id: string
  company_id: string
  entity_type: AttachmentEntityType
  entity_id: string
  file_name: string
  file_path: string
  file_size: number
  mime_type: string
  category?: string | null
  uploaded_by: string | null
  created_at: string
  // Joined fields
  uploader_name?: string
}

// ============================================================================
// Phase 4 — Project Control & Daily Progress
// ============================================================================

export interface Activity {
  id: string
  company_id: string
  project_id: string
  code: string
  name_en: string
  name_ar: string
  uom: string
  target_qty: number
  unit_price: number
  sequence: number
  is_active: boolean
  created_at: string
}

export interface ActivityProgress {
  company_id: string
  project_id: string
  activity_id: string
  code: string
  name_en: string
  name_ar: string
  uom: string
  target_qty: number
  sequence: number
  done_qty: number
  progress_pct: number
}

export interface Milestone {
  id: string
  company_id: string
  project_id: string
  name: string
  planned_date: string | null
  actual_date: string | null
  weight: number | null
  created_at: string
}

export interface ProgressEntry {
  id: string
  company_id: string
  entry_date: string
  project_id: string
  work_order_id: string | null
  activity_id: string
  link_code: string | null
  qty_done: number
  contractor_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  // joined fields
  project_name?: string
  activity_name?: string
  activity_uom?: string
  work_order_number?: string
  contractor_name?: string
  created_by_name?: string
}

export interface ProjectCosts {
  company_id: string
  project_id: string
  consumed_cost: number
  boq_value: number
}

export type ProjectProgressStatus = 'on_track' | 'at_risk' | 'behind' | 'unknown'

// ============================================================================
// Workflow chain — permit issues, material requests, billing, payments
// ============================================================================

export type PermitIssueType = 'new' | 'extension' | 'completion' | 'clearance'

export interface PermitIssue {
  id: string
  company_id: string
  permit_id: string
  issue_type: PermitIssueType
  issue_number: string | null
  issue_date: string | null
  expiry_date: string | null
  authority: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

/** Derived from the permit's issue chain; 'closed' once a clearance certificate exists. */
export type PermitChainStatus = PermitStatus | 'closed'

export type MaterialRequestStatus = 'open' | 'partially_issued' | 'fully_issued' | 'closed_short' | 'cancelled' | 'pending' | 'collected'
export type MaterialRequestSource = 'warehouse' | 'supplier_direct'

export interface MaterialRequest {
  id: string
  company_id: string
  work_order_id: string
  request_number: string
  source_type: MaterialRequestSource
  warehouse_id: string | null
  supplier_id: string | null
  status: MaterialRequestStatus
  movement_id: string | null
  created_by: string | null
  created_at: string
  collected_at: string | null
  collected_by: string | null
  closed_note?: string | null
  // joined fields
  warehouse_name?: string
  supplier_name?: string
  items?: MaterialRequestItem[]
}

export interface MaterialRequestItem {
  id: string
  company_id: string
  material_request_id: string
  material_id: string
  qty: number
  // joined fields
  item_number?: string
  short_description?: string
  uom?: string
}

export interface Invoice {
  id: string
  company_id: string
  work_order_id: string
  invoice_number: string
  total: number
  status: 'issued' | 'billed'
  issued_by: string | null
  issued_at: string
  billed_at: string | null
}

export interface InvoiceItem {
  id: string
  invoice_id: string
  activity_id: string
  qty: number
  unit_price: number
}

export interface ContractorPayment {
  id: string
  company_id: string
  work_order_id: string
  contractor_id: string
  amount: number
  paid_at: string
  reference: string | null
  note: string | null
  created_by: string | null
  created_at: string
}
