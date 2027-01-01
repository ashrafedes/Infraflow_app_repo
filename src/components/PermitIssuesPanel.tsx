import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, PanelLoading } from '@/components/ui'
import { AttachmentList } from '@/components/AttachmentList'
import { formatDate } from '@/lib/utils'
import type { PermitIssue, PermitIssueType } from '@/types'

const ISSUE_TYPES: PermitIssueType[] = ['new', 'extension', 'completion', 'clearance']
const CAN_EDIT = new Set(['company_admin', 'project_manager'])

const emptyForm = {
  issue_type: 'extension' as PermitIssueType,
  issue_number: '', issue_date: '', expiry_date: '', authority: '', notes: '',
}

/** The permit's issue chain (إصدارات): new → extensions → completion → clearance. */
export function PermitIssuesPanel({ permitId, onChanged }: { permitId: string; onChanged?: (issues: PermitIssue[]) => void }) {
  const { t } = useTranslation(['permits', 'common'])
  const { profile } = useAuth()
  const canEdit = CAN_EDIT.has(profile?.role ?? '')
  const [issues, setIssues] = useState<PermitIssue[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Keep the callback in a ref so a changing parent identity doesn't reload-loop
  const onChangedRef = useRef(onChanged)
  useEffect(() => { onChangedRef.current = onChanged })

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('permit_issues').select('*').eq('permit_id', permitId).order('created_at').limit(200)
    if (err) setError(err.message)
    else {
      const list = (data ?? []) as PermitIssue[]
      setIssues(list)
      onChangedRef.current?.(list)
    }
    setLoading(false)
  }, [permitId])

  useEffect(() => { setIssues([]); setError(null); load() }, [load])

  const addIssue = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const { data, error: err } = await supabase.from('permit_issues').insert({
        permit_id: permitId,
        issue_type: form.issue_type,
        issue_number: form.issue_number.trim() || null,
        issue_date: form.issue_date || null,
        expiry_date: form.expiry_date || null,
        authority: form.authority.trim() || null,
        notes: form.notes.trim() || null,
      }).select().single()
      if (err || !data) {
        setError(err?.message ?? t('permits:issues.saveFailed'))
        return
      }
      setForm(emptyForm)
      // Append the returned row immediately so the chain re-renders in the
      // same view even before the refetch lands, then sync with the server.
      const inserted = data as PermitIssue
      setIssues((prev) => [...prev, inserted])
      onChangedRef.current?.([...issues, inserted])
      await load()
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : t('permits:issues.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const removeIssue = async (id: string) => {
    setBusy(true); setError(null)
    const { error: err } = await supabase.from('permit_issues').delete().eq('id', id)
    setBusy(false)
    if (err) setError(err.message)
    else load()
  }

  return (
    <div className="card p-6">
      <h3 className="font-semibold mb-3">{t('permits:issues.title')}</h3>
      {error && <div className="mb-3"><Alert type="error" message={error} /></div>}

      {loading ? (
        <PanelLoading />
      ) : issues.length === 0 ? (
        <p className="py-2 text-sm text-gray-500">{t('permits:issues.empty')}</p>
      ) : (
        <div className="space-y-3">
          {issues.map((issue) => (
            <div key={issue.id} className="rounded-lg border border-gray-200 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm">
                  <span className="font-medium">{t(`permits:issues.types.${issue.issue_type}`)}</span>
                  {issue.issue_number && <span className="text-gray-500"> — {issue.issue_number}</span>}
                  <div className="mt-1 text-xs text-gray-500">
                    {[
                      issue.issue_date && `${t('permits:fields.issueDate')}: ${formatDate(issue.issue_date)}`,
                      issue.expiry_date && `${t('permits:fields.expiryDate')}: ${formatDate(issue.expiry_date)}`,
                      issue.authority,
                    ].filter(Boolean).join(' · ')}
                  </div>
                  {issue.notes && <div className="mt-1 text-xs text-gray-500">{issue.notes}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOpenId(openId === issue.id ? null : issue.id)}
                    className="text-xs text-brand-600 hover:underline"
                  >
                    {t('permits:issues.attachments')}
                  </button>
                  {canEdit && (
                    <button type="button" disabled={busy} onClick={() => removeIssue(issue.id)}
                      className="text-gray-400 hover:text-red-600" title={t('common:buttons.delete')}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              {openId === issue.id && (
                <div className="mt-3 border-t border-gray-100 pt-3">
                  <AttachmentList entityType="permit_issue" entityId={issue.id} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {canEdit && (
        <form onSubmit={addIssue} className="mt-4 space-y-3 border-t border-gray-100 pt-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">{t('permits:issues.type')}</label>
              <select value={form.issue_type} onChange={(e) => setForm({ ...form, issue_type: e.target.value as PermitIssueType })} className="input">
                {ISSUE_TYPES.map((it) => <option key={it} value={it}>{t(`permits:issues.types.${it}`)}</option>)}
              </select>
            </div>
            <div>
              <label className="label">{t('permits:issues.number')}</label>
              <input type="text" value={form.issue_number} onChange={(e) => setForm({ ...form, issue_number: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('permits:fields.issueDate')}</label>
              <input type="date" value={form.issue_date} onChange={(e) => setForm({ ...form, issue_date: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('permits:fields.expiryDate')}</label>
              <input type="date" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('permits:fields.authority')}</label>
              <input type="text" value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">{t('common:labels.notes')}</label>
              <input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="input" />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
              <Plus className="h-4 w-4" /> {t('permits:issues.add')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
