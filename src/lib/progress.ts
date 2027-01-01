import type { ActivityProgress, Milestone, ProjectProgressStatus } from '@/types'

// ============================================================================
// Phase 4 — progress computation (single source of truth)
// ============================================================================

/** Project actual % = quantity-weighted activity progress. Falls back to WO progress average when no activities. */
export function computeProjectProgress(
  activities: ActivityProgress[],
  woProgressAvg: number | null
): number | null {
  const withTarget = activities.filter((a) => a.target_qty > 0)
  if (withTarget.length > 0) {
    const totalTarget = withTarget.reduce((a, b) => a + b.target_qty, 0)
    const weighted = withTarget.reduce((a, b) => a + Math.min(b.progress_pct, 100) * b.target_qty, 0)
    return totalTarget > 0 ? weighted / totalTarget : null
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
