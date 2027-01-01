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

/** Assigns a WO to a contractor under a specific contract (خطاب التعميد). */
export function AssignmentPanel({ workOrder, onAssigned }: { workOrder: WorkOrder; onAssigned: () => void }) {
  const { t } = useTranslation(['contracts', 'common'])
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'company_admin'
  const [contracts, setContracts] = useState<Contract[]>([])
  const [contractId, setContractId] = useState(workOrder.contract_id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setContractId(workOrder.contract_id ?? '') }, [workOrder.id, workOrder.contract_id])
  useEffect(() => {
    supabase.from('contracts').select('*, contractors(name)').order('contract_number').limit(1000).then(({ data, error: err }) => {
      if (err) setError(err.message)
      setContracts((data ?? []).map((c) => ({ ...c, contractor_name: c.contractors?.name })) as Contract[])
    })
  }, [])

  const current = contracts.find((c) => c.id === workOrder.contract_id)

  const assign = async () => {
    const contract = contracts.find((c) => c.id === contractId)
    if (!contract) return
    setBusy(true); setError(null)
    const { error: err } = await supabase.from('work_orders').update({
      contractor_id: contract.contractor_id,
      contract_id: contract.id,
      assignment_number: workOrder.assignment_number ?? `PO-${workOrder.work_order_number}`,
      assigned_at: new Date().toISOString(),
    }).eq('id', workOrder.id)
    setBusy(false)
    if (err) { setError(err.message); return }
    onAssigned()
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
      <p className="text-sm text-gray-600">
        {current
          ? `${workOrder.assignment_number} · ${current.contractor_name} · ${current.contract_number} · ${paymentLabel(current, t)} · ${formatDate(workOrder.assigned_at)}`
          : workOrder.contract_id ? workOrder.assignment_number : t('contracts:assignment.none')}
      </p>
      {isAdmin && (
        <div className="mt-3 flex flex-wrap gap-2">
          <select value={contractId} onChange={(e) => setContractId(e.target.value)} className="input min-w-56 flex-1" aria-label={t('contracts:assignment.select')}>
            <option value="">{t('contracts:assignment.select')}</option>
            {contracts.filter((c) => c.status === 'active' || c.id === workOrder.contract_id).map((c) => (
              <option key={c.id} value={c.id}>{c.contractor_name} — {c.contract_number} ({paymentLabel(c, t)})</option>
            ))}
          </select>
          <button onClick={assign} disabled={busy || !contractId || contractId === workOrder.contract_id} className="btn btn-primary">{t('contracts:assignment.assign')}</button>
        </div>
      )}
    </div>
  )
}
