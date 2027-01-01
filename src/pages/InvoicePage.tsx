import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Alert, LoadingSpinner } from '@/components/ui'
import { PrintDocument } from '@/components/PrintDocument'
import { formatDate, formatMoney, formatNumber } from '@/lib/utils'
import type { Activity, Invoice, InvoiceItem, WorkOrder } from '@/types'

interface BillData {
  invoice: Invoice
  lines: { item: InvoiceItem; activity: Activity }[]
  wo: WorkOrder
  company: { name: string }
}

/** The client bill document — As-Built quantities x project unified prices. */
export function InvoicePage() {
  const { t, i18n } = useTranslation(['workOrders', 'common'])
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<BillData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      const inv = await supabase.from('invoices').select('*').eq('id', id!).single()
      if (inv.error) { setError(inv.error.message); return }
      const invoice = inv.data as Invoice
      const [items, wo, company] = await Promise.all([
        supabase.from('invoice_items').select('*').eq('invoice_id', invoice.id).limit(500),
        supabase.from('work_orders')
          .select('*, projects(code, name, client), work_locations(name)')
          .eq('id', invoice.work_order_id).single(),
        supabase.from('companies').select('name').eq('id', invoice.company_id).single(),
      ])
      const err = items.error ?? wo.error ?? company.error
      if (err) { setError(err.message); return }
      const acts = await supabase.from('activities').select('*').eq('project_id', (wo.data as any).project_id).limit(500)
      if (acts.error) { setError(acts.error.message); return }
      const byId = new Map((acts.data as Activity[]).map((a) => [a.id, a]))
      const { projects, work_locations, ...woRow } = wo.data as any
      setData({
        invoice,
        lines: (items.data as InvoiceItem[])
          .map((item) => ({ item, activity: byId.get(item.activity_id)! }))
          .sort((a, b) => (a.activity?.sequence ?? 0) - (b.activity?.sequence ?? 0)),
        wo: {
          ...woRow,
          project_code: projects?.code, project_name: projects?.name, client: projects?.client,
          work_location_name: work_locations?.name,
        } as WorkOrder & { client?: string },
        company: company.data!,
      })
    }
    load()
  }, [id])

  if (error) return <Alert type="error" message={error} />
  if (!data) return <LoadingSpinner />

  const { invoice, lines, wo, company } = data
  const client = (wo as WorkOrder & { client?: string }).client

  return (
    <PrintDocument
      backTo="/work-orders"
      company={company.name}
      title={t('workOrders:billing.billTitle')}
      facts={[
        [t('workOrders:billing.number'), invoice.invoice_number],
        [t('common:labels.date'), formatDate(invoice.issued_at)],
        [t('common:labels.client'), client ?? '—'],
        [t('common:labels.project'), `${wo.project_code ?? ''} — ${wo.project_name ?? ''}`],
        [t('workOrders:detail.woNumber'), wo.work_order_number],
        [t('workOrders:detail.operationNumber'), wo.operation_number ?? '—'],
        [t('common:labels.workLocation'), [wo.work_location_name, wo.link_code].filter(Boolean).join(' / ') || '—'],
        [t('common:labels.status'), t(`workOrders:billing.status.${invoice.status}`)],
      ]}
      signatures={[company.name, client ?? t('common:labels.client')]}
    >
      <table className="table">
        <thead>
          <tr>
            <th>{t('common:labels.code')}</th>
            <th>{t('workOrders:items.item')}</th>
            <th>{t('common:labels.uom')}</th>
            <th className="!text-end">{t('workOrders:items.qty')}</th>
            <th className="!text-end">{t('workOrders:items.unitPrice')}</th>
            <th className="!text-end">{t('workOrders:items.value')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ item, activity }) => (
            <tr key={item.id}>
              <td className="font-medium">{activity?.code ?? '—'}</td>
              <td>{i18n.language === 'ar' && activity?.name_ar ? activity.name_ar : activity?.name_en ?? '—'}</td>
              <td>{activity?.uom ?? '—'}</td>
              <td className="text-end">{formatNumber(item.qty)}</td>
              <td className="text-end">{formatMoney(item.unit_price)}</td>
              <td className="text-end">{formatMoney(Number(item.qty) * Number(item.unit_price))}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td colSpan={5}>{t('workOrders:billing.total')}</td>
            <td className="text-end" data-testid="invoice-total">{formatMoney(invoice.total)}</td>
          </tr>
        </tbody>
      </table>
    </PrintDocument>
  )
}
