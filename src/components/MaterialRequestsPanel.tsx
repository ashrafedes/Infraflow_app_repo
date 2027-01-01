import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { FileText, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, Modal } from '@/components/ui'
import { formatDate, formatNumber } from '@/lib/utils'
import type { MaterialRequest, MaterialRequestItem, Supplier, Warehouse, WorkOrder, WorkOrderBOQ } from '@/types'

const CAN_MANAGE = new Set(['company_admin', 'project_manager', 'project_control'])
const CAN_CONFIRM = new Set(['company_admin', 'project_manager', 'project_control', 'warehouse_man'])

interface RequestRow extends MaterialRequest {
  items: (MaterialRequestItem & { item_number?: string; short_description?: string; uom?: string })[]
}

const statusBadge: Record<string, string> = {
  pending: 'badge-yellow',
  collected: 'badge-green',
  cancelled: 'badge-gray',
}

/**
 * Material requests (طلبات صرف) of a WO: create from the WO material BOQ
 * (capped at the remaining quantity), print the warehouse letter, and
 * confirm collection — which records the ISSUE movement.
 */
export function MaterialRequestsPanel({ workOrder, refresh, onChanged }: { workOrder: WorkOrder; refresh?: number; onChanged?: () => void }) {
  const { t } = useTranslation(['workOrders', 'common'])
  const { profile } = useAuth()
  const canManage = CAN_MANAGE.has(profile?.role ?? '')
  const canConfirm = CAN_CONFIRM.has(profile?.role ?? '')

  const [requests, setRequests] = useState<RequestRow[]>([])
  const [boq, setBoq] = useState<(WorkOrderBOQ & { item_number?: string; short_description?: string; uom?: string })[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [modalOpen, setModalOpen] = useState(false)
  const [sourceType, setSourceType] = useState<'warehouse' | 'supplier_direct'>('warehouse')
  const [warehouseId, setWarehouseId] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [reqs, boqData, wh, sup] = await Promise.all([
      supabase.from('material_requests')
        .select('*, warehouses(name), suppliers(name)')
        .eq('work_order_id', workOrder.id).order('created_at', { ascending: false }).limit(200),
      supabase.from('work_order_boq')
        .select('*, materials!inner(item_number, short_description, uom)')
        .eq('work_order_id', workOrder.id).limit(500),
      supabase.from('warehouses').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('suppliers').select('*').eq('is_active', true).order('name').limit(500),
    ])
    const err = reqs.error ?? boqData.error
    if (err) { setError(err.message); return }
    const reqIds = ((reqs.data ?? []) as { id: string }[]).map((r) => r.id)
    const items = reqIds.length > 0
      ? await supabase.from('material_request_items')
          .select('*, materials!inner(item_number, short_description, uom)')
          .in('material_request_id', reqIds).limit(2000)
      : { data: [], error: null }
    if (items.error) { setError(items.error.message); return }
    const itemsByReq = new Map<string, RequestRow['items']>()
    ;((items.data ?? []) as any[]).forEach((i) => {
      const row = { ...i, ...i.materials }
      const list = itemsByReq.get(i.material_request_id) ?? []
      list.push(row)
      itemsByReq.set(i.material_request_id, list)
    })
    setRequests(((reqs.data ?? []) as any[]).map((r) => ({
      ...r,
      warehouse_name: r.warehouses?.name,
      supplier_name: r.suppliers?.name,
      items: itemsByReq.get(r.id) ?? [],
    })))
    setBoq(((boqData.data ?? []) as any[]).map((b) => ({ ...b, ...b.materials })))
    setWarehouses((wh.data ?? []) as Warehouse[])
    setSuppliers((sup.data ?? []) as Supplier[])
  }, [workOrder.id])

  useEffect(() => { load() }, [load, refresh])

  // Quantity already committed on non-cancelled requests, per material
  const requestedByMaterial = useMemo(() => {
    const m = new Map<string, number>()
    requests.filter((r) => r.status !== 'cancelled').forEach((r) =>
      r.items.forEach((i) => m.set(i.material_id, (m.get(i.material_id) ?? 0) + Number(i.qty))))
    return m
  }, [requests])

  const remaining = (materialId: string, planned: number) =>
    planned - (requestedByMaterial.get(materialId) ?? 0)

  const run = async (action: PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(null)
    const { error: err } = await action
    if (err) setError(err.message)
    setBusy(false)
    await load()
    onChanged?.()
    return !err
  }

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    const items = boq
      .map((b) => ({ material_id: b.material_id, qty: Number(qtys[b.material_id] ?? 0) }))
      .filter((i) => i.qty > 0)
    if (items.length === 0) { setError(t('workOrders:requests.emptyItems')); return }
    const bad = boq.find((b) => {
      const q = Number(qtys[b.material_id] ?? 0)
      return q > remaining(b.material_id, Number(b.planned_quantity))
    })
    if (bad) { setError(t('workOrders:requests.exceedsRemaining')); return }
    const ok = await run(supabase.rpc('create_material_request', {
      p_work_order_id: workOrder.id,
      p_source_type: sourceType,
      p_warehouse_id: sourceType === 'warehouse' ? warehouseId : null,
      p_supplier_id: sourceType === 'supplier_direct' ? supplierId : null,
      p_items: items,
    }))
    if (ok) { setModalOpen(false); setQtys({}); setWarehouseId(''); setSupplierId('') }
  }

  const confirm = (r: RequestRow) => run(supabase.rpc('confirm_material_request', { p_request_id: r.id }))
  const cancel = (r: RequestRow) => run(supabase.rpc('cancel_material_request', { p_request_id: r.id }))

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">{t('workOrders:requests.title')}</h3>
        {canManage && workOrder.contractor_id && (
          <button onClick={() => setModalOpen(true)} className="btn btn-primary btn-sm">
            <Plus className="h-4 w-4" /> {t('workOrders:requests.new')}
          </button>
        )}
      </div>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}

      {requests.length === 0 ? (
        <p className="py-2 text-sm text-gray-500">{t('workOrders:requests.empty')}</p>
      ) : (
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('workOrders:requests.number')}</th>
                <th>{t('workOrders:requests.source')}</th>
                <th>{t('workOrders:requests.items')}</th>
                <th>{t('common:labels.date')}</th>
                <th>{t('common:labels.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.request_number}</td>
                  <td>
                    {r.source_type === 'warehouse'
                      ? r.warehouse_name ?? '—'
                      : `${t('workOrders:requests.supplierDirect')} — ${r.supplier_name ?? '—'}`}
                  </td>
                  <td className="text-sm text-gray-600">
                    {r.items.map((i) => `${i.item_number ?? ''} × ${formatNumber(i.qty)}`).join(', ')}
                  </td>
                  <td>{formatDate(r.created_at)}</td>
                  <td><span className={`badge ${statusBadge[r.status]}`}>{t(`workOrders:requests.status.${r.status}`)}</span></td>
                  <td className="text-end">
                    <div className="flex items-center justify-end gap-2">
                      <Link to={`/material-requests/${r.id}/letter`} className="btn btn-secondary btn-sm" title={t('workOrders:requests.letter')}>
                        <FileText className="h-3.5 w-3.5" />
                      </Link>
                      {r.status === 'pending' && canConfirm && (
                        <button onClick={() => confirm(r)} disabled={busy} className="btn btn-primary btn-sm">
                          {t('workOrders:requests.confirm')}
                        </button>
                      )}
                      {r.status === 'pending' && canManage && (
                        <button onClick={() => cancel(r)} disabled={busy} className="btn btn-secondary btn-sm text-red-600">
                          {t('common:buttons.cancel')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('workOrders:requests.newTitle')} size="lg">
        <form onSubmit={create} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('workOrders:requests.sourceType')}</label>
              <select value={sourceType} onChange={(e) => setSourceType(e.target.value as 'warehouse' | 'supplier_direct')} className="input">
                <option value="warehouse">{t('workOrders:requests.fromWarehouse')}</option>
                <option value="supplier_direct">{t('workOrders:requests.supplierDirect')}</option>
              </select>
            </div>
            <div>
              {sourceType === 'warehouse' ? (
                <>
                  <label className="label">{t('common:labels.warehouse')}</label>
                  <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="input" required>
                    <option value="">{t('workOrders:requests.selectWarehouse')}</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </>
              ) : (
                <>
                  <label className="label">{t('common:labels.supplier')}</label>
                  <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="input" required>
                    <option value="">{t('workOrders:requests.selectSupplier')}</option>
                    {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </>
              )}
            </div>
          </div>

          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('workOrders:boq.itemNumber')}</th>
                  <th>{t('workOrders:boq.description')}</th>
                  <th>{t('workOrders:boq.uom')}</th>
                  <th className="!text-end">{t('workOrders:requests.planned')}</th>
                  <th className="!text-end">{t('workOrders:requests.remainingCol')}</th>
                  <th className="!text-end">{t('workOrders:requests.qty')}</th>
                </tr>
              </thead>
              <tbody>
                {boq.map((b) => (
                  <tr key={b.id}>
                    <td className="font-medium">{b.item_number}</td>
                    <td>{b.short_description}</td>
                    <td>{b.uom}</td>
                    <td className="text-end">{formatNumber(b.planned_quantity)}</td>
                    <td className="text-end">{formatNumber(remaining(b.material_id, Number(b.planned_quantity)))}</td>
                    <td className="text-end">
                      <input
                        type="number" min="0" step="any"
                        max={remaining(b.material_id, Number(b.planned_quantity))}
                        value={qtys[b.material_id] ?? ''}
                        onChange={(e) => setQtys({ ...qtys, [b.material_id]: e.target.value })}
                        className="input w-28 text-end"
                        aria-label={t('workOrders:requests.qty')}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {boq.length === 0 && <p className="p-4 text-sm text-gray-500">{t('workOrders:requests.noBoq')}</p>}
          </div>

          {error && <Alert type="error" message={error} />}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalOpen(false)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button type="submit" disabled={busy || boq.length === 0} className="btn btn-primary">{t('common:buttons.add')}</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
