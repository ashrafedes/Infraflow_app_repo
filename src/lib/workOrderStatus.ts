import type { WorkOrder, WorkOrderStatus } from '@/types'

/** What the user sees: 'unassigned' (غير معمد) is a not-started WO without a contract. */
export type WorkOrderStage = WorkOrderStatus | 'unassigned'

/** Work status lifecycle (حالة العمل) in order; stages cannot be skipped. */
export const WO_STAGES: WorkOrderStatus[] = [
  'not_started', 'in_progress', 'completed', 'pat', 'handover', 'under_billing', 'billed',
]

/** Statuses that still accept materials and count as open ('active' = legacy in_progress). */
export const OPEN_WO_STATUSES: WorkOrderStatus[] = ['active', 'not_started', 'in_progress']

export const normalizeWoStatus = (s: WorkOrderStatus): WorkOrderStatus => (s === 'active' ? 'in_progress' : s)

export const woStage = (wo: Pick<WorkOrder, 'status' | 'contract_id'>): WorkOrderStage =>
  wo.status === 'not_started' && !wo.contract_id ? 'unassigned' : normalizeWoStatus(wo.status)

export const woStatusColors: Record<WorkOrderStage, string> = {
  unassigned: 'badge-red',
  active: 'badge-green',
  not_started: 'badge-gray',
  in_progress: 'badge-green',
  completed: 'badge-blue',
  pat: 'badge-blue',
  handover: 'badge-blue',
  under_billing: 'badge-yellow',
  billed: 'badge-green',
  on_hold: 'badge-yellow',
  cancelled: 'badge-red',
}
