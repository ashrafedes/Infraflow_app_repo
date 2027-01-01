import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Check } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, Modal } from '@/components/ui'
import { WO_STAGES, normalizeWoStatus, woStatusColors, type WorkOrderStage } from '@/lib/workOrderStatus'
import { cn, formatDateTime } from '@/lib/utils'
import type { WorkOrderStatus } from '@/types'

interface HistoryRow {
  id: string
  from_status: WorkOrderStatus | null
  to_status: WorkOrderStatus
  reason: string | null
  changed_by: string | null
  changed_at: string
}

interface WorkOrderStatusPanelProps {
  workOrderId: string
  status: WorkOrderStatus
  assigned: boolean
  onChanged: () => void | Promise<void>
}

/** Lifecycle stepper (حالة العمل) with transitions and who/when/old→new history. */
export function WorkOrderStatusPanel({ workOrderId, status: rawStatus, assigned, onChanged }: WorkOrderStatusPanelProps) {
  const { t } = useTranslation(['workOrders', 'common'])
  const { profile } = useAuth()
  const role = profile?.role
  const isAdmin = role === 'company_admin'
  const canMove = isAdmin || role === 'project_manager' || role === 'project_control'
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<WorkOrderStatus | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const status = normalizeWoStatus(rawStatus)
  const unassigned = status === 'not_started' && !assigned
  const shown: WorkOrderStage = unassigned ? 'unassigned' : status
  const label = (s: WorkOrderStage) => t(`common:status.${s === 'unassigned' ? s : normalizeWoStatus(s)}`)
  const stopped = status === 'on_hold' || status === 'cancelled'
  const stoppedAt = history.find((h) => h.from_status && !['on_hold', 'cancelled'].includes(h.from_status) && ['on_hold', 'cancelled'].includes(h.to_status))
  const resumeTo = normalizeWoStatus(stoppedAt?.from_status ?? 'not_started')
  const index = WO_STAGES.indexOf(stopped ? resumeTo : status)
  const next = stopped ? resumeTo : WO_STAGES[index + 1]

  const loadHistory = useCallback(async () => {
    const { data, error: err } = await supabase.from('work_order_status_history').select('*')
      .eq('work_order_id', workOrderId).order('changed_at', { ascending: false }).limit(200)
    if (err) { setError(err.message); return }
    setHistory(data as HistoryRow[])
    const ids = [...new Set(data.map((h) => h.changed_by).filter(Boolean))]
    if (ids.length === 0) return
    const { data: users } = await supabase.from('user_profiles').select('id, full_name').in('id', ids)
    setNames(Object.fromEntries((users ?? []).map((u) => [u.id, u.full_name])))
  }, [workOrderId])

  useEffect(() => { setHistory([]); setError(null); loadHistory() }, [loadHistory, rawStatus])

  const move = async (to: WorkOrderStatus, why?: string) => {
    setBusy(true); setError(null)
    const { error: err } = await supabase.rpc('change_work_order_status', {
      p_work_order_id: workOrderId, p_to: to, p_reason: why ?? null,
    })
    if (err) { setError(err.message); setBusy(false); return }
    setPending(null); setReason('')
    // Keep busy until the parent has re-fetched so the stepper never shows
    // the pre-transition state.
    await onChanged()
    setBusy(false)
  }

  // The stepper shows the unassigned step in front of the lifecycle
  const steps: WorkOrderStage[] = ['unassigned', ...WO_STAGES]
  const stepIndex = unassigned ? 0 : index + 1

  const needReason = (to: WorkOrderStatus) => { setError(null); setReason(''); setPending(to) }
  const canStop = !stopped && index < WO_STAGES.indexOf('under_billing')

  // Stage events recorded by the DB (issue / assignment) as machine reasons
  const renderReason = (r: string) => {
    if (r === 'issued_by_design') return t('workOrders:lifecycle.issuedByDesign')
    if (r.startsWith('assigned_to::')) {
      const [, contractor, contract] = r.split('::')
      return t('workOrders:lifecycle.assignedTo', { contractor, contract })
    }
    return r
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-semibold">
          {t('workOrders:lifecycle.title')}
          <span data-testid="wo-status" className={cn('badge', woStatusColors[shown])}>{label(shown)}</span>
        </h3>
        {canMove && (
          <div className="flex flex-wrap gap-2">
            {isAdmin && !stopped && index > 0 && (
              <select value="" disabled={busy} onChange={(e) => needReason(e.target.value as WorkOrderStatus)} className="input w-auto" aria-label={t('workOrders:lifecycle.moveBack')}>
                <option value="">{t('workOrders:lifecycle.moveBack')}</option>
                {WO_STAGES.slice(0, index).map((s) => <option key={s} value={s}>{label(s)}</option>)}
              </select>
            )}
            {canStop && <button disabled={busy} onClick={() => needReason('on_hold')} className="btn btn-secondary">{t('workOrders:lifecycle.hold')}</button>}
            {canStop && isAdmin && <button disabled={busy} onClick={() => needReason('cancelled')} className="btn btn-secondary text-red-600">{t('workOrders:lifecycle.cancel')}</button>}
            {next && !unassigned && (status !== 'cancelled' || isAdmin) && (
              <button disabled={busy} onClick={() => (status === 'cancelled' ? needReason(next) : move(next))} className="btn btn-primary">
                {t(stopped ? 'workOrders:lifecycle.resume' : 'workOrders:lifecycle.moveTo', { status: label(next) })}
              </button>
            )}
          </div>
        )}
      </div>
      {error && !pending && <div className="mb-3"><Alert type="error" message={error} /></div>}

      {unassigned && <p className="mb-3 text-sm text-amber-700">{t('workOrders:lifecycle.assignFirst')}</p>}

      <ol className="flex gap-1 overflow-x-auto pb-2">
        {steps.map((s, i) => (
          <li key={s} className="min-w-20 flex-1 text-center text-xs">
            <div className={cn('mx-auto mb-1 flex h-7 w-7 items-center justify-center rounded-full border-2',
              i < stepIndex ? 'border-brand-600 bg-brand-600 text-white' : i === stepIndex ? 'border-brand-600 bg-brand-50 font-bold text-brand-600 ring-2 ring-brand-200' : 'border-gray-300 text-gray-400')}>
              {i < stepIndex ? <Check className="h-4 w-4" /> : i + 1}
            </div>
            <span className={i === stepIndex ? 'font-semibold' : 'text-gray-500'}>{label(s)}</span>
          </li>
        ))}
      </ol>

      {history.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-gray-600">{t('workOrders:lifecycle.history')} ({history.length})</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {history.map((h) => (
              <li key={h.id} className="py-2">
                {h.from_status && <span className="font-medium">{label(h.from_status)} <ArrowRight className="inline h-3 w-3 rtl:rotate-180" /> </span>}
                <span className="font-medium">{label(h.to_status)}</span>
                <span className="text-gray-500"> · {(h.changed_by && names[h.changed_by]) ?? '—'} · {formatDateTime(h.changed_at)}</span>
                {h.reason && <p className="text-gray-600">{renderReason(h.reason)}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}

      <Modal open={!!pending} onClose={() => setPending(null)} title={pending ? label(pending) : ''} size="sm">
        <form onSubmit={(e) => { e.preventDefault(); if (pending) move(pending, reason) }} className="space-y-4">
          <label><span className="label">{t('workOrders:lifecycle.reason')} *</span>
            <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="input" required autoFocus />
          </label>
          {error && <Alert type="error" message={error} />}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setPending(null)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button type="submit" disabled={busy || !reason.trim()} className="btn btn-primary">{t('common:buttons.confirm')}</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
