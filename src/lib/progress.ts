import type { ActivityProgress, Milestone, ProjectProgressStatus } from '@/types'

// ============================================================================
// Phase 4 — progress computation (single source of truth)
// ============================================================================

/**
 * Project actual % = quantity-weighted activity progress.
 * An activity without a BOQ target falls back to the quantity planned for it
 * across the project's work orders (woQtyByActivity), so progress never reads
 * a misleading 0%. Falls back to the WO progress average when no denominators
 * exist at all.
 */
export function computeProjectProgress(
  activities: ActivityProgress[],
  woProgressAvg: number | null,
  woQtyByActivity?: Map<string, number>
): number | null {
  const effTarget = (a: ActivityProgress) =>
    a.target_qty > 0 ? a.target_qty : (woQtyByActivity?.get(a.activity_id) ?? 0)
  const withTarget = activities.filter((a) => effTarget(a) > 0)
  if (withTarget.length > 0) {
    const totalTarget = withTarget.reduce((s, a) => s + effTarget(a), 0)
    const doneCapped = withTarget.reduce((s, a) => s + Math.min(a.done_qty, effTarget(a)), 0)
    return totalTarget > 0 ? (doneCapped / totalTarget) * 100 : null
  }
  return woProgressAvg
}

/** Planned % = time elapsed between start/end dates, capped 0–100. */
export function plannedPct(startDate: string | null, endDate: string | null): number | null {
  if (!startDate || !endDate) return null
  const start = new Date(`${startDate}T00:00:00`).getTime()
  const end = new Date(`${endDate}T00:00:00`).getTime()
  if (!(end > start)) return null
  const now = Date.now()
  return Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100))
}

/** Variance → status: On Track ≥ −5%, At Risk −15%<v<−5%, Behind ≤ −15%. */
export function varianceStatus(actualPct: number | null, planPct: number | null): ProjectProgressStatus {
  if (actualPct == null || planPct == null) return 'unknown'
  const variance = actualPct - planPct
  if (variance >= -5) return 'on_track'
  if (variance > -15) return 'at_risk'
  return 'behind'
}

/** Milestone status: done / overdue / pending. */
export function milestoneStatus(m: Pick<Milestone, 'planned_date' | 'actual_date'>): 'done' | 'overdue' | 'pending' {
  if (m.actual_date) return 'done'
  if (m.planned_date) {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    if (new Date(`${m.planned_date}T00:00:00`) < today) return 'overdue'
  }
  return 'pending'
}
