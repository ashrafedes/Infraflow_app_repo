import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '@/components/ui'

/**
 * Fallback for browsers that block navigator.clipboard.readText():
 * the user pastes into a plain textarea (Ctrl+V works everywhere) and
 * the text is handed to onApply on click or on the textarea's paste event.
 */
export function PasteFallbackModal({
  open,
  title,
  hint,
  columns,
  applyLabel,
  onApply,
  onClose,
}: {
  open: boolean
  title: string
  hint: string
  // Expected column order shown above the input, e.g. "Item # | UOM | Qty"
  columns?: string
  applyLabel: string
  onApply: (text: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation('common')
  const [text, setText] = useState('')
  if (!open) return null
  return (
    <Modal open={open} onClose={onClose} title={title} size="md">
      <div className="space-y-3">
        <p className="text-sm text-gray-500">{hint}</p>
        {columns && (
          <p className="rounded-md bg-gray-50 px-3 py-2 font-mono text-xs text-gray-600">
            {t('common:import.expectedColumns', { columns })}
          </p>
        )}
        <textarea
          className="input h-40 w-full font-mono text-xs"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text') ?? ''
            if (pasted) {
              e.preventDefault()
              setText(pasted)
              onApply(pasted)
            }
          }}
        />
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!text.trim()}
            onClick={() => { onApply(text); setText('') }}
          >
            {applyLabel}
          </button>
        </div>
      </div>
    </Modal>
  )
}
