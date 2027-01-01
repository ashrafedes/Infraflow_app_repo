import type { Permit, PermitIssue, PermitChainStatus, PermitStatus } from '@/types'

/** Days until a date (negative = days since it passed). */
export function daysUntil(dateStr: string): number {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((new Date(`${dateStr}T00:00:00`).getTime() - today.getTime()) / 86400000)
}

/** Effective expiry = latest expiry on the New/Extension chain, else the permit's own date. */
export function effectivePermitExpiry(
  permit: Pick<Permit, 'expiry_date'>,
  issues: Pick<PermitIssue, 'issue_type' | 'expiry_date'>[]
): string | null {
  let best: string | null = null
  for (const i of issues) {
    if ((i.issue_type === 'new' || i.issue_type === 'extension') && i.expiry_date && (!best || i.expiry_date > best)) {
      best = i.expiry_date
    }
  }
  return best ?? permit.expiry_date
}

/**
 * Permit state derived from its issue chain:
 *   closed   — a Site Clearance Certificate issue exists
 *   expired  — effective expiry passed (and not closed)
 *   expiring — effective expiry within 30 days
 *   valid    — otherwise
 */
export function permitChainStatus(
  permit: Pick<Permit, 'expiry_date'>,
  issues: Pick<PermitIssue, 'issue_type' | 'expiry_date'>[]
): PermitChainStatus {
  if (issues.some((i) => i.issue_type === 'clearance')) return 'closed'
  const expiry = effectivePermitExpiry(permit, issues)
  if (!expiry) return 'valid'
  const days = daysUntil(expiry)
  if (days < 0) return 'expired'
  return days <= 30 ? 'expiring' : 'valid'
}

export const CHAIN_STATUS_ORDER: PermitChainStatus[] = ['valid', 'expiring', 'expired', 'closed']

export function chainBadgeClass(status: PermitChainStatus): string {
  const map: Record<PermitStatus | 'closed', string> = {
    valid: 'badge-green',
    expiring: 'badge-yellow',
    expired: 'badge-red',
    closed: 'badge-gray',
  }
  return map[status]
}
