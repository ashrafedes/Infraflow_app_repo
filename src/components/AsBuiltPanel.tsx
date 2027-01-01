import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Send, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, PanelLoading } from '@/components/ui'
import { cn, formatDate, formatMoney } from '@/lib/utils'
import { normalizeWoStatus } from '@/lib/workOrderStatus'
import type { Activity, AsBuilt, AsBuiltStatus, WorkOrder, WorkOrderItem } from '@/types'

const EDIT_ROLES = ['company_admin', 'project_manager', 'project_control']

interface Row {
  activity: Activity
  woQty: number
  executed: number
  asBuiltId: string | null
  asBuiltQty: number
}

/**
 * As-Built (الأز بلت) — executed BOQ per work order, submitted to the client.
 * Draft → Submitted → Client Approved / rejected back to draft.
 * Quantities default from the site's recorded daily progress.
 */
export function AsBuiltPanel({ workOrder, refresh, onChanged }: { workOrder: WorkOrder; refresh?: number; onChanged: () => void | Promise<void> }) {
  const { t, i18n } = useTranslation(['workOrders', 'common'])
  const { profile } = useAuth()
  const canEdit = EDIT_ROLES.includes(profile?.role ?? '')
  const [asBuilt, setAsBuilt] = useState<AsBuilt | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [approver, setApprover] = useState('')
  const [approvalDate, setApprovalDate] = useState(new Date().toISOString().slice(0, 10))
  const [rejectReason, setRejectReason] = useState('')
  const [rejectOpen, setRejectOpen] = useState(false)

  const status = normalizeWoStatus(workOrder.status)
  // The As-Built section exists on every assigned WO — lines default from
  // recorded progress and become billable once the WO reaches handover.
  const visible = !!workOrder.contract_id && status !== 'cancelled' && status !== 'unassigned'

  const fetchAll = async () => {
    setLoading(true)
    const [ab, items, acts, progress] = await Promise.all([
      supabase.from('as_builts').select('*').eq('work_order_id', workOrder.id).maybeSingle(),
      supabase.from('as_built_items').select('*').eq('work_order_id', workOrder.id),
      supabase.from('activities').select('*').eq('project_id', workOrder.project_id).order('sequence').limit(500),
      supabase.from('progress_entries').select('activity_id, qty_done').eq('project_id', workOrder.project_id)
        .or(workOrder.link_code
          ? `work_order_id.eq.${workOrder.id},link_code.eq.${workOrder.link_code}`
          : `work_order_id.eq.${workOrder.id}`)
        .limit(5000),
    ])
    const woItems = await supabase.from('work_order_items').select('*').eq('work_order_id', workOrder.id).limit(500)
    const actById = new Map(((acts.data ?? []) as Activity[]).map((a) => [a.id, a]))
    const doneByAct = new Map<string, number>()
    for (const e of (progress.data ?? []) as { activity_id: string; qty_done: number }[]) {
      doneByAct.set(e.activity_id, (doneByAct.get(e.activity_id) ?? 0) + Number(e.qty_done))
    }
    const savedByAct = new Map(((items.data ?? []) as { id: string; activity_id: string; qty: number }[]).map((i) => [i.activity_id, i]))
    const actIds = new Set([
      ...((woItems.data ?? []) as WorkOrderItem[]).map((i) => i.activity_id),
      ...savedByAct.keys(),
      ...doneByAct.keys(),
    ])
    const woQtyByAct = new Map(((woItems.data ?? []) as WorkOrderItem[]).map((i) => [i.activity_id, Number(i.qty)]))
    setAsBuilt((ab.data ?? null) as AsBuilt | null)
    setRows(
      [...actIds].map((id) => ({
        activity: actById.get(id) ?? ({ id, code: '—', name_en: '—', name_ar: '—', uom: '', target_qty: 0, unit_price: 0 } as Activity),
        woQty: woQtyByAct.get(id) ?? 0,
        executed: doneByAct.get(id) ?? 0,
        asBuiltId: savedByAct.get(id)?.id ?? null,
        asBuiltQty: savedByAct.get(id) ? Number(savedByAct.get(id)!.qty) : (doneByAct.get(id) ?? woQtyByAct.get(id) ?? 0),
      })).sort((a, b) => (a.activity.sequence ?? 0) - (b.activity.sequence ?? 0)),
    )
    setLoading(false)
  }

  useEffect(() => { if (visible) fetchAll() }, [workOrder.id, workOrder.status, refresh])

  const total = useMemo(() => rows.reduce((s, r) => s + r.asBuiltQty * Number(r.activity.unit_price ?? 0), 0), [rows])
  const itemName = (a: Activity) => (i18n.language === 'ar' ? a.name_ar || a.name_en : a.name_en || a.name_ar)
  const st: AsBuiltStatus = asBuilt?.status ?? 'draft'
  const editable = canEdit && st === 'draft'

  const call = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true); setError(null)
    const { error: err } = await supabase.rpc(fn, args)
    setBusy(false)
    if (err) { setError(err.message); return false }
    await fetchAll(); await onChanged()
    return true
  }

  const save = () =>
    call('save_as_built', {
      p_work_order_id: workOrder.id,
      p_items: rows.filter((r) => r.asBuiltQty > 0).map((r) => ({ activity_id: r.activity.id, qty: r.asBuiltQty })),
    })

  // submit_as_built validates the SAVED items — persist the displayed
  // (pre-filled from progress) draft first so the first Submit click works.
  const submit = async () => {
    if (await save()) await call('submit_as_built', { p_work_order_id: workOrder.id })
  }

  const decide = (approved: boolean) =>
    call('decide_as_built', {
      p_work_order_id: workOrder.id,
      p_approved: approved,
      p_approver: approved ? approver : null,
      p_date: approved ? approvalDate : null,
      p_reason: approved ? null : rejectReason,
    }).then((ok) => { if (ok) setRejectOpen(false) })

  if (!visible) return null

  const badge = {
    draft: 'badge-yellow',
    submitted: 'badge-blue',
    approved: 'badge-green',
  }[st]

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{t('workOrders:asBuilt.title')}</h3>
        {!loading && (
          <div className="flex items-center gap-3">
            <span className={cn('badge', badge)}>{t(`workOrders:asBuilt.status.${st}`)}</span>
            <span className="text-sm font-medium">{formatMoney(total)}</span>
          </div>
        )}
      </div>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}
      {asBuilt?.rejection_reason && st === 'draft' && (
        <div className="mb-3"><Alert type="info" message={t('workOrders:asBuilt.rejectedByClient', { reason: asBuilt.rejection_reason })} /></div>
      )}
      {!loading && st === 'approved' && (
        <p className="mb-3 text-sm text-green-700">
          {t('workOrders:asBuilt.approvedBy', { approver: asBuilt?.client_approver, date: formatDate(asBuilt?.client_approval_date) })}
        </p>
      )}
      {loading ? <PanelLoading /> : (
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common:labels.code')}</th>
                <th>{t('workOrders:items.item')}</th>
                <th>{t('workOrders:boq.uom')}</th>
                <th className="!text-end">{t('workOrders:asBuilt.designed')}</th>
                <th className="!text-end">{t('workOrders:asBuilt.executed')}</th>
                <th className="!text-end">{t('workOrders:asBuilt.qty')}</th>
                <th className="!text-end">{t('workOrders:items.unitPrice')}</th>
                <th className="!text-end">{t('workOrders:items.value')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.activity.id}>
                  <td className="font-medium">{r.activity.code}</td>
                  <td>{itemName(r.activity)}</td>
                  <td>{r.activity.uom}</td>
                  <td className="text-end text-gray-500">{r.woQty.toLocaleString()}</td>
                  <td className="text-end text-gray-500">{r.executed.toLocaleString()}</td>
                  <td className="text-end">
                    {editable ? (
                      <input
                        type="number" min="0" step="any" defaultValue={r.asBuiltQty}
                        aria-label={`${t('workOrders:asBuilt.qty')} ${r.activity.code}`}
                        className="input w-28 text-end"
                        onBlur={(e) => {
                          const v = Number(e.target.value)
                          if (v >= 0 && v !== r.asBuiltQty) {
                            setRows((prev) => prev.map((x) => x.activity.id === r.activity.id ? { ...x, asBuiltQty: v } : x))
                          }
                        }}
                      />
                    ) : <span className="font-medium">{r.asBuiltQty.toLocaleString()}</span>}
                  </td>
                  <td className="text-end">{formatMoney(r.activity.unit_price ?? 0)}</td>
                  <td className="text-end font-medium">{formatMoney(r.asBuiltQty * Number(r.activity.unit_price ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && !loading && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {st === 'draft' && rows.length > 0 && (
            <>
              <button onClick={save} disabled={busy} className="btn btn-secondary">{t('workOrders:asBuilt.saveDraft')}</button>
              <button onClick={submit} disabled={busy} className="btn btn-primary"><Send className="h-4 w-4" /> {t('workOrders:asBuilt.submitToClient')}</button>
            </>
          )}
          {st === 'submitted' && (
            <>
              <input value={approver} onChange={(e) => setApprover(e.target.value)} placeholder={t('workOrders:asBuilt.approver')} className="input w-48" />
              <input type="date" value={approvalDate} onChange={(e) => setApprovalDate(e.target.value)} className="input w-40" aria-label={t('workOrders:asBuilt.approvalDate')} />
              <button onClick={() => decide(true)} disabled={busy || !approver.trim() || !approvalDate} className="btn btn-primary"><CheckCircle2 className="h-4 w-4" /> {t('workOrders:asBuilt.clientApproved')}</button>
              {!rejectOpen ? (
                <button onClick={() => setRejectOpen(true)} className="btn btn-secondary"><XCircle className="h-4 w-4" /> {t('workOrders:asBuilt.clientRejected')}</button>
              ) : (
                <>
                  <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder={t('workOrders:asBuilt.rejectReason')} className="input w-64" />
                  <button onClick={() => decide(false)} disabled={busy || !rejectReason.trim()} className="btn btn-danger">{t('workOrders:asBuilt.confirmRejection')}</button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
