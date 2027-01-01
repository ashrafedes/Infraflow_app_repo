import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, PanelLoading } from '@/components/ui'
import { formatMoney, formatNumber } from '@/lib/utils'
import type { Activity, WorkOrderItem } from '@/types'

interface WorkItemsPanelProps {
  workOrderId: string
  projectId: string
  onChange?: () => void | Promise<void>
}

/** Work items (بنود) of a WO, picked from the project BOQ and priced at its unified price. */
export function WorkItemsPanel({ workOrderId, projectId, onChange }: WorkItemsPanelProps) {
  const { t, i18n } = useTranslation(['workOrders', 'common'])
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'company_admin'
  const [items, setItems] = useState<WorkOrderItem[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [activityId, setActivityId] = useState('')
  const [qty, setQty] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [it, act] = await Promise.all([
      supabase.from('work_order_items').select('*').eq('work_order_id', workOrderId).limit(500),
      supabase.from('activities').select('*').eq('project_id', projectId).order('sequence').limit(500),
    ])
    const err = it.error ?? act.error
    if (err) { setError(err.message); setLoading(false); return }
    setItems((it.data ?? []) as WorkOrderItem[])
    setActivities((act.data ?? []) as Activity[])
    setLoading(false)
  }, [workOrderId, projectId])

  useEffect(() => {
    setItems([]); setActivityId(''); setQty(''); setError(null)
    load()
  }, [load])

  const itemName = (a?: Activity) => a ? (i18n.language === 'ar' && a.name_ar ? a.name_ar : a.name_en) : '—'
  const byId = new Map(activities.map((a) => [a.id, a]))
  const available = activities.filter((a) => a.is_active && !items.some((i) => i.activity_id === a.id))
  const total = items.reduce((sum, i) => sum + Number(i.qty) * Number(byId.get(i.activity_id)?.unit_price ?? 0), 0)

  const run = async (action: PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(null)
    let ok = false
    try {
      const { error: err } = await action
      if (err) setError(err.message)
      else ok = true
      await load()
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : t('workOrders:items.invalid'))
    } finally {
      setBusy(false)
    }
    if (ok) await onChange?.()
    return ok
  }

  const addItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activityId || !(Number(qty) > 0)) { setError(t('workOrders:items.invalid')); return }
    const ok = await run(supabase.from('work_order_items').insert({
      work_order_id: workOrderId, project_id: projectId, activity_id: activityId, qty: Number(qty),
    }))
    if (ok) { setActivityId(''); setQty('') }
  }

  const updateQty = (item: WorkOrderItem, input: HTMLInputElement) => {
    const value = Number(input.value)
    if (value === Number(item.qty)) return
    if (!(value > 0)) { input.value = String(item.qty); setError(t('workOrders:items.invalid')); return }
    // Apply locally first so the row total and WO value recalculate immediately.
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, qty: value } : x)))
    run(supabase.from('work_order_items').update({ qty: value }).eq('id', item.id))
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('workOrders:items.title')}</h3>
        <div className="text-sm">
          <span className="text-gray-500">{t('workOrders:items.total')}: </span>
          <span className="text-lg font-semibold" data-testid="wo-total">{formatMoney(total)}</span>
        </div>
      </div>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}

      {loading ? (
        <PanelLoading />
      ) : items.length === 0 ? (
        <p className="py-3 text-sm text-gray-500">{t('workOrders:items.empty')}</p>
      ) : (
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common:labels.code')}</th>
                <th>{t('workOrders:items.item')}</th>
                <th>{t('workOrders:boq.uom')}</th>
                <th className="!text-end">{t('workOrders:items.qty')}</th>
                <th className="!text-end">{t('workOrders:items.unitPrice')}</th>
                <th className="!text-end">{t('workOrders:items.value')}</th>
                {isAdmin && <th />}
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const a = byId.get(i.activity_id)
                return (
                  <tr key={i.id}>
                    <td className="font-medium">{a?.code ?? '—'}</td>
                    <td>{itemName(a)}</td>
                    <td>{a?.uom ?? '—'}</td>
                    <td className="text-end">
                      {isAdmin ? (
                        <input
                          key={i.qty} type="number" min="0" step="any" defaultValue={i.qty}
                          aria-label={t('workOrders:items.qty')} className="input w-28 text-end"
                          onBlur={(e) => updateQty(i, e.currentTarget)}
                          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        />
                      ) : formatNumber(i.qty)}
                    </td>
                    <td className="text-end">{formatMoney(a?.unit_price ?? 0)}</td>
                    <td className="text-end font-medium">{formatMoney(Number(i.qty) * Number(a?.unit_price ?? 0))}</td>
                    {isAdmin && (
                      <td className="text-end">
                        <button
                          type="button" disabled={busy} title={t('common:buttons.delete')} aria-label={t('common:buttons.delete')}
                          onClick={() => run(supabase.from('work_order_items').delete().eq('id', i.id))}
                          className="text-gray-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {isAdmin && (
        <form onSubmit={addItem} className="mt-3 flex flex-wrap items-end gap-2">
          <select value={activityId} onChange={(e) => setActivityId(e.target.value)} className="input min-w-48 flex-1" aria-label={t('workOrders:items.item')}>
            <option value="">{t('workOrders:items.select')}</option>
            {available.map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {itemName(a)} ({formatMoney(a.unit_price)}/{a.uom})</option>
            ))}
          </select>
          <input type="number" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={t('workOrders:items.qty')} className="input w-32" />
          <button type="submit" disabled={busy} className="btn btn-primary"><Plus className="h-4 w-4" /> {t('workOrders:items.add')}</button>
        </form>
      )}
    </div>
  )
}
