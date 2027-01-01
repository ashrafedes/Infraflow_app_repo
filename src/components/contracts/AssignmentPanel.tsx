import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert } from '@/components/ui'
import { paymentLabel } from '@/lib/contracts'
import { formatDate } from '@/lib/utils'
import type { Contract, WorkOrder } from '@/types'

/**
 * The distinct "Assign Contractor" stage: Design issues the WO without a
 * contractor; this action attaches contractor + contract, generates the
 * PO / Assignment Letter and records the stage in the status history.
 * For percentage-model contracts the percentage is entered HERE per PO.
 */
export function AssignmentPanel({ workOrder, refresh, onAssigned }: { workOrder: WorkOrder; refresh?: number; onAssigned: () => void | Promise<void> }) {
  const { t } = useTranslation(['contracts', 'workOrders', 'common'])
  const { profile } = useAuth()
  const canAssign = profile?.role === 'company_admin' || profile?.role === 'project_manager'
  const [contracts, setContracts] = useState<Contract[]>([])
  const [contractId, setContractId] = useState(workOrder.contract_id ?? '')
  const [poPct, setPoPct] = useState('')
  const [fcStart, setFcStart] = useState(workOrder.forecast_start_date ?? '')
  const [fcEnd, setFcEnd] = useState(workOrder.forecast_end_date ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setContractId(workOrder.contract_id ?? '') }, [workOrder.id, workOrder.contract_id])
  useEffect(() => {
    setFcStart(workOrder.forecast_start_date ?? '')
    setFcEnd(workOrder.forecast_end_date ?? '')
  }, [workOrder.id, workOrder.forecast_start_date, workOrder.forecast_end_date])
  useEffect(() => {
    supabase.from('contracts').select('*, contractors(name)').order('contract_number').limit(1000).then(({ data, error: err }) => {
      if (err) setError(err.message)
      setContracts((data ?? []).map((c) => ({ ...c, contractor_name: c.contractors?.name })) as Contract[])
    })
  }, [refresh])

  const current = contracts.find((c) => c.id === workOrder.contract_id)
  const chosen = contracts.find((c) => c.id === contractId)
  const needsPct = chosen?.payment_model === 'percentage'

  // Forecast dates save on change so corrections after assignment persist too
  const saveForecast = async (field: 'forecast_start_date' | 'forecast_end_date', value: string) => {
    setError(null)
    const { error: err } = await supabase.from('work_orders').update({ [field]: value || null }).eq('id', workOrder.id)
    if (err) setError(err.message)
  }

  const assign = async () => {
    if (!chosen) return
    if (!fcStart || !fcEnd) {
      setError(t('contracts:assignment.forecastRequired'))
      return
    }
    if (fcEnd < fcStart) {
      setError(t('contracts:errors.dates'))
      return
    }
    const pct = Number(poPct)
    if (needsPct && (!poPct || !Number.isFinite(pct) || pct <= 0 || pct > 100)) {
      setError(t('contracts:assignment.pctRequired'))
      return
    }
    setBusy(true); setError(null)
    // Ensure the typed dates are persisted even if the user assigns before
    // the save-on-change update lands.
    if (fcStart !== (workOrder.forecast_start_date ?? '') || fcEnd !== (workOrder.forecast_end_date ?? '')) {
      await supabase.from('work_orders').update({ forecast_start_date: fcStart, forecast_end_date: fcEnd }).eq('id', workOrder.id)
    }
    const { error: err } = await supabase.rpc('assign_work_order', {
      p_work_order_id: workOrder.id,
      p_contract_id: chosen.id,
      p_po_percentage: needsPct ? pct : null,
    })
    if (err) { setError(err.message); setBusy(false); return }
    setPoPct('')
    await onAssigned()
    setBusy(false)
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{t('contracts:assignment.title')}</h3>
        {workOrder.contract_id && (
          <Link to={`/work-orders/${workOrder.id}/assignment-letter`} className="btn btn-secondary"><FileText className="h-4 w-4" /> {t('contracts:assignment.letter')}</Link>
        )}
      </div>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}

      {workOrder.contract_id ? (
        <p className="text-sm text-gray-600">
          {current
            ? `${workOrder.assignment_number} · ${current.contractor_name} · ${current.contract_number} · ${paymentLabel(current, t)}${current.payment_model === 'percentage' && workOrder.po_percentage != null ? ` ${workOrder.po_percentage}%` : ''} · ${formatDate(workOrder.assigned_at)}`
            : workOrder.assignment_number}
          {(workOrder.forecast_start_date || workOrder.forecast_end_date) && (
            <span className="text-gray-400">
              {' · '}{t('contracts:assignment.forecastStart')} {formatDate(workOrder.forecast_start_date)} → {formatDate(workOrder.forecast_end_date)}
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-gray-600">{t('contracts:assignment.none')}</p>
      )}

      {canAssign && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <select value={contractId} onChange={(e) => setContractId(e.target.value)} className="input min-w-56 flex-1" aria-label={t('contracts:assignment.select')}>
              <option value="">{t('contracts:assignment.select')}</option>
              {contracts.filter((c) => c.status === 'active' || c.id === workOrder.contract_id).map((c) => (
                <option key={c.id} value={c.id}>{c.contractor_name} — {c.contract_number} ({paymentLabel(c, t)})</option>
              ))}
            </select>
            {needsPct && (
              <input
                type="number" min={0.01} max={100} step={0.01}
                value={poPct} onChange={(e) => setPoPct(e.target.value)}
                placeholder={t('contracts:assignment.poPctPlaceholder')}
                className="input w-32"
                aria-label={t('contracts:assignment.poPct')}
              />
            )}
            <button onClick={assign} disabled={busy || !contractId || contractId === workOrder.contract_id} className="btn btn-primary">{t('contracts:assignment.assign')}</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <div className="min-w-40 flex-1">
              <label className="label">{t('contracts:assignment.forecastStart')}</label>
              <input
                type="date"
                value={fcStart}
                onChange={(e) => { setFcStart(e.target.value); void saveForecast('forecast_start_date', e.target.value) }}
                className="input"
                aria-label={t('contracts:assignment.forecastStart')}
              />
            </div>
            <div className="min-w-40 flex-1">
              <label className="label">{t('contracts:assignment.forecastEnd')}</label>
              <input
                type="date"
                value={fcEnd}
                onChange={(e) => { setFcEnd(e.target.value); void saveForecast('forecast_end_date', e.target.value) }}
                className="input"
                aria-label={t('contracts:assignment.forecastEnd')}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
