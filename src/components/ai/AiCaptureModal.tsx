import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Modal, Alert } from '@/components/ui'
import { Camera, Mic, ClipboardPaste, Sparkles, Upload } from 'lucide-react'
import { extractDraft, emptyPayload, uploadCapture, getAiConfig, type DraftType, type SourceKind } from '@/lib/ai'
import { cn } from '@/lib/utils'

// ============================================================================
// AiCaptureModal — photo / voice / pasted-text → AI draft.
// Never hard-fails: when extraction is unavailable the draft is saved as
// 'attachment_only' for manual review.
// ============================================================================

export function AiCaptureModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated?: () => void
}) {
  const { t } = useTranslation(['common', 'ai'])
  const { profile, user } = useAuth()
  const fileRef = useRef<HTMLInputElement>(null)

  const [draftType, setDraftType] = useState<DraftType>('receipt')
  const [source, setSource] = useState<SourceKind>('photo')
  const [file, setFile] = useState<File | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const aiConfigured = !!getAiConfig()

  const create = async () => {
    setError(null)
    if (source === 'text' && !text.trim()) { setError(t('ai:capture.pasteRequired')); return }
    if (source !== 'text' && !file) { setError(t('ai:capture.fileRequired')); return }
    setBusy(true)

    // 1. Create the draft row first so we have an id for the attachment path.
    const { data: draft, error: insErr } = await supabase
      .from('ai_drafts')
      .insert({
        company_id: profile!.company_id,
        draft_type: draftType,
        source_kind: source,
        status: 'pending',
        payload: emptyPayload(),
        transcript: source === 'text' ? text.trim() : null,
        captured_by: user!.id,
      })
      .select('id')
      .single()
    if (insErr || !draft) { setBusy(false); setError(insErr?.message ?? t('ai:capture.failed')); return }

    // 2. Attachment (never blocks the draft)
    let attachmentPath: string | null = null
    if (file) {
      attachmentPath = await uploadCapture(profile!.company_id, draft.id, file)
      if (attachmentPath) {
        await supabase.from('ai_drafts').update({ attachment_path: attachmentPath }).eq('id', draft.id)
      }
    }

    // 3. Extraction — optional; failure just leaves an attachment_only draft.
    let status: 'pending' | 'attachment_only' = 'pending'
    if (aiConfigured) {
      let imageBase64: string | undefined
      if (file && file.type.startsWith('image/')) {
        imageBase64 = await fileToBase64(file)
      }
      const result = await extractDraft({
        draftType,
        text: source === 'text' ? text.trim() : undefined,
        imageBase64,
        mimeType: file?.type,
      })
      if (result) {
        await supabase.from('ai_drafts').update({
          payload: result.payload,
          transcript: result.transcript,
          model: result.model,
          cost_usd: result.cost_usd,
        }).eq('id', draft.id)
      } else {
        status = 'attachment_only'
      }
    } else {
      status = 'attachment_only'
    }
    if (status === 'attachment_only') {
      await supabase.from('ai_drafts').update({ status }).eq('id', draft.id)
    }

    setBusy(false)
    setFile(null); setText('')
    onCreated?.()
    onClose()
  }

  const accept = source === 'voice' ? 'audio/*' : 'image/*'

  return (
    <Modal open={open} onClose={onClose} title={t('ai:capture.title')} size="lg">
      <div className="space-y-4">
        {error && <Alert type="error" message={error} />}

        {/* Draft type */}
        <div>
          <label className="label">{t('ai:capture.type')}</label>
          <div className="grid grid-cols-3 gap-2">
            {(['receipt', 'progress', 'movement'] as DraftType[]).map((dt) => (
              <button
                key={dt}
                onClick={() => setDraftType(dt)}
                className={cn('rounded-lg border px-3 py-2 text-sm', draftType === dt ? 'border-brand-500 bg-brand-50 font-medium text-brand-700' : 'border-gray-200 text-gray-600')}
              >
                {t(`ai:types.${dt}`)}
              </button>
            ))}
          </div>
        </div>

        {/* Source */}
        <div>
          <label className="label">{t('ai:capture.source')}</label>
          <div className="grid grid-cols-3 gap-2">
            <button onClick={() => setSource('photo')} className={cn('flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm', source === 'photo' ? 'border-brand-500 bg-brand-50 font-medium text-brand-700' : 'border-gray-200 text-gray-600')}>
              <Camera className="h-4 w-4" /> {t('ai:sources.photo')}
            </button>
            <button onClick={() => setSource('voice')} className={cn('flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm', source === 'voice' ? 'border-brand-500 bg-brand-50 font-medium text-brand-700' : 'border-gray-200 text-gray-600')}>
              <Mic className="h-4 w-4" /> {t('ai:sources.voice')}
            </button>
            <button onClick={() => setSource('text')} className={cn('flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm', source === 'text' ? 'border-brand-500 bg-brand-50 font-medium text-brand-700' : 'border-gray-200 text-gray-600')}>
              <ClipboardPaste className="h-4 w-4" /> {t('ai:sources.text')}
            </button>
          </div>
        </div>

        {/* Input */}
        {source === 'text' ? (
          <div>
            <label className="label">{t('ai:capture.pasteText')}</label>
            <textarea
              className="input min-h-28"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('ai:capture.pastePlaceholder')}
            />
          </div>
        ) : (
          <div>
            <label className="label">{source === 'voice' ? t('ai:capture.voiceFile') : t('ai:capture.photoFile')}</label>
            <button onClick={() => fileRef.current?.click()} className="btn btn-secondary w-full">
              <Upload className="h-4 w-4" /> {file ? file.name : t('ai:capture.chooseFile')}
            </button>
            <input ref={fileRef} type="file" accept={accept} capture={source === 'photo' ? 'environment' : undefined} className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
        )}

        {!aiConfigured && (
          <Alert type="info" message={t('ai:capture.noAiNotice')} />
        )}

        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
          <button onClick={create} disabled={busy} className="btn btn-primary">
            <Sparkles className="h-4 w-4" /> {busy ? t('common:buttons.pleaseWait') : t('ai:capture.createDraft')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = reject
    r.readAsDataURL(file)
  })
}
