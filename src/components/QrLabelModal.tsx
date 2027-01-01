import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import QRCode from 'qrcode'
import { Modal } from '@/components/ui'
import { Printer } from 'lucide-react'
import type { Material } from '@/types'

// ============================================================================
// QrLabelModal — printable QR label for a material (item_number + name).
// ============================================================================

export function QrLabelModal({
  material,
  onClose,
}: {
  material: Material | null
  onClose: () => void
}) {
  const { t } = useTranslation('common')
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!material || !canvasRef.current) return
    QRCode.toCanvas(canvasRef.current, material.item_number, { width: 200, margin: 1 })
  }, [material])

  const print = () => {
    if (!material || !canvasRef.current) return
    const dataUrl = canvasRef.current.toDataURL('image/png')
    const win = window.open('', '_blank', 'width=400,height=400')
    if (!win) return
    win.document.write(`<!doctype html><html><head><title>${material.item_number}</title>
      <style>body{font-family:monospace;text-align:center;margin:0;padding:16px}img{width:200px}p{margin:4px 0;font-size:14px}.num{font-size:18px;font-weight:bold}</style>
      </head><body>
      <img src="${dataUrl}" alt="${material.item_number}"/>
      <p class="num">${material.item_number}</p>
      <p>${material.short_description.replace(/</g, '&lt;')}</p>
      <script>window.onload=()=>{window.print();window.onafterprint=()=>window.close()}</script>
      </body></html>`)
    win.document.close()
  }

  return (
    <Modal open={!!material} onClose={onClose} title={t('scan.qrLabel')} size="sm">
      {material && (
        <div className="flex flex-col items-center gap-3">
          <canvas ref={canvasRef} className="rounded-lg border border-gray-200" />
          <div className="text-center">
            <p className="font-mono text-lg font-bold">{material.item_number}</p>
            <p className="text-sm text-gray-600">{material.short_description}</p>
          </div>
          <button onClick={print} className="btn btn-primary">
            <Printer className="h-4 w-4" /> {t('scan.printLabel')}
          </button>
        </div>
      )}
    </Modal>
  )
}
