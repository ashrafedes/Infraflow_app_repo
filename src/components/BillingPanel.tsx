import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, PanelLoading } from '@/components/ui'
import { formatDate, formatMoney } from '@/lib/utils'
import type { AsBuilt, Invoice, WorkOrder } from '@/types'

const CAN_BILL = new Set(['company_admin', 'project_manager', 'project_control'])

/**
 * Billing (الفوترة): one bill per WO computed on approved As-Built quantities x
 * the project's unified client prices. Issuing moves the WO to under_billing;
 * Mark Billed moves it to billed.
 */
export function BillingPanel({ workOrder, refresh, onChanged }: { workOrder: WorkOrder; refresh?: number; onChanged?: () => void | Promise<void> }) {
  const { t } = useTranslation(['workOrders', 'common'])
  const { profile } = useAuth()
  const canBill = CAN_BILL.has(profile?.role ?? '')

  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [asBuilt, setAsBuilt] = useState<AsBuilt | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [inv, ab] = await Promise.all([
      supabase.from('invoices').select('*').eq('work_order_id', workOrder.id).maybeSingle(),
      supabase.from('as_builts').select('*').eq('work_order_id', workOrder.id).maybeSingle(),
    ])
    if (inv.error || ab.error) { setError((inv.error ?? ab.error)!.message); setLoading(false); return }
    setInvoice(inv.data as Invoice | null)
    setAsBuilt(ab.data as AsBuilt | null)
    setLoading(false)
  }, [workOrder.id])

  useEffect(() => { load() }, [load, refresh])

  const issueBill = async () => {
    setBusy(true); setError(null)
    const { error: err } = await supabase.rpc('issue_bill', { p_work_order_id: workOrder.id })
    if (err) { setError(err.message); setBusy(false); return }
    await load()
    await onChanged?.()
    setBusy(false)
  }

  const markBilled = async () => {
    if (!invoice) return
    setBusy(true); setError(null)
    const { error: err } = await supabase.rpc('mark_billed', { p_invoice_id: invoice.id })
    if (err) { setError(err.message); setBusy(false); return }
    await load()
    await onChanged?.()
    setBusy(false)
  }

  const approved = asBuilt?.status === 'approved'
  const atHandover = workOrder.status === 'handover'

  return (
    <div>
      <h3 className="font-semibold mb-3">{t('workOrders:billing.title')}</h3>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}

      {loading ? (
        <PanelLoading />
      ) : invoice ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <span className="font-medium">{invoice.invoice_number}</span>
            <span className="text-gray-500"> · {formatDate(invoice.issued_at)}</span>
            <span className="mx-2 font-semibold" data-testid="bill-total">{formatMoney(invoice.total)}</span>
            <span className={`badge ${invoice.status === 'billed' ? 'badge-green' : 'badge-yellow'}`}>
              {t(`workOrders:billing.status.${invoice.status}`)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link to={`/invoices/${invoice.id}`} className="btn btn-secondary btn-sm">
              <FileText className="h-3.5 w-3.5" /> {t('workOrders:billing.viewBill')}
            </Link>
            {invoice.status === 'issued' && canBill && (
              <button onClick={markBilled} disabled={busy} className="btn btn-primary btn-sm">
                {t('workOrders:billing.markBilled')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div>
          {!approved ? (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {t('workOrders:billing.blockedNoApproval')}
            </p>
          ) : !atHandover ? (
            <p className="text-sm text-gray-500">{t('workOrders:billing.needsHandover')}</p>
          ) : (
            canBill && (
              <button onClick={issueBill} disabled={busy} className="btn btn-primary">
                <FileText className="h-4 w-4" /> {t('workOrders:billing.issueBill')}
              </button>
            )
          )}
        </div>
      )}
    </div>
  )
}
