import { formatNumber } from '@/lib/utils'
import type { Contract, ContractStatus } from '@/types'

export const contractStatusColors: Record<ContractStatus, string> = {
  draft: 'badge-gray',
  active: 'badge-green',
  completed: 'badge-blue',
  terminated: 'badge-red',
}

export function paymentLabel(c: Pick<Contract, 'payment_model' | 'percentage'>, t: (key: string) => string): string {
  const label = t(`contracts:models.${c.payment_model}`)
  return c.payment_model === 'percentage' ? `${label} ${formatNumber(Number(c.percentage))}%` : label
}
