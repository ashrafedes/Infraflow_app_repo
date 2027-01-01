import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Plus, FileText, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, Modal } from '@/components/ui'
import { formatDate, formatMoney } from '@/lib/utils'
import type { Contract, ContractorPayment, WorkOrder } from '@/types'

const CAN_PAY = new Set(['company_admin', 'project_manager'])

export interface PayableInfo {
  payable: number | null
  paid: number
  remaining: number | null
}

/**
 * Subcontractor payments (الدفعات) on the WO's assignment/PO.
 * Payable derives from the contract model over the approved As-Built
 * quantities: unit_price → Σ qty x contractor rate; percentage → the PO's own
 * percentage (work_orders.po_percentage) x billed client value.
 */
export function PaymentsPanel({ workOrder, refresh, onChanged }: { workOrder: WorkOrder; refresh?: number; onChanged?: () => void }) {
  const { t } = useTranslation(['workOrders', 'common'])
  const { profile } = useAuth()
  const canPay = CAN_PAY.has(profile?.role ?? '')

  const [payments, setPayments] = useState<ContractorPayment[]>([])
  const [contract, setContract] = useState<Contract | null>(null)
  const [payable, setPayable] = useState<number | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState({ paid_at: new Date().toISOString().slice(0, 10), amount: '', reference: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!workOrder.contractor_id || !workOrder.contract_id) {
      setPayments([]); setContract(null); setPayable(null); setLoading(false)
      return
    }
    const [pays, con, prices, abItems, inv] = await Promise.all([
      supabase.from('contractor_payments').select('*').eq('work_order_id', workOrder.id).order('paid_at').limit(500),
      supabase.from('contracts').select('*').eq('id', workOrder.contract_id).maybeSingle(),
      supabase.from('contract_prices').select('activity_id, unit_price').eq('contract_id', workOrder.contract_id).limit(5000),
      supabase.from('as_built_items').select('activity_id, qty').eq('work_order_id', workOrder.id).limit(500),
      supabase.from('invoices').select('total, status').eq('work_order_id', workOrder.id).maybeSingle(),
    ])
    const err = pays.error ?? con.error ?? prices.error ?? abItems.error ?? inv.error
    if (err) { setError(err.message); setLoading(false); return }
    setPayments((pays.data ?? []) as ContractorPayment[])
    const c = con.data as Contract | null
    setContract(c)
    if (c?.payment_model === 'percentage') {
      setPayable(inv.data && workOrder.po_percentage != null ? (Number(inv.data.total) * Number(workOrder.po_percentage)) / 100 : null)
    } else {
      const rates = new Map(((prices.data ?? []) as { activity_id: string; unit_price: number }[]).map((p) => [p.activity_id, Number(p.unit_price)]))
      const items = (abItems.data ?? []) as { activity_id: string; qty: number }[]
      setPayable(items.length > 0 ? items.reduce((s, i) => s + Number(i.qty) * (rates.get(i.activity_id) ?? 0), 0) : null)
    }
    setLoading(false)
  }, [workOrder.id, workOrder.contractor_id, workOrder.contract_id, workOrder.po_percentage])

  useEffect(() => { load() }, [load, refresh])

  const paid = payments.reduce((s, p) => s + Number(p.amount), 0)
  const remaining = payable === null ? null : payable - paid

  const addPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    const { error: err } = await supabase.from('contractor_payments').insert({
      work_order_id: workOrder.id,
      contractor_id: workOrder.contractor_id,
      amount: Number(form.amount),
      paid_at: form.paid_at,
      reference: form.reference.trim() || null,
      note: form.note.trim() || null,
    })
    setBusy(false)
    if (err) { setError(err.message); return }
    setModalOpen(false)
    setForm({ paid_at: new Date().toISOString().slice(0, 10), amount: '', reference: '', note: '' })
    load(); onChanged?.()
  }

  const removePayment = async (id: string) => {
    setBusy(true); setError(null)
    const { error: err } = await supabase.from('contractor_payments').delete().eq('id', id)
    setBusy(false)
    if (err) setError(err.message)
    else { load(); onChanged?.() }
  }

  if (!workOrder.contractor_id) return null

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('workOrders:payments.title')}</h3>
        <div className="flex items-center gap-2">
          {workOrder.contractor_id && (
            <>
              <Link to={`/contractors/${workOrder.contractor_id}/statement`} className="btn btn-secondary btn-sm">
                <FileText className="h-3.5 w-3.5" /> {t('workOrders:payments.statement')}
              </Link>
              <Link to={`/contractors/${workOrder.contractor_id}/material-statement`} className="btn btn-secondary btn-sm">
                <FileText className="h-3.5 w-3.5" /> {t('workOrders:payments.materialStatement')}
              </Link>
            </>
          )}
          {canPay && (
            <button onClick={() => setModalOpen(true)} className="btn btn-primary btn-sm">
              <Plus className="h-4 w-4" /> {t('workOrders:payments.record')}
            </button>
          )}
        </div>
      </div>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}

      <div className="mb-4 grid grid-cols-3 gap-3">
        <div className="rounded-lg border border-gray-200 p-3">
          <p className="text-xs text-gray-500">{t('workOrders:payments.payable')}</p>
          <p className="mt-1 font-semibold" data-testid="po-payable">
            {payable === null ? '—' : formatMoney(payable)}
          </p>
          {contract && (
            <p className="mt-0.5 text-xs text-gray-400">
              {contract.payment_model === 'percentage'
                ? t('workOrders:payments.modelPercent', { pct: workOrder.po_percentage })
                : t('workOrders:payments.modelUnit')}
            </p>
          )}
        </div>
        <div className="rounded-lg border border-gray-200 p-3">
          <p className="text-xs text-gray-500">{t('workOrders:payments.paid')}</p>
          <p className="mt-1 font-semibold text-green-700" data-testid="po-paid">{formatMoney(paid)}</p>
        </div>
        <div className="rounded-lg border border-gray-200 p-3">
          <p className="text-xs text-gray-500">{t('workOrders:payments.remaining')}</p>
          <p className="mt-1 font-semibold" data-testid="po-remaining">
            {remaining === null ? '—' : formatMoney(remaining)}
          </p>
        </div>
      </div>

      {loading ? (
        <p className="py-2 text-sm text-gray-400">{t('common:messages.loading')}</p>
      ) : payments.length === 0 ? (
        <p className="py-2 text-sm text-gray-500">{t('workOrders:payments.empty')}</p>
      ) : (
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common:labels.date')}</th>
                <th className="!text-end">{t('workOrders:payments.amount')}</th>
                <th>{t('workOrders:payments.reference')}</th>
                <th>{t('common:labels.notes')}</th>
                {canPay && <th />}
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.paid_at)}</td>
                  <td className="text-end font-medium">{formatMoney(p.amount)}</td>
                  <td>{p.reference ?? '—'}</td>
                  <td>{p.note ?? '—'}</td>
                  {canPay && (
                    <td className="text-end">
                      <button type="button" disabled={busy} onClick={() => removePayment(p.id)}
                        className="text-gray-400 hover:text-red-600" title={t('common:buttons.delete')}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('workOrders:payments.recordTitle')}>
        <form onSubmit={addPayment} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('common:labels.date')}</label>
              <input type="date" value={form.paid_at} onChange={(e) => setForm({ ...form, paid_at: e.target.value })} className="input" required />
            </div>
            <div>
              <label className="label">{t('workOrders:payments.amount')}</label>
              <input type="number" min="0" step="any" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="input" required />
            </div>
            <div>
              <label className="label">{t('workOrders:payments.reference')}</label>
              <input type="text" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('common:labels.notes')}</label>
              <input type="text" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className="input" />
            </div>
          </div>
          {remaining !== null && (
            <p className="text-sm text-gray-500">{t('workOrders:payments.remaining')}: {formatMoney(remaining)}</p>
          )}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalOpen(false)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button type="submit" disabled={busy} className="btn btn-primary">{t('common:buttons.add')}</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
