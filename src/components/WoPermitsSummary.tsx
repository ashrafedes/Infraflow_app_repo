import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { chainBadgeClass, permitChainStatus } from '@/lib/permitChain'
import type { Permit, PermitIssue } from '@/types'

/** The WO's permits: count + derived state of each (its issue chain wins). */
export function WoPermitsSummary({ workOrderId, refresh }: { workOrderId: string; refresh?: number }) {
  const { t } = useTranslation(['workOrders', 'permits'])
  const [permits, setPermits] = useState<Permit[]>([])
  const [issuesByPermit, setIssuesByPermit] = useState<Map<string, PermitIssue[]>>(new Map())

  const load = useCallback(async () => {
    const p = await supabase.from('permits').select('*').eq('work_order_id', workOrderId).eq('is_active', true).limit(200)
    const list = (p.data ?? []) as Permit[]
    setPermits(list)
    if (list.length === 0) { setIssuesByPermit(new Map()); return }
    const { data } = await supabase.from('permit_issues').select('*').in('permit_id', list.map((x) => x.id)).limit(1000)
    const m = new Map<string, PermitIssue[]>()
    ;((data ?? []) as PermitIssue[]).forEach((i) => {
      const l = m.get(i.permit_id) ?? []
      l.push(i)
      m.set(i.permit_id, l)
    })
    setIssuesByPermit(m)
  }, [workOrderId])

  useEffect(() => { load() }, [load, refresh])

  if (permits.length === 0) return null

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">{t('workOrders:permitsSummary.title', { count: permits.length })}</h3>
        <Link to="/permits" className="text-sm text-brand-600 hover:underline">{t('workOrders:permitsSummary.viewAll')}</Link>
      </div>
      <ul className="divide-y divide-gray-100">
        {permits.map((p) => {
          const status = permitChainStatus(p, issuesByPermit.get(p.id) ?? [])
          return (
            <li key={p.id} className="flex items-center justify-between py-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium">{p.permit_number}</span>
                <span className="text-gray-500"> — {t(`permits:types.${p.permit_type}`)}</span>
              </div>
              <span className={`badge text-xs ${chainBadgeClass(status)}`}>{t(`permits:status.${status}`)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
