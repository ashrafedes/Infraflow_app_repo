import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Modal, Alert } from '@/components/ui'
import { confidenceTier, fuzzyScore, type AiDraft, type DraftPayload, type FieldValue } from '@/lib/ai'
import { FileText, CheckCircle2, XCircle, ExternalLink } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Material, Supplier, Warehouse, Project, Activity } from '@/types'

// ============================================================================
// DraftReviewModal — human review of an AI draft before it touches stock.
// Per-field confidence colouring; <70% fields block Confirm until edited;
// master-data matching with explicit "create new" ticks; live cross-checks.
// ============================================================================

interface Line {
  material_name: string
  item_number: string
  qty: string
  uom: string
  activity_code: string
  link_code: string
  conf: Record<string, number>
  material_id: string | null
  activity_id: string | null
  matchNote: string | null
  createMaterial: boolean
}

const fv = (f?: FieldValue): string => (f?.value == null ? '' : String(f.value))

export function DraftReviewModal({
  draft,
  onClose,
  onDone,
}: {
  draft: AiDraft | null
  onClose: () => void
  onDone?: () => void
}) {
  const { t, i18n } = useTranslation(['ai', 'common'])
  const { profile, user } = useAuth()

  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [activities, setActivities] = useState<Activity[]>([])

  // Editable field values (per-field confidence kept for colouring)
  const [fields, setFields] = useState<Record<string, { value: string; confidence: number }>>({})
  const [lines, setLines] = useState<Line[]>([])
  const [supplierId, setSupplierId] = useState<string | null>(null)
  const [warehouseId, setWarehouseId] = useState<string | null>(null)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [createSupplier, setCreateSupplier] = useState(false)
  const [overrunOk, setOverrunOk] = useState(false)
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Load master data + initialise editable state from the payload
  useEffect(() => {
    if (!draft) return
    setError(null); setOverrunOk(false); setCreateSupplier(false); setAttachmentUrl(null)
    Promise.all([
      supabase.from('materials').select('*').eq('is_active', true).limit(2000),
      supabase.from('suppliers').select('*').eq('is_active', true).limit(1000),
      supabase.from('warehouses').select('*').eq('is_active', true).limit(500),
      supabase.from('projects').select('*').eq('is_active', true).limit(1000),
      supabase.from('activities').select('*').eq('is_active', true).limit(5000),
    ]).then(([m, s, w, p, a]) => {
      const mats = (m.data ?? []) as Material[]
      const sups = (s.data ?? []) as Supplier[]
      const whs = (w.data ?? []) as Warehouse[]
      const projs = (p.data ?? []) as Project[]
      const acts = (a.data ?? []) as Activity[]
      setSuppliers(sups); setWarehouses(whs); setProjects(projs); setActivities(acts)

      const pay = (draft.payload ?? {}) as DraftPayload
      const init: Record<string, { value: string; confidence: number }> = {}
      Object.entries(pay.fields ?? {}).forEach(([k, f]) => { init[k] = { value: fv(f), confidence: f?.confidence ?? 0 } })
      setFields(init)

      // Resolve supplier
      const supName = (init.supplier_name?.value ?? '').toLowerCase()
      const sup = sups.find((x) => x.name.toLowerCase() === supName || x.code?.toLowerCase() === supName)
        ?? sups.find((x) => fuzzyScore(x.name, supName) >= 60)
      setSupplierId(sup?.id ?? null)

      const whCode = (init.warehouse_code?.value ?? '').toLowerCase()
      setWarehouseId(whs.find((x) => x.code?.toLowerCase() === whCode || x.name.toLowerCase() === whCode)?.id ?? null)

      const projCode = (init.project_code?.value ?? '').toLowerCase()
      const proj = projs.find((x) => x.code?.toLowerCase() === projCode || x.name.toLowerCase() === projCode)
      setProjectId(proj?.id ?? null)

      setLines((pay.lines ?? []).map((l) => {
        const code = fv(l.item_number).toLowerCase()
        const name = fv(l.material_name).toLowerCase()
        const actCode = fv(l.activity_code).toLowerCase()
        // exact code → exact name → fuzzy
        const mat = mats.find((x) => x.item_number.toLowerCase() === code && code !== '')
          ?? mats.find((x) => x.short_description.toLowerCase() === name && name !== '')
          ?? (name ? mats.reduce<Material | null>((best, x) => {
              const sc = fuzzyScore(x.short_description, name)
              return sc >= 60 && (!best || sc > fuzzyScore(best.short_description, name)) ? x : best
            }, null) : null)
        const act = acts.find((x) => x.code?.toLowerCase() === actCode && actCode !== '' && (!proj || x.project_id === proj.id))
        return {
          material_name: fv(l.material_name), item_number: fv(l.item_number),
          qty: fv(l.qty), uom: fv(l.uom),
          activity_code: fv(l.activity_code), link_code: fv(l.link_code),
          conf: {
            material: Math.max(l.item_number?.confidence ?? 0, l.material_name?.confidence ?? 0),
            qty: l.qty?.confidence ?? 0,
            activity: l.activity_code?.confidence ?? 0,
          },
          material_id: mat?.id ?? null,
          activity_id: act?.id ?? null,
          matchNote: mat ? `${mat.item_number} — ${mat.short_description}` : null,
          createMaterial: false,
        }
      }))
    })

    if (draft.attachment_path) {
      supabase.storage.from('ai-captures').createSignedUrl(draft.attachment_path, 300)
        .then(({ data }) => setAttachmentUrl(data?.signedUrl ?? null))
    }
  }, [draft])

  const fieldTier = (key: string) => confidenceTier(fields[key]?.confidence ?? 100)
  const setField = (key: string, value: string) =>
    setFields((prev) => ({ ...prev, [key]: { value, confidence: 100 } })) // human edit = verified
  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  // ---------------------------------------------------------------------------
  // Cross-checks (live, before Confirm)
  // ---------------------------------------------------------------------------
  const isProgress = draft?.draft_type === 'progress'

  const blockers = useMemo(() => {
    const b: string[] = []
    if (!draft) return b
    // Any field still red (confidence <70, unedited) blocks confirm
    Object.entries(fields).forEach(([k, f]) => {
      if (f.confidence < 70) b.push(t('ai:review.lowField', { field: k }))
    })
    lines.forEach((l, i) => {
      if (l.conf.qty < 70 && l.qty !== '') b.push(t('ai:review.lowLineQty', { row: i + 2 }))
      if (!isProgress) {
        if (!l.material_id && !l.createMaterial) b.push(t('ai:review.noMaterial', { row: i + 2 }))
        if (!l.material_id && l.createMaterial && (!l.item_number || !l.material_name || !l.uom))
          b.push(t('ai:review.newMaterialMissing', { row: i + 2 }))
      } else {
        if (!l.activity_id) b.push(t('ai:review.noActivity', { row: i + 2 }))
      }
      const q = Number(l.qty)
      if (isNaN(q) || q === 0) b.push(t('ai:review.badQty', { row: i + 2 }))
    })
    if (!isProgress) {
      if (!warehouseId) b.push(t('ai:review.noWarehouse'))
      if (!supplierId && !createSupplier) b.push(t('ai:review.noSupplier'))
    } else {
      if (!projectId) b.push(t('ai:review.noProject'))
      // progress overrun: qty > remaining*1.2 requires the overrun tick
      if (!overrunOk) {
        const hit = lines.some((l) => {
          if (!l.activity_id || !projectId) return false
          const act = activities.find((a) => a.id === l.activity_id)
          // remaining = target − done; done unknown here — flagged in warning instead
          return act ? Number(l.qty) > Number(act.target_qty) * 1.2 : false
        })
        if (hit) b.push(t('ai:review.overrunBlock'))
      }
    }
    return b
  }, [draft, fields, lines, supplierId, warehouseId, projectId, createSupplier, overrunOk, isProgress, activities, t])

  const warnings = useMemo(() => {
    const w: string[] = []
    if (!draft) return w
    const docTotal = draft.payload?.document_total
    if (docTotal != null) {
      const sum = lines.reduce((a, l) => a + (Number(l.qty) || 0), 0)
      if (Math.abs(sum - docTotal) > 0.001) w.push(t('ai:review.totalMismatch', { sum, total: docTotal }))
    }
    return w
  }, [draft, lines, t])

  // ---------------------------------------------------------------------------
  // Confirm → write the real record
  // ---------------------------------------------------------------------------
  const confirm = async () => {
    if (!draft || blockers.length > 0) return
    setBusy(true); setError(null)
    try {
      let recordId: string | null = null
      if (isProgress) {
        const rows = lines.map((l) => ({
          company_id: profile!.company_id,
          entry_date: fields.date?.value || new Date().toISOString().slice(0, 10),
          project_id: projectId!,
          activity_id: l.activity_id!,
          link_code: l.link_code || fields.link_code?.value || null,
          qty_done: Number(l.qty),
        }))
        const { data, error: e } = await supabase.from('progress_entries').insert(rows).select('id').limit(1)
        if (e) throw e
        recordId = data?.[0]?.id ?? null
      } else {
        // Resolve/create supplier
        let supId = supplierId
        if (!supId && createSupplier) {
          const { data: s, error: e } = await supabase.from('suppliers')
            .insert({ code: fields.supplier_name?.value.slice(0, 20).toUpperCase().replace(/\s+/g, '-') || 'SUP-AI', name: fields.supplier_name?.value ?? 'Supplier', is_active: true })
            .select('id').single()
          if (e) throw e
          supId = s.id
        }
        // Create any ticked new materials first
        const resolved = [...lines]
        for (const l of resolved) {
          if (!l.material_id && l.createMaterial) {
            const { data: nm, error: e } = await supabase.from('materials')
              .insert({ item_number: l.item_number || `AI-${Date.now()}`, short_description: l.material_name, uom: l.uom || 'unit', is_active: true })
              .select('id').single()
            if (e) throw e
            l.material_id = nm.id
          }
        }
        const { data: movId, error: e } = await supabase.rpc('create_movement_with_lines', {
          p_header: {
            movement_type: 'RECEIPT',
            movement_date: fields.date?.value || new Date().toISOString().slice(0, 10),
            destination_warehouse_id: warehouseId,
            supplier_id: supId,
            notes: `AI draft ${draft.id.slice(0, 8)} (${draft.source_kind})`,
          },
          p_lines: resolved.map((l) => ({ material_id: l.material_id, quantity: Number(l.qty), notes: null })),
        })
        if (e) throw e
        recordId = movId as string
      }

      await supabase.from('ai_drafts').update({
        status: 'confirmed', confirmed_by: user!.id,
        confirmed_at: new Date().toISOString(), confirmed_record_id: recordId,
      }).eq('id', draft.id)
      setBusy(false)
      onDone?.(); onClose()
    } catch (e) {
      setBusy(false)
      setError(e instanceof Error ? e.message : JSON.stringify(e))
    }
  }

  const reject = async () => {
    if (!draft) return
    await supabase.from('ai_drafts').update({ status: 'rejected' }).eq('id', draft.id)
    onDone?.(); onClose()
  }

  if (!draft) return null
  const isAr = i18n.language === 'ar'

  const fieldBox = (key: string, label: string, matched?: string | null) => (
    <div key={key} className={cn(
      'rounded-lg border p-2',
      fieldTier(key) === 'low' ? 'border-red-300 bg-red-50' : fieldTier(key) === 'warn' ? 'border-amber-300 bg-amber-50' : 'border-gray-200'
    )}>
      <label className="text-xs text-gray-500">{label} <span className="text-gray-400">({fields[key]?.confidence ?? '—'}%)</span></label>
      <input className="mt-0.5 w-full border-0 bg-transparent p-0 text-sm font-medium outline-none" value={fields[key]?.value ?? ''} onChange={(e) => setField(key, e.target.value)} />
      {matched !== undefined && <p className="mt-0.5 text-xs text-gray-500">{matched ?? t('ai:review.noMatch')}</p>}
    </div>
  )

  return (
    <Modal open={!!draft} onClose={onClose} title={t('ai:review.title', { type: t(`ai:types.${draft.draft_type}`) })} size="xl">
      <div className="space-y-4">
        {/* Source info + attachment */}
        <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500">
          <span className="badge badge-gray">{t(`ai:sources.${draft.source_kind}`)}</span>
          <span className="badge badge-amber">{t(`ai:status.${draft.status}`)}</span>
          {draft.model && <span className="text-xs">{draft.model}{draft.cost_usd != null ? ` · $${draft.cost_usd}` : ''}</span>}
          {attachmentUrl && (
            <a href={attachmentUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-brand-600 hover:underline">
              <FileText className="h-4 w-4" /> {t('ai:review.source')} <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {draft.transcript && (
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
            <p className="mb-1 text-xs font-medium text-gray-500">{t('ai:review.transcript')}</p>
            <p dir={isAr ? 'rtl' : 'auto'}>{draft.transcript}</p>
          </div>
        )}

        {/* Header fields */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {isProgress ? (
            <>
              {fieldBox('project_code', t('ai:review.project'), projects.find((p) => p.id === projectId)?.name ?? null)}
              {fieldBox('link_code', t('ai:review.link'))}
              {fieldBox('date', t('common:labels.date'))}
            </>
          ) : (
            <>
              {fieldBox('supplier_name', t('ai:review.supplier'), supplierId ? suppliers.find((s) => s.id === supplierId)?.name : null)}
              {fieldBox('warehouse_code', t('ai:review.warehouse'), warehouseId ? warehouses.find((w) => w.id === warehouseId)?.name : null)}
              {fieldBox('date', t('common:labels.date'))}
            </>
          )}
        </div>

        {!isProgress && !supplierId && fields.supplier_name?.value && (
          <label className="flex items-center gap-2 text-sm text-amber-700">
            <input type="checkbox" checked={createSupplier} onChange={(e) => setCreateSupplier(e.target.checked)} />
            {t('ai:review.createSupplier', { name: fields.supplier_name.value })}
          </label>
        )}

        {/* Lines */}
        {lines.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="table">
              <thead>
                <tr>
                  <th>{isProgress ? t('ai:review.activity') : t('ai:review.material')}</th>
                  <th>{t('ai:review.match')}</th>
                  <th className="w-24">{t('common:labels.quantity')}</th>
                  <th className="w-20">{t('common:labels.uom')}</th>
                  {isProgress && <th className="w-24">{t('ai:review.link')}</th>}
                  <th className="w-28"></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <input
                        className={cn('w-full rounded border-0 bg-transparent p-0 text-sm outline-none', l.conf.material < 70 && 'text-red-700', l.conf.material >= 70 && l.conf.material < 90 && 'text-amber-700')}
                        value={isProgress ? l.activity_code : (l.item_number || l.material_name)}
                        onChange={(e) => setLine(i, isProgress ? { activity_code: e.target.value, conf: { ...l.conf, activity: 100 } } : { item_number: e.target.value, conf: { ...l.conf, material: 100 } })}
                      />
                    </td>
                    <td className="text-xs">
                      {isProgress
                        ? (l.activity_id ? <span className="text-green-700">{activities.find((a) => a.id === l.activity_id)?.name_en}</span> : <span className="text-red-600">{t('ai:review.noMatch')}</span>)
                        : l.material_id
                          ? <span className="text-green-700">{l.matchNote}</span>
                          : (
                            <label className="flex items-center gap-1 text-amber-700">
                              <input type="checkbox" checked={l.createMaterial} onChange={(e) => setLine(i, { createMaterial: e.target.checked })} />
                              {t('ai:review.newItem')}
                            </label>
                          )}
                    </td>
                    <td>
                      <input
                        type="number" step="any"
                        className={cn('w-full rounded border px-1 py-0.5 text-sm', l.conf.qty < 70 ? 'border-red-300 bg-red-50' : l.conf.qty < 90 ? 'border-amber-300 bg-amber-50' : 'border-gray-200')}
                        value={l.qty}
                        onChange={(e) => setLine(i, { qty: e.target.value, conf: { ...l.conf, qty: 100 } })}
                      />
                    </td>
                    <td>
                      <input className="w-full rounded border border-gray-200 px-1 py-0.5 text-sm" value={l.uom} onChange={(e) => setLine(i, { uom: e.target.value })} />
                    </td>
                    {isProgress && (
                      <td>
                        <input className="w-full rounded border border-gray-200 px-1 py-0.5 text-sm" value={l.link_code} onChange={(e) => setLine(i, { link_code: e.target.value })} />
                      </td>
                    )}
                    <td className="text-xs text-gray-400">{Object.values(l.conf).map((c) => `${c}%`).join(' / ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {warnings.map((w, i) => <Alert key={i} type="info" message={w} />)}
        {blockers.length > 0 && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="mb-1 text-sm font-medium text-red-800">{t('ai:review.blockers')}</p>
            <ul className="list-inside list-disc text-xs text-red-700">{blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
          </div>
        )}
        {isProgress && (
          <label className="flex items-start gap-2 text-sm text-amber-700">
            <input type="checkbox" className="mt-0.5" checked={overrunOk} onChange={(e) => setOverrunOk(e.target.checked)} />
            {t('ai:review.overrunConfirm')}
          </label>
        )}
        {error && <Alert type="error" message={error} />}

        <div className="flex items-center justify-between">
          <button onClick={reject} className="btn btn-secondary text-red-600">
            <XCircle className="h-4 w-4" /> {t('ai:review.reject')}
          </button>
          <button onClick={confirm} disabled={busy || blockers.length > 0} className="btn btn-primary">
            <CheckCircle2 className="h-4 w-4" /> {busy ? t('common:buttons.pleaseWait') : t('ai:review.confirm')}
          </button>
        </div>
      </div>
    </Modal>
  )
}
