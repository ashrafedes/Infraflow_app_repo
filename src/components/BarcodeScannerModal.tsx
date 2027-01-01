import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Alert } from '@/components/ui'
import { ScanLine } from 'lucide-react'

// ============================================================================
// BarcodeScannerModal — camera-based barcode/QR scanning using the native
// BarcodeDetector API (Chrome/Edge/Android). Falls back gracefully when the
// API or camera is unavailable — the typed/USB-scanner input still works.
// ============================================================================

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike
  }
}

export function BarcodeScannerModal({
  open,
  onClose,
  onScan,
}: {
  open: boolean
  onClose: () => void
  onScan: (value: string) => void
}) {
  const { t } = useTranslation('common')
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)

    if (!window.BarcodeDetector) {
      setError(t('scan.notSupported'))
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t('scan.noCamera'))
      return
    }

    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false
    const detector = new window.BarcodeDetector({
      formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'data_matrix'],
    })

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        if (stopped) { s.getTracks().forEach((tr) => tr.stop()); return }
        stream = s
        const video = videoRef.current
        if (!video) return
        video.srcObject = s
        video.play()
        setScanning(true)

        const tick = async () => {
          if (stopped || !video) return
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            try {
              const codes = await detector.detect(video)
              if (codes.length > 0 && codes[0].rawValue) {
                onScan(codes[0].rawValue)
                onClose()
                return
              }
            } catch { /* detection error — keep scanning */ }
          }
          raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
      })
      .catch(() => setError(t('scan.permissionDenied')))

    return () => {
      stopped = true
      setScanning(false)
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((tr) => tr.stop())
    }
  }, [open, onScan, onClose, t])

  return (
    <Modal open={open} onClose={onClose} title={t('scan.title')} size="sm">
      {error ? (
        <Alert type="info" message={error} />
      ) : (
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-lg bg-black">
            <video ref={videoRef} className="h-64 w-full object-cover" muted playsInline />
            {scanning && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="h-32 w-48 rounded-lg border-2 border-brand-500" />
              </div>
            )}
          </div>
          <p className="flex items-center gap-2 text-sm text-gray-500">
            <ScanLine className="h-4 w-4" /> {t('scan.hint')}
          </p>
        </div>
      )}
    </Modal>
  )
}
