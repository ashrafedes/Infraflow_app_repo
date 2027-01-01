import type { Contract, ContractStatus } from '@/types'

export const contractStatusColors: Record<ContractStatus, string> = {
  draft: 'badge-gray',
  active: 'badge-green',
  completed: 'badge-blue',
  terminated: 'badge-red',
}

export function paymentLabel(c: Pick<Contract, 'payment_model'>, t: (key: string) => string): string {
  // The percentage VALUE is per-PO (work_orders.po_percentage) — the contract
  // only carries the model, so no % is shown here.
  return t(`contracts:models.${c.payment_model}`)
}
