import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, Alert, EmptyState, Modal } from '@/components/ui'
import { AiCaptureModal } from '@/components/ai/AiCaptureModal'
import { DraftReviewModal } from '@/components/ai/DraftReviewModal'
import { getAiConfig, setAiConfig, type AiDraft } from '@/lib/ai'
import { Sparkles, Settings, Camera, Mic, ClipboardPaste } from 'lucide-react'
import { formatDate } from '@/lib/utils'

// ============================================================================
// DraftsInboxPage — "Pending Review" inbox for AI drafts (A2).
// Nothing reaches stock/progress until a human confirms a draft.
// ============================================================================

const statusBadge: Record<string, string> = {
  pending: 'badge-amber',
  attachment_only: 'badge-gray',
  confirmed: 'badge-green',
  rejected: 'badge-red',
}
const sourceIcon = { photo: Camera, voice: Mic, text: ClipboardPaste }

export function DraftsInboxPage() {
  const { t } = useTranslation(['ai', 'common'])
  const [drafts, setDrafts] = useState<AiDraft[]>([])
  const [loading, setLoading] = useState(true)
  const [captureOpen, setCaptureOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reviewing, setReviewing] = useState<AiDraft | null>(null)
  const [filter, setFilter] = useState<'open' | 'all'>('open')

  // AI provider settings (per-browser for now)
  const [cfg, setCfg] = useState(getAiConfig() ?? { endpoint: '', apiKey: '', model: '' })
  const aiConfigured = !!getAiConfig()

  const fetchDrafts = useCallback(async () => {
    let q = supabase.from('ai_drafts').select('*').order('created_at', { ascending: false }).limit(200)
    if (filter === 'open') q = q.in('status', ['pending', 'attachment_only'])
    const { data } = await q
    setDrafts((data ?? []) as AiDraft[])
    setLoading(false)
  }, [filter])

  useEffect(() => { fetchDrafts() }, [fetchDrafts])

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <PageHeader
        title={t('ai:inbox.title')}
        subtitle={t('ai:inbox.subtitle')}
        action={
          <div className="flex gap-2">
            <button onClick={() => setSettingsOpen(true)} className="btn btn-secondary">
              <Settings className="h-4 w-4" /> {t('ai:inbox.aiSettings')}
            </button>
            <button onClick={() => setCaptureOpen(true)} className="btn btn-primary">
              <Sparkles className="h-4 w-4" /> {t('ai:inbox.newCapture')}
            </button>
          </div>
        }
      />

      {!aiConfigured && <div className="mb-4"><Alert type="info" message={t('ai:inbox.noAiConfigured')} /></div>}

      <div className="mb-4 flex gap-2">
        <button onClick={() => setFilter('open')} className={filter === 'open' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}>{t('ai:inbox.openFilter')}</button>
        <button onClick={() => setFilter('all')} className={filter === 'all' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}>{t('ai:inbox.allFilter')}</button>
      </div>

      {drafts.length === 0 ? (
        <EmptyState
          message={t('ai:inbox.empty')}
          action={<button onClick={() => setCaptureOpen(true)} className="btn btn-primary"><Sparkles className="h-4 w-4" /> {t('ai:inbox.newCapture')}</button>}
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>{t('ai:inbox.columns.type')}</th>
                <th>{t('ai:inbox.columns.source')}</th>
                <th>{t('ai:inbox.columns.status')}</th>
                <th>{t('ai:inbox.columns.summary')}</th>
                <th>{t('ai:inbox.columns.model')}</th>
                <th>{t('ai:inbox.columns.captured')}</th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((d) => {
                const Icon = sourceIcon[d.source_kind] ?? Camera
                const nLines = d.payload?.lines?.length ?? 0
                return (
                  <tr key={d.id} className="cursor-pointer hover:bg-gray-50" onClick={() => setReviewing(d)}>
                    <td className="font-medium">{t(`ai:types.${d.draft_type}`)}</td>
                    <td><Icon className="h-4 w-4 text-gray-400" /></td>
                    <td><span className={`badge ${statusBadge[d.status]}`}>{t(`ai:status.${d.status}`)}</span></td>
                    <td className="text-gray-500">{d.status === 'attachment_only' ? t('ai:inbox.manualEntry') : t('ai:inbox.lineCount', { count: nLines })}</td>
                    <td className="text-xs text-gray-400">{d.model ?? '—'}{d.cost_usd != null ? ` ($${d.cost_usd})` : ''}</td>
                    <td className="text-gray-500">{formatDate(d.created_at)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <AiCaptureModal open={captureOpen} onClose={() => setCaptureOpen(false)} onCreated={fetchDrafts} />
      <DraftReviewModal draft={reviewing} onClose={() => setReviewing(null)} onDone={fetchDrafts} />

      {/* AI provider settings */}
      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title={t('ai:settings.title')}>
        <div className="space-y-4">
          <Alert type="info" message={t('ai:settings.note')} />
          <div>
            <label className="label">{t('ai:settings.endpoint')}</label>
            <input className="input font-mono text-sm" dir="ltr" placeholder="https://api.openai.com/v1/chat/completions" value={cfg.endpoint} onChange={(e) => setCfg({ ...cfg, endpoint: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('ai:settings.apiKey')}</label>
            <input type="password" className="input font-mono text-sm" dir="ltr" placeholder="sk-…" value={cfg.apiKey} onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('ai:settings.model')}</label>
            <input className="input font-mono text-sm" dir="ltr" placeholder="gpt-4o-mini" value={cfg.model} onChange={(e) => setCfg({ ...cfg, model: e.target.value })} />
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => { setAiConfig(null); setCfg({ endpoint: '', apiKey: '', model: '' }); setSettingsOpen(false) }} className="btn btn-secondary">{t('ai:settings.clear')}</button>
            <button onClick={() => { setAiConfig(cfg); setSettingsOpen(false) }} className="btn btn-primary">{t('common:buttons.save')}</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
