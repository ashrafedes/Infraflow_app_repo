import type { WorkOrderStatus } from '@/types'

/** Work status lifecycle (حالة العمل) in order; stages cannot be skipped. */
export const WO_STAGES: WorkOrderStatus[] = [
  'not_started', 'in_progress', 'completed', 'pat', 'handover', 'under_billing', 'billed',
]

/** Statuses that still accept materials and count as open ('active' = legacy in_progress). */
export const OPEN_WO_STATUSES: WorkOrderStatus[] = ['active', 'not_started', 'in_progress']

export const normalizeWoStatus = (s: WorkOrderStatus): WorkOrderStatus => (s === 'active' ? 'in_progress' : s)

export const woStatusColors: Record<WorkOrderStatus, string> = {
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
