import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Alert, LoadingSpinner } from '@/components/ui'
import { PrintDocument } from '@/components/PrintDocument'
import { formatDate, formatMoney, formatNumber } from '@/lib/utils'
import type { Activity, Contract, WorkOrder, WorkOrderItem } from '@/types'

interface LetterData {
  wo: WorkOrder
  lines: { item: WorkOrderItem; activity: Activity; price: number | null }[]
  contract: Contract | null
  company: { name: string; assignment_show_values: boolean }
}

export function AssignmentLetterPage() {
  const { t, i18n } = useTranslation(['contracts', 'common', 'workOrders'])
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<LetterData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      const w = await supabase.from('work_orders')
        .select('*, projects(code, name), work_locations(name), contractors(name)').eq('id', id!).single()
      if (w.error) { setError(w.error.message); return }
      const { projects, work_locations, contractors, ...row } = w.data
      if (!row.contract_id) { setError(t('contracts:assignment.none')); return }
      const [items, acts, contract, prices, company] = await Promise.all([
        supabase.from('work_order_items').select('*').eq('work_order_id', row.id).limit(500),
        supabase.from('activities').select('*').eq('project_id', row.project_id).limit(500),
        supabase.from('contracts').select('*').eq('id', row.contract_id).maybeSingle(),
        supabase.from('contract_prices').select('activity_id, unit_price').eq('contract_id', row.contract_id).limit(5000),
        supabase.from('companies').select('name, assignment_show_values').eq('id', row.company_id).single(),
      ])
      const err = items.error ?? acts.error ?? contract.error ?? prices.error ?? company.error
      if (err) { setError(err.message); return }

      // The letter goes to the subcontractor: show his own rates, never the client's.
      const c = contract.data as Contract | null
      const rates = new Map(prices.data!.map((p) => [p.activity_id as string, Number(p.unit_price)]))
      const priceOf = (a: Activity) =>
        c?.payment_model === 'percentage' ? Number(a.unit_price) * Number(row.po_percentage ?? 0) / 100 : rates.get(a.id) ?? null
      const byId = new Map((acts.data as Activity[]).map((a) => [a.id, a]))
      setData({
        wo: {
          ...row, project_code: projects?.code, project_name: projects?.name,
          work_location_name: work_locations?.name, contractor_name: contractors?.name,
        } as WorkOrder,
        lines: (items.data as WorkOrderItem[])
          .map((item) => { const activity = byId.get(item.activity_id)!; return { item, activity, price: priceOf(activity) } })
          .sort((a, b) => a.activity.sequence - b.activity.sequence),
        contract: c,
        company: company.data!,
      })
    }
    load()
  }, [id, t])

  if (error) return <Alert type="error" message={error} />
  if (!data) return <LoadingSpinner />

  const { wo, lines, contract, company } = data
  const showValues = company.assignment_show_values && contract !== null
  const missingPrice = showValues && lines.some((l) => l.price === null)
  const total = lines.reduce((sum, l) => sum + Number(l.item.qty) * (l.price ?? 0), 0)

  return (
    <>
      {missingPrice && <div className="no-print mx-auto mb-4 max-w-4xl"><Alert type="error" message={t('contracts:assignment.missingPrices')} /></div>}
      <PrintDocument
        backTo={`/work-orders?wo=${wo.id}`}
        company={company.name}
        title={t('contracts:assignment.letter')}
        facts={[
          [t('contracts:assignment.number'), wo.assignment_number ?? '—'],
          [t('common:labels.date'), formatDate(wo.assigned_at)],
          [t('common:labels.contractor'), wo.contractor_name ?? '—'],
          [t('contracts:fields.number'), contract ? `${contract.contract_number} — ${contract.name}` : '—'],
          ...(contract?.payment_model === 'percentage' ? [[t('contracts:assignment.poPct'), wo.po_percentage != null ? `${wo.po_percentage}%` : '—'] as [string, string]] : []),
          [t('workOrders:detail.woNumber'), wo.work_order_number],
          [t('workOrders:detail.operationNumber'), wo.operation_number ?? '—'],
          [t('common:labels.project'), `${wo.project_code} — ${wo.project_name}`],
          [t('common:labels.workLocation'), [wo.work_location_name, wo.link_code].filter(Boolean).join(' / ') || '—'],
          [t('common:labels.startDate'), formatDate(wo.start_date ?? contract?.start_date ?? null)],
          [t('common:labels.endDate'), formatDate(wo.end_date ?? contract?.end_date ?? null)],
          [t('contracts:assignment.forecastStart'), formatDate(wo.forecast_start_date)],
          [t('contracts:assignment.forecastEnd'), formatDate(wo.forecast_end_date)],
        ]}
        signatures={[company.name, wo.contractor_name ?? t('common:labels.contractor')]}
      >
        <p className="text-sm">{t('contracts:assignment.body')}</p>
        <table className="table">
          <thead>
            <tr>
              <th>{t('common:labels.code')}</th>
              <th>{t('contracts:prices.item')}</th>
              <th>{t('common:labels.uom')}</th>
              <th>{t('common:labels.quantity')}</th>
              {showValues && <><th>{t('contracts:assignment.rate')}</th><th>{t('workOrders:items.value')}</th></>}
            </tr>
          </thead>
          <tbody>
            {lines.map(({ item, activity, price }) => (
              <tr key={item.id}>
                <td>{activity.code}</td>
                <td>{i18n.language === 'ar' && activity.name_ar ? activity.name_ar : activity.name_en}</td>
                <td>{activity.uom}</td>
                <td>{formatNumber(item.qty)}</td>
                {showValues && <><td>{formatMoney(price)}</td><td>{price === null ? '—' : formatMoney(Number(item.qty) * price)}</td></>}
              </tr>
            ))}
            {showValues && !missingPrice && (
              <tr className="font-semibold"><td colSpan={5}>{t('contracts:assignment.total')}</td><td data-testid="letter-total">{formatMoney(total)}</td></tr>
            )}
          </tbody>
        </table>
      </PrintDocument>
    </>
  )
}
