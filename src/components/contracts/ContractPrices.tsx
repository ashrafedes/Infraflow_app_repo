import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Save } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Alert } from '@/components/ui'
import { formatMoney } from '@/lib/utils'
import type { Activity, Project } from '@/types'

/** Model A price list: the subcontractor's own unit price per project BOQ item. */
export function ContractPrices({ contractId, readOnly }: { contractId: string; readOnly: boolean }) {
  const { t, i18n } = useTranslation(['contracts', 'common'])
  const [projects, setProjects] = useState<Pick<Project, 'id' | 'code' | 'name'>[]>([])
  const [projectId, setProjectId] = useState('')
  const [activities, setActivities] = useState<Activity[]>([])
  const [saved, setSaved] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  useEffect(() => {
    Promise.all([
      supabase.from('projects').select('id, code, name').order('name').limit(500),
      supabase.from('contract_prices').select('activity_id, unit_price').eq('contract_id', contractId).limit(5000),
    ]).then(([p, c]) => {
      const err = p.error ?? c.error
      if (err) setMessage({ type: 'error', text: err.message })
      const map = Object.fromEntries((c.data ?? []).map((r) => [r.activity_id, String(r.unit_price)]))
      setProjects(p.data ?? []); setSaved(map); setDraft(map)
      setProjectId(p.data?.[0]?.id ?? '')
    })
  }, [contractId])

  useEffect(() => {
    if (!projectId) return
    let current = true
    supabase.from('activities').select('*').eq('project_id', projectId).order('sequence').limit(500).then(({ data, error }) => {
      if (!current) return
      if (error) setMessage({ type: 'error', text: error.message })
      setActivities((data ?? []) as Activity[])
    })
    return () => { current = false }
  }, [projectId])

  const keys = new Set([...Object.keys(saved), ...Object.keys(draft)])
  const changed = [...keys].filter((k) => (draft[k] ?? '') !== (saved[k] ?? ''))

  const save = async () => {
    const upserts = changed.filter((k) => (draft[k] ?? '') !== '')
    const removals = changed.filter((k) => (draft[k] ?? '') === '')
    if (upserts.some((k) => !(Number(draft[k]) >= 0))) { setMessage({ type: 'error', text: t('contracts:errors.price') }); return }
    setBusy(true)
    const results = await Promise.all([
      upserts.length ? supabase.from('contract_prices').upsert(
        upserts.map((k) => ({ contract_id: contractId, activity_id: k, unit_price: Number(draft[k]) })),
        { onConflict: 'contract_id,activity_id' }) : null,
      removals.length ? supabase.from('contract_prices').delete().eq('contract_id', contractId).in('activity_id', removals) : null,
    ])
    setBusy(false)
    const err = results.find((r) => r?.error)?.error
    if (err) { setMessage({ type: 'error', text: err.message }); return }
    setSaved(draft)
    setMessage({ type: 'success', text: t('common:messages.saved') })
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{t('contracts:prices.title')}</h3>
        <div className="flex items-center gap-2">
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input w-56" aria-label={t('common:labels.project')}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
          </select>
          {!readOnly && <button onClick={save} disabled={busy || changed.length === 0} className="btn btn-primary"><Save className="h-4 w-4" /> {t('common:buttons.save')}</button>}
        </div>
      </div>
      {message && <div className="mb-3"><Alert type={message.type} message={message.text} /></div>}
      {activities.length === 0 ? <p className="text-sm text-gray-500">{t('contracts:prices.empty')}</p> : (
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common:labels.code')}</th>
                <th>{t('contracts:prices.item')}</th>
                <th>{t('common:labels.uom')}</th>
                <th className="!text-end">{t('contracts:prices.client')}</th>
                <th className="!text-end">{t('contracts:prices.contractor')}</th>
              </tr>
            </thead>
            <tbody>
              {activities.map((a) => (
                <tr key={a.id}>
                  <td className="font-medium">{a.code}</td>
                  <td>{i18n.language === 'ar' && a.name_ar ? a.name_ar : a.name_en}</td>
                  <td>{a.uom}</td>
                  <td className="text-end">{formatMoney(Number(a.unit_price))}</td>
                  <td className="text-end">
                    {readOnly ? (draft[a.id] ? formatMoney(Number(draft[a.id])) : '—') : (
                      <input
                        type="number" min="0" step="any" value={draft[a.id] ?? ''}
                        onChange={(e) => setDraft((d) => ({ ...d, [a.id]: e.target.value }))}
                        aria-label={`${t('contracts:prices.contractor')} ${a.code}`} className="input w-32 text-end"
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
