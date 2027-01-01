import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Alert, LoadingSpinner } from '@/components/ui'
import { PrintDocument } from '@/components/PrintDocument'
import { formatMoney } from '@/lib/utils'
import type { Contract, WorkOrder } from '@/types'

interface StatementRow {
  wo: WorkOrder
  contractNumber: string | null
  poPercentage: number | null
  payable: number | null
  paid: number
  remaining: number | null
}

interface StatementData {
  contractorName: string
  company: { name: string }
  rows: StatementRow[]
  totalPayable: number
  totalPaid: number
}

/** Contractor statement — payable / paid / remaining per PO and overall. */
export function ContractorStatementPage() {
  const { t } = useTranslation(['workOrders', 'common', 'masterData'])
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<StatementData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      const con = await supabase.from('contractors').select('*').eq('id', id!).single()
      if (con.error) { setError(con.error.message); return }
      const contractor = con.data as { id: string; name: string; company_id: string }

      const [wos, pays, company, contracts] = await Promise.all([
        supabase.from('work_orders')
          .select('*, projects(code, name)')
          .eq('contractor_id', contractor.id).order('work_order_number').limit(1000),
        supabase.from('contractor_payments').select('*').eq('contractor_id', contractor.id).limit(5000),
        supabase.from('companies').select('name').eq('id', contractor.company_id).single(),
        supabase.from('contracts').select('*').eq('contractor_id', contractor.id).limit(500),
      ])
      const err = wos.error ?? pays.error ?? company.error ?? contracts.error
      if (err) { setError(err.message); return }

      const woRows = (wos.data ?? []) as (WorkOrder & { projects?: { code: string; name: string } })[]
      const woIds = woRows.map((w) => w.id)
      const contractIds = [...new Set(woRows.map((w) => w.contract_id).filter(Boolean))] as string[]

      const [prices, abItems, invs] = await Promise.all([
        contractIds.length > 0
          ? supabase.from('contract_prices').select('contract_id, activity_id, unit_price').in('contract_id', contractIds).limit(10000)
          : Promise.resolve({ data: [], error: null }),
        woIds.length > 0
          ? supabase.from('as_built_items').select('work_order_id, activity_id, qty').in('work_order_id', woIds).limit(10000)
          : Promise.resolve({ data: [], error: null }),
        woIds.length > 0
          ? supabase.from('invoices').select('work_order_id, total').in('work_order_id', woIds).limit(1000)
          : Promise.resolve({ data: [], error: null }),
      ])
      const err2 = prices.error ?? abItems.error ?? invs.error
      if (err2) { setError(err2.message); return }

      const contractById = new Map(((contracts.data ?? []) as Contract[]).map((c) => [c.id, c]))
      const ratesByContract = new Map<string, Map<string, number>>()
      ;((prices.data ?? []) as { contract_id: string; activity_id: string; unit_price: number }[]).forEach((p) => {
        const m = ratesByContract.get(p.contract_id) ?? new Map<string, number>()
        m.set(p.activity_id, Number(p.unit_price))
        ratesByContract.set(p.contract_id, m)
      })
      const abByWo = new Map<string, { activity_id: string; qty: number }[]>()
      ;((abItems.data ?? []) as { work_order_id: string; activity_id: string; qty: number }[]).forEach((i) => {
        const list = abByWo.get(i.work_order_id) ?? []
        list.push(i)
        abByWo.set(i.work_order_id, list)
      })
      const invByWo = new Map(((invs.data ?? []) as { work_order_id: string; total: number }[]).map((i) => [i.work_order_id, Number(i.total)]))
      const paidByWo = new Map<string, number>()
      ;((pays.data ?? []) as { work_order_id: string; amount: number }[]).forEach((p) => {
        paidByWo.set(p.work_order_id, (paidByWo.get(p.work_order_id) ?? 0) + Number(p.amount))
      })

      const rows: StatementRow[] = woRows.map((wo) => {
        const c = wo.contract_id ? contractById.get(wo.contract_id) : undefined
        const items = abByWo.get(wo.id) ?? []
        let payable: number | null = null
        if (c?.payment_model === 'percentage') {
          const bill = invByWo.get(wo.id)
          payable = bill !== undefined && wo.po_percentage != null ? (bill * Number(wo.po_percentage)) / 100 : null
        } else if (c && items.length > 0) {
          const rates = ratesByContract.get(c.id) ?? new Map()
          payable = items.reduce((s, i) => s + Number(i.qty) * (rates.get(i.activity_id) ?? 0), 0)
        }
        const paid = paidByWo.get(wo.id) ?? 0
        const poPercentage = c?.payment_model === 'percentage' ? wo.po_percentage : null
        return { wo, contractNumber: c?.contract_number ?? null, poPercentage, payable, paid, remaining: payable === null ? null : payable - paid }
      })

      setData({
        contractorName: contractor.name,
        company: company.data!,
        rows,
        totalPayable: rows.reduce((s, r) => s + (r.payable ?? 0), 0),
        totalPaid: rows.reduce((s, r) => s + r.paid, 0),
      })
    }
    load()
  }, [id])

  if (error) return <Alert type="error" message={error} />
  if (!data) return <LoadingSpinner />

  const { contractorName, company, rows, totalPayable, totalPaid } = data

  return (
    <PrintDocument
      backTo="/contractors"
      company={company.name}
      title={t('workOrders:payments.statementTitle')}
      facts={[
        [t('common:labels.contractor'), contractorName],
        [t('workOrders:payments.payable'), formatMoney(totalPayable)],
        [t('workOrders:payments.paid'), formatMoney(totalPaid)],
        [t('workOrders:payments.remaining'), formatMoney(totalPayable - totalPaid)],
      ]}
      signatures={[company.name, contractorName]}
    >
      <table className="table">
        <thead>
          <tr>
            <th>{t('workOrders:detail.woNumber')}</th>
            <th>{t('workOrders:payments.poNumber')}</th>
            <th>{t('contracts:fields.number', { defaultValue: 'Contract' })}</th>
            <th className="!text-end">{t('workOrders:payments.poPct')}</th>
            <th className="!text-end">{t('workOrders:payments.payable')}</th>
            <th className="!text-end">{t('workOrders:payments.paid')}</th>
            <th className="!text-end">{t('workOrders:payments.remaining')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.wo.id}>
              <td className="font-medium">{r.wo.work_order_number}</td>
              <td>{r.wo.assignment_number ?? '—'}</td>
              <td>{r.contractNumber ?? '—'}</td>
              <td className="text-end">{r.poPercentage === null ? '—' : `${r.poPercentage}%`}</td>
              <td className="text-end">{r.payable === null ? '—' : formatMoney(r.payable)}</td>
              <td className="text-end">{formatMoney(r.paid)}</td>
              <td className="text-end font-medium">{r.remaining === null ? '—' : formatMoney(r.remaining)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td colSpan={4}>{t('workOrders:billing.total')}</td>
            <td className="text-end">{formatMoney(totalPayable)}</td>
            <td className="text-end">{formatMoney(totalPaid)}</td>
            <td className="text-end" data-testid="statement-balance">{formatMoney(totalPayable - totalPaid)}</td>
          </tr>
        </tbody>
      </table>
    </PrintDocument>
  )
}
