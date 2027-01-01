import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Alert, LoadingSpinner } from '@/components/ui'
import { PrintDocument } from '@/components/PrintDocument'
import { formatNumber } from '@/lib/utils'
import type { WorkOrder } from '@/types'

interface MatRow {
  work_order_id: string
  wo_number: string
  material_id: string
  item_number: string
  description: string
  uom: string
  requested: number
  issued: number
  consumed: number
  returned: number
  onHand: number
}

/**
 * Contractor Material Statement (رصيد مواد المقاول) — per WO per material:
 * Requested / Actually Issued / Consumed / Returned / On Hand with contractor.
 */
export function ContractorMaterialStatementPage() {
  const { t } = useTranslation(['workOrders', 'common', 'masterData'])
  const { id } = useParams<{ id: string }>()
  const [rows, setRows] = useState<MatRow[]>([])
  const [contractorName, setContractorName] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      const con = await supabase.from('contractors').select('*').eq('id', id!).single()
      if (con.error) { setError(con.error.message); return }
      const contractor = con.data as { id: string; name: string; company_id: string }
      setContractorName(contractor.name)

      const [wos, reqs, moves, mats, company] = await Promise.all([
        supabase.from('work_orders').select('id, work_order_number').eq('contractor_id', contractor.id).limit(1000),
        supabase.from('material_requests').select('id, work_order_id, status').eq('company_id', contractor.company_id).limit(2000),
        supabase.from('material_movement_lines')
          .select('material_id, quantity, material_movements!inner(movement_type, destination_work_order_id, source_work_order_id)')
          .limit(20000),
        supabase.from('materials').select('*').limit(2000),
        supabase.from('companies').select('name').eq('id', contractor.company_id).single(),
      ])
      const err = wos.error ?? reqs.error ?? moves.error ?? mats.error ?? company.error
      if (err) { setError(err.message); return }
      setCompanyName(company.data!.name)

      const woList = (wos.data ?? []) as Pick<WorkOrder, 'id' | 'work_order_number'>[]
      const woById = new Map(woList.map((w) => [w.id, w.work_order_number]))
      const matById = new Map(((mats.data ?? []) as { id: string; item_number: string; short_description: string; uom: string }[]).map((m) => [m.id, m]))

      const cell = new Map<string, MatRow>()
      const row = (woId: string, materialId: string): MatRow => {
        const key = `${woId}:${materialId}`
        let r = cell.get(key)
        if (!r) {
          const m = matById.get(materialId)
          r = {
            work_order_id: woId, wo_number: woById.get(woId) ?? '—', material_id: materialId,
            item_number: m?.item_number ?? '—', description: m?.short_description ?? '—', uom: m?.uom ?? '',
            requested: 0, issued: 0, consumed: 0, returned: 0, onHand: 0,
          }
          cell.set(key, r)
        }
        return r
      }

      // Requested quantities (non-cancelled requests on this contractor's WOs)
      const reqIds = ((reqs.data ?? []) as { id: string; work_order_id: string; status: string }[])
        .filter((r) => r.status !== 'cancelled' && woById.has(r.work_order_id))
      const reqMeta = new Map(reqIds.map((r) => [r.id, r.work_order_id]))
      if (reqIds.length > 0) {
        const { data: items, error: itErr } = await supabase
          .from('material_request_items').select('material_request_id, material_id, qty')
          .in('material_request_id', [...reqMeta.keys()]).limit(10000)
        if (itErr) { setError(itErr.message); return }
        ;((items ?? []) as { material_request_id: string; material_id: string; qty: number }[]).forEach((i) => {
          row(reqMeta.get(i.material_request_id)!, i.material_id).requested += Number(i.qty)
        })
      }

      // Issued / consumed / returned from movements on this contractor's WOs
      ;((moves.data ?? []) as any[]).forEach((l) => {
        const m = Array.isArray(l.material_movements) ? l.material_movements[0] : l.material_movements
        if (!m) return
        if (m.movement_type === 'ISSUE' && m.destination_work_order_id && woById.has(m.destination_work_order_id)) {
          row(m.destination_work_order_id, l.material_id).issued += Number(l.quantity)
        } else if (m.movement_type === 'USAGE' && m.source_work_order_id && woById.has(m.source_work_order_id)) {
          row(m.source_work_order_id, l.material_id).consumed += Number(l.quantity)
        } else if (m.movement_type === 'RETURN' && m.source_work_order_id && woById.has(m.source_work_order_id)) {
          row(m.source_work_order_id, l.material_id).returned += Number(l.quantity)
        }
      })

      const list = [...cell.values()]
      list.forEach((r) => { r.onHand = r.issued - r.consumed - r.returned })
      list.sort((a, b) => a.wo_number.localeCompare(b.wo_number) || a.item_number.localeCompare(b.item_number))
      setRows(list)
      setLoading(false)
    }
    load()
  }, [id])

  if (loading) return <LoadingSpinner />
  if (error) return <Alert type="error" message={error} />

  const tot = (k: 'requested' | 'issued' | 'consumed' | 'returned' | 'onHand') => rows.reduce((s, r) => s + r[k], 0)

  return (
    <PrintDocument
      backTo="/contractors"
      company={companyName}
      title={t('workOrders:requests.contractorStatement')}
      facts={[
        [t('common:labels.contractor'), contractorName],
        [t('workOrders:requests.issued'), formatNumber(tot('issued'))],
        [t('workOrders:requests.consumed'), formatNumber(tot('consumed'))],
        [t('workOrders:requests.onHand'), formatNumber(tot('onHand'))],
      ]}
      signatures={[companyName, contractorName]}
    >
      <table className="table">
        <thead>
          <tr>
            <th>{t('workOrders:detail.woNumber')}</th>
            <th>{t('workOrders:boq.itemNumber')}</th>
            <th>{t('workOrders:boq.description')}</th>
            <th>{t('workOrders:boq.uom')}</th>
            <th className="!text-end">{t('workOrders:requests.requested')}</th>
            <th className="!text-end">{t('workOrders:requests.issued')}</th>
            <th className="!text-end">{t('workOrders:requests.consumed')}</th>
            <th className="!text-end">{t('workOrders:requests.returned')}</th>
            <th className="!text-end">{t('workOrders:requests.onHand')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={9} className="py-8 text-center text-sm text-gray-400">{t('workOrders:requests.noMaterials')}</td></tr>
          ) : rows.map((r) => (
            <tr key={`${r.work_order_id}:${r.material_id}`}>
              <td className="font-medium">{r.wo_number}</td>
              <td className="font-mono text-sm">{r.item_number}</td>
              <td>{r.description}</td>
              <td className="text-sm text-gray-500">{r.uom}</td>
              <td className="text-end">{formatNumber(r.requested)}</td>
              <td className="text-end">{formatNumber(r.issued)}</td>
              <td className="text-end">{formatNumber(r.consumed)}</td>
              <td className="text-end">{formatNumber(r.returned)}</td>
              <td className="text-end font-semibold">{formatNumber(r.onHand)}</td>
            </tr>
          ))}
          {rows.length > 0 && (
            <tr className="font-semibold">
              <td colSpan={4}>{t('workOrders:billing.total')}</td>
              <td className="text-end">{formatNumber(tot('requested'))}</td>
              <td className="text-end">{formatNumber(tot('issued'))}</td>
              <td className="text-end">{formatNumber(tot('consumed'))}</td>
              <td className="text-end">{formatNumber(tot('returned'))}</td>
              <td className="text-end">{formatNumber(tot('onHand'))}</td>
            </tr>
          )}
        </tbody>
      </table>
    </PrintDocument>
  )
}
