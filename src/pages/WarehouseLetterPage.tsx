import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Alert, LoadingSpinner } from '@/components/ui'
import { PrintDocument } from '@/components/PrintDocument'
import { formatDate, formatNumber } from '@/lib/utils'
import type { MaterialRequest, MaterialRequestItem, WorkOrder } from '@/types'

interface LetterItem extends MaterialRequestItem {
  item_number?: string
  short_description?: string
  uom?: string
}

interface LetterData {
  request: MaterialRequest
  wo: WorkOrder
  items: LetterItem[]
  company: { name: string }
}

/** Warehouse Letter (كتاب المستودع) — the collection document for a material request. */
export function WarehouseLetterPage() {
  const { t } = useTranslation(['workOrders', 'common'])
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<LetterData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      const req = await supabase.from('material_requests')
        .select('*, warehouses(name), suppliers(name)').eq('id', id!).single()
      if (req.error) { setError(req.error.message); return }
      const { warehouses, suppliers, ...request } = req.data as any
      const [items, wo, company] = await Promise.all([
        supabase.from('material_request_items')
          .select('*, materials!inner(item_number, short_description, uom)')
          .eq('material_request_id', request.id).limit(500),
        supabase.from('work_orders')
          .select('*, projects(code, name), work_locations(name), contractors(name)')
          .eq('id', request.work_order_id).single(),
        supabase.from('companies').select('name').eq('id', request.company_id).single(),
      ])
      const err = items.error ?? wo.error ?? company.error
      if (err) { setError(err.message); return }
      const { projects, work_locations, contractors, ...woRow } = wo.data as any
      setData({
        request: {
          ...request,
          warehouse_name: warehouses?.name,
          supplier_name: suppliers?.name,
        } as MaterialRequest,
        wo: {
          ...woRow,
          project_code: projects?.code, project_name: projects?.name,
          work_location_name: work_locations?.name, contractor_name: contractors?.name,
        } as WorkOrder,
        items: ((items.data ?? []) as any[]).map((i) => ({ ...i, ...i.materials })),
        company: company.data!,
      })
    }
    load()
  }, [id])

  if (error) return <Alert type="error" message={error} />
  if (!data) return <LoadingSpinner />

  const { request, wo, items, company } = data
  const sourceLabel = request.source_type === 'warehouse'
    ? request.warehouse_name ?? '—'
    : `${t('workOrders:requests.supplierDirect')} — ${request.supplier_name ?? '—'}`

  return (
    <PrintDocument
      backTo="/work-orders"
      company={company.name}
      title={t('workOrders:requests.letterTitle')}
      facts={[
        [t('workOrders:requests.number'), request.request_number],
        [t('common:labels.date'), formatDate(request.created_at)],
        [t('common:labels.contractor'), wo.contractor_name ?? '—'],
        [t('workOrders:detail.woNumber'), wo.work_order_number],
        [t('common:labels.project'), `${wo.project_code ?? ''} — ${wo.project_name ?? ''}`],
        [t('common:labels.workLocation'), [wo.work_location_name, wo.link_code].filter(Boolean).join(' / ') || '—'],
        [t('workOrders:requests.source'), sourceLabel],
        [t('common:labels.status'), t(`workOrders:requests.status.${request.status}`)],
      ]}
      signatures={[company.name, wo.contractor_name ?? t('common:labels.contractor')]}
    >
      <p className="text-sm">{t('workOrders:requests.letterBody')}</p>
      <table className="table">
        <thead>
          <tr>
            <th>{t('common:labels.code')}</th>
            <th>{t('workOrders:boq.description')}</th>
            <th>{t('workOrders:boq.uom')}</th>
            <th className="!text-end">{t('workOrders:requests.qty')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className="font-medium">{item.item_number}</td>
              <td>{item.short_description}</td>
              <td>{item.uom}</td>
              <td className="text-end">{formatNumber(item.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </PrintDocument>
  )
}
