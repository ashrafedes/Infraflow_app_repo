import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Alert, LoadingSpinner } from '@/components/ui'
import { PrintDocument } from '@/components/PrintDocument'
import { formatDate, formatNumber } from '@/lib/utils'
import type { MaterialRequest, WorkOrder } from '@/types'

interface VoucherLine {
  id: string
  material_id: string
  qty: number
  item_number?: string
  short_description?: string
  uom?: string
}

interface VoucherData {
  disb: {
    id: string
    disbursement_number: string
    issued_at: string
    notes: string | null
    issuer_name: string | null
  }
  request: MaterialRequest
  wo: WorkOrder
  lines: VoucherLine[]
  company: { name: string }
}

/** Actual-issue voucher (إذن صرف) — the printed DIS-… disbursement document. */
export function DisbursementVoucherPage() {
  const { t } = useTranslation(['workOrders', 'common'])
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<VoucherData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      const d = await supabase.from('material_disbursements').select('*').eq('id', id!).single()
      if (d.error) { setError(d.error.message); return }
      const disb = d.data as any
      const [lines, req, issuer] = await Promise.all([
        supabase.from('material_disbursement_lines')
          .select('*, materials!inner(item_number, short_description, uom)')
          .eq('disbursement_id', disb.id).limit(500),
        supabase.from('material_requests')
          .select('*, warehouses(name), suppliers(name)').eq('id', disb.material_request_id).single(),
        disb.issued_by
          ? supabase.from('user_profiles').select('full_name').eq('id', disb.issued_by).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ])
      if (lines.error || req.error || issuer.error) { setError((lines.error ?? req.error ?? issuer.error)!.message); return }
      const { warehouses, suppliers, ...request } = req.data as any
      const [wo, company] = await Promise.all([
        supabase.from('work_orders')
          .select('*, projects(code, name), work_locations(name), contractors(name)')
          .eq('id', request.work_order_id).single(),
        supabase.from('companies').select('name').eq('id', disb.company_id).single(),
      ])
      if (wo.error || company.error) { setError((wo.error ?? company.error)!.message); return }
      const { projects, work_locations, contractors, ...woRow } = wo.data as any
      setData({
        disb: { ...disb, issuer_name: issuer.data?.full_name ?? null },
        request: { ...request, warehouse_name: warehouses?.name, supplier_name: suppliers?.name } as MaterialRequest,
        wo: {
          ...woRow, project_code: projects?.code, project_name: projects?.name,
          work_location_name: work_locations?.name, contractor_name: contractors?.name,
        } as WorkOrder,
        lines: ((lines.data ?? []) as any[]).map((l) => ({ ...l, ...l.materials })),
        company: company.data!,
      })
    }
    load()
  }, [id])

  if (error) return <Alert type="error" message={error} />
  if (!data) return <LoadingSpinner />

  const { disb, request, wo, lines, company } = data
  const sourceLabel = request.source_type === 'warehouse'
    ? (request as any).warehouse_name ?? '—'
    : `${t('workOrders:requests.supplierDirect')} — ${(request as any).supplier_name ?? '—'}`

  return (
    <PrintDocument
      backTo="/work-orders"
      company={company.name}
      title={t('workOrders:requests.voucherTitle')}
      facts={[
        [t('workOrders:requests.disbNumber'), disb.disbursement_number],
        [t('common:labels.date'), formatDate(disb.issued_at)],
        [t('workOrders:requests.number'), request.request_number],
        [t('common:labels.contractor'), wo.contractor_name ?? '—'],
        [t('workOrders:detail.woNumber'), wo.work_order_number],
        [t('common:labels.project'), `${wo.project_code ?? ''} — ${wo.project_name ?? ''}`],
        [t('workOrders:requests.source'), sourceLabel],
        [t('workOrders:requests.issuedBy'), disb.issuer_name ?? '—'],
      ]}
      signatures={[company.name, wo.contractor_name ?? t('common:labels.contractor')]}
    >
      <p className="text-sm">{t('workOrders:requests.voucherBody')}</p>
      <table className="table">
        <thead>
          <tr>
            <th>{t('common:labels.code')}</th>
            <th>{t('workOrders:boq.description')}</th>
            <th>{t('workOrders:boq.uom')}</th>
            <th className="!text-end">{t('workOrders:requests.actualQty')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td className="font-medium">{l.item_number}</td>
              <td>{l.short_description}</td>
              <td>{l.uom}</td>
              <td className="text-end">{formatNumber(l.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {disb.notes && <p className="mt-3 text-sm text-gray-600">{t('common:labels.notes')}: {disb.notes}</p>}
    </PrintDocument>
  )
}
