import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Modal, Alert } from '@/components/ui'
import { parseCSV, rowsToObjects, downloadCSV } from '@/lib/csv'
import { Upload, Download, FileSpreadsheet, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

// ============================================================================
// BulkImportModal — template download → CSV upload → validated preview →
// confirm posts only valid rows → downloadable error report.
// Entities: materials | receipts | progress | boq (boq needs workOrderId)
// ============================================================================

export type ImportEntity = 'materials' | 'receipts' | 'progress' | 'boq'

interface ParsedRow {
  idx: number
  raw: Record<string, string>
  errors: string[]
  warnings: string[]
  record: Record<string, unknown> | null
  excluded: boolean
}

interface Ctx {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  materials: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  categories: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  warehouses: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  suppliers: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  projects: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  activities: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  contractors: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  boqMaterialIds: Set<string>
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function BulkImportModal({
  open,
  onClose,
  entity,
  workOrderId,
  onDone,
}: {
  open: boolean
  onClose: () => void
  entity: ImportEntity
  workOrderId?: string
  onDone?: () => void
}) {
  const { t } = useTranslation(['common', 'movements', 'progress'])
  const { profile } = useAuth()
  const fileRef = useRef<HTMLInputElement>(null)

  const [ctx, setCtx] = useState<Ctx | null>(null)
  const [rows, setRows] = useState<ParsedRow[] | null>(null)
  const [fileName, setFileName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [importProjectId, setImportProjectId] = useState('')

  const spec = useMemo(() => buildSpec(entity, workOrderId), [entity, workOrderId])

  // Fetch lookups for validation
  useEffect(() => {
    if (!open) return
    setRows(null); setResult(null); setError(null); setFileName(''); setImportProjectId('')
    const fetchTable = (table: string, select: string, extra?: (q: any) => any) => {
      let q = supabase.from(table).select(select)
      if (extra) q = extra(q)
      return q.limit(5000).then((r: any) => (r.data ?? []) as any[])
    }
    Promise.all([
      fetchTable('materials', 'id,item_number,uom'),
      entity === 'materials' ? fetchTable('material_categories', 'id,name') : Promise.resolve([]),
      entity === 'receipts' ? fetchTable('warehouses', 'id,code,name', (q) => q.eq('is_active', true)) : Promise.resolve([]),
      entity === 'receipts' ? fetchTable('suppliers', 'id,code,name', (q) => q.eq('is_active', true)) : Promise.resolve([]),
      entity === 'progress' || entity === 'materials' ? fetchTable('projects', 'id,code,name', (q) => q.eq('is_active', true)) : Promise.resolve([]),
      entity === 'progress' ? fetchTable('activities', 'id,code,project_id,name_en', (q) => q.eq('is_active', true)) : Promise.resolve([]),
      entity === 'progress' ? fetchTable('contractors', 'id,name', (q) => q.eq('is_active', true)) : Promise.resolve([]),
      entity === 'boq' ? fetchTable('work_order_boq', 'material_id', (q) => q.eq('work_order_id', workOrderId)) : Promise.resolve([]),
    ]).then(([materials, categories, warehouses, suppliers, projects, activities, contractors, boq]) => {
      setCtx({
        materials, categories, warehouses, suppliers, projects, activities, contractors,
        boqMaterialIds: new Set((boq as { material_id: string }[]).map((b) => b.material_id)),
      })
    })
  }, [open, entity, workOrderId])

  const validCount = rows?.filter((r) => r.errors.length === 0 && !r.excluded).length ?? 0
  const errCount = rows?.filter((r) => r.errors.length > 0).length ?? 0
  const warnCount = rows?.filter((r) => r.warnings.length > 0 && r.errors.length === 0).length ?? 0

  const handleFile = async (file: File) => {
    setError(null); setResult(null)
    setFileName(file.name)
    const text = await file.text()
    const parsed = parseCSV(text)
    const objects = rowsToObjects(parsed)
    if (objects.length === 0) { setError(t('common:import.noRows')); setRows([]); return }
    const missing = spec.requiredHeaders.filter((h) => !(h in objects[0]))
    if (missing.length > 0) {
      setError(t('common:import.missingColumns', { columns: missing.join(', ') }))
      setRows([])
      return
    }
    setRows(objects.map((raw, idx) => {
      const { errors, warnings, record } = spec.validate(raw, ctx!)
      return { idx, raw, errors, warnings, record, excluded: false }
    }))
  }

  const confirmImport = async () => {
    const valid = (rows ?? []).filter((r) => r.errors.length === 0 && !r.excluded)
    if (valid.length === 0) return
    setImporting(true); setError(null)
    try {
      const records = valid.map((r) => r.record!).map((rec) =>
        entity === 'materials' ? { ...rec, project_id: rec.project_id ?? importProjectId } : rec
      )
      const n = await spec.post(records, profile!.company_id)
      setResult(t('common:import.imported', { count: n }))
      setRows(null)
      onDone?.()
    } catch (e) {
      const msg = e instanceof Error ? e.message
        : (e && typeof e === 'object' && 'message' in e) ? String((e as { message: unknown }).message)
        : JSON.stringify(e)
      setError(msg)
    }
    setImporting(false)
  }

  const downloadErrors = () => {
    const bad = (rows ?? []).filter((r) => r.errors.length > 0 || r.warnings.length > 0)
    downloadCSV(
      `import-errors-${entity}.csv`,
      ['row', ...spec.templateHeaders, 'status', 'reason'],
      bad.map((r) => [r.idx + 2, ...spec.templateHeaders.map((h) => r.raw[h] ?? ''),
        r.errors.length ? 'error' : 'warning', [...r.errors, ...r.warnings].join(' | ')])
    )
  }

  return (
    <Modal open={open} onClose={onClose} title={t(spec.titleKey)} size="xl">
      {!ctx ? (
        <p className="py-8 text-center text-sm text-gray-400">{t('common:labels.loading')}</p>
      ) : (
        <div className="space-y-4">
          {/* Step 1: template + upload */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => downloadCSV(`template-${entity}.csv`, spec.templateHeaders, [spec.sampleRow])}
            >
              <Download className="h-4 w-4" /> {t('common:import.downloadTemplate')}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
              <Upload className="h-4 w-4" /> {t('common:import.uploadCsv')}
            </button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = '' }} />
            {fileName && (
              <span className="flex items-center gap-1 text-sm text-gray-500"><FileSpreadsheet className="h-4 w-4" /> {fileName}</span>
            )}
          </div>
          <p className="text-xs text-gray-500">{t(spec.hintKey)}</p>

          {entity === 'materials' && (
            <div className="flex items-center gap-3">
              <label className="text-sm font-medium">{t('common:import.materials.assignProject')} <span className="text-red-500">*</span></label>
              <select value={importProjectId} onChange={(e) => setImportProjectId(e.target.value)} className="input w-72">
                <option value="">{t('common:import.materials.selectProject')}</option>
                {ctx.projects.map((p: { id: string; code: string; name: string }) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
            </div>
          )}

          {error && <Alert type="error" message={error} />}
          {result && <Alert type="success" message={result} />}

          {/* Step 2: preview */}
          {rows && rows.length > 0 && (
            <>
              <div className="flex items-center gap-4 text-sm">
                <span className="flex items-center gap-1 text-green-700"><CheckCircle2 className="h-4 w-4" /> {validCount} {t('common:import.valid')}</span>
                {warnCount > 0 && <span className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-4 w-4" /> {warnCount} {t('common:import.warnings')}</span>}
                {errCount > 0 && <span className="flex items-center gap-1 text-red-700"><XCircle className="h-4 w-4" /> {errCount} {t('common:import.errors')}</span>}
              </div>
              <div className="max-h-72 overflow-auto rounded-lg border border-gray-200">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="w-8"></th>
                      <th>#</th>
                      {spec.previewColumns.map((c) => <th key={c}>{c}</th>)}
                      <th>{t('common:import.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.idx} className={cn(r.errors.length > 0 ? 'bg-red-50/50' : r.warnings.length > 0 ? 'bg-amber-50/50' : r.excluded && 'opacity-40')}>
                        <td>
                          {r.errors.length === 0 && (
                            <input type="checkbox" checked={!r.excluded}
                              onChange={(e) => setRows((prev) => prev!.map((x) => x.idx === r.idx ? { ...x, excluded: !e.target.checked } : x))} />
                          )}
                        </td>
                        <td className="text-gray-400">{r.idx + 2}</td>
                        {spec.previewColumns.map((c) => <td key={c} className="whitespace-nowrap">{r.raw[c.toLowerCase()] ?? ''}</td>)}
                        <td className="text-xs">
                          {r.errors.map((e, i) => <div key={i} className="text-red-600">{e}</div>)}
                          {r.errors.length === 0 && r.warnings.map((w, i) => <div key={i} className="text-amber-600">{w}</div>)}
                          {r.errors.length === 0 && r.warnings.length === 0 && <span className="text-green-600">OK</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between">
                <button className="btn btn-secondary btn-sm" onClick={downloadErrors} disabled={errCount + warnCount === 0}>
                  <Download className="h-4 w-4" /> {t('common:import.errorReport')}
                </button>
                <button className="btn btn-primary" onClick={confirmImport} disabled={importing || validCount === 0 || (entity === 'materials' && !importProjectId)}>
                  {importing ? t('common:labels.loading') : t('common:import.confirm', { count: validCount })}
                </button>
              </div>
            </>
          )}
          {rows && rows.length === 0 && !error && (
            <Alert type="info" message={t('common:import.noRows')} />
          )}
        </div>
      )}
    </Modal>
  )
}

// ============================================================================
// Per-entity specs
// ============================================================================

interface Spec {
  titleKey: string
  hintKey: string
  templateHeaders: string[]
  sampleRow: string[]
  requiredHeaders: string[]
  previewColumns: string[]
  validate: (raw: Record<string, string>, ctx: Ctx) => { errors: string[]; warnings: string[]; record: Record<string, unknown> | null }
  post: (records: Record<string, unknown>[], companyId: string) => Promise<number>
}

function buildSpec(entity: ImportEntity, workOrderId?: string): Spec {
  switch (entity) {
    case 'materials': return {
      titleKey: 'common:import.materials.title',
      hintKey: 'common:import.materials.hint',
      templateHeaders: ['item_number', 'short_description', 'long_description', 'category', 'uom', 'unit_cost', 'project_code'],
      sampleRow: ['MAT-0100', 'HDPE Duct 110mm', 'High-density PE duct', 'Ducts', 'm', '12.50', 'PRJ-001'],
      requiredHeaders: ['item_number', 'short_description', 'uom'],
      previewColumns: ['item_number', 'short_description', 'category', 'uom', 'unit_cost', 'project_code'],
      validate: (raw, ctx) => {
        const errors: string[] = []; const warnings: string[] = []
        if (!raw.item_number) errors.push('item_number required')
        else if (ctx.materials.some((m) => m.item_number.toLowerCase() === raw.item_number.toLowerCase())) errors.push('item_number already exists')
        if (!raw.short_description) errors.push('short_description required')
        if (!raw.uom) errors.push('uom required')
        const cost = raw.unit_cost ? Number(raw.unit_cost) : null
        if (raw.unit_cost && (isNaN(cost!) || cost! < 0)) errors.push('unit_cost must be a positive number')
        let category_id: string | null = null
        if (raw.category) {
          const cat = ctx.categories.find((c) => c.name.toLowerCase() === raw.category.toLowerCase())
          if (cat) category_id = cat.id; else warnings.push(`category "${raw.category}" not found — left empty`)
        }
        // Optional per-row project override; the dialog's project picker is
        // the default when this column is absent/empty.
        let project_id: string | null = null
        if (raw.project_code) {
          const proj = ctx.projects.find((p) => p.code?.toLowerCase() === raw.project_code.toLowerCase() || p.name.toLowerCase() === raw.project_code.toLowerCase())
          if (proj) project_id = proj.id; else warnings.push(`project "${raw.project_code}" not found — using selected project`)
        }
        return { errors, warnings, record: errors.length ? null : {
          item_number: raw.item_number, short_description: raw.short_description,
          long_description: raw.long_description || null, category_id,
          uom: raw.uom, unit_cost: cost, is_active: true, project_id,
        } }
      },
      post: async (records, companyId) => {
        const { error } = await supabase.from('materials').insert(records.map((r) => ({ ...r, company_id: companyId })))
        if (error) throw error
        return records.length
      },
    }

    case 'receipts': return {
      titleKey: 'common:import.receipts.title',
      hintKey: 'common:import.receipts.hint',
      templateHeaders: ['receipt_no', 'date', 'warehouse_code', 'supplier_code', 'item_number', 'quantity', 'notes'],
      sampleRow: ['DN-1001', '2027-01-01', 'WH-01', 'SUP-001', 'MAT-0100', '50', 'delivery note 1001'],
      requiredHeaders: ['date', 'warehouse_code', 'supplier_code', 'item_number', 'quantity'],
      previewColumns: ['receipt_no', 'date', 'warehouse_code', 'supplier_code', 'item_number', 'quantity'],
      validate: (raw, ctx) => {
        const errors: string[] = []
        if (!ISO_DATE.test(raw.date ?? '')) errors.push('date must be YYYY-MM-DD')
        const wh = ctx.warehouses.find((w) => w.code?.toLowerCase() === raw.warehouse_code?.toLowerCase())
        if (!raw.warehouse_code) errors.push('warehouse_code required')
        else if (!wh) errors.push(`warehouse "${raw.warehouse_code}" not found`)
        const mat = ctx.materials.find((m) => m.item_number.toLowerCase() === raw.item_number?.toLowerCase())
        if (!raw.item_number) errors.push('item_number required')
        else if (!mat) errors.push(`material "${raw.item_number}" not found`)
        const qty = Number(raw.quantity)
        if (!raw.quantity || isNaN(qty) || qty <= 0) errors.push('quantity must be a positive number')
        let supplier_id: string | null = null
        if (!raw.supplier_code) errors.push('supplier_code required')
        else {
          const sup = ctx.suppliers.find((s) => s.code?.toLowerCase() === raw.supplier_code.toLowerCase())
          if (sup) supplier_id = sup.id; else errors.push(`supplier "${raw.supplier_code}" not found`)
        }
        return { errors, warnings: [], record: errors.length ? null : {
          _group: raw.receipt_no || `row-${Math.random()}`,
          date: raw.date, warehouse_id: wh?.id, supplier_id,
          material_id: mat?.id, quantity: qty, notes: raw.notes || null,
        } }
      },
      post: async (records) => {
        const groups = new Map<string, typeof records>()
        records.forEach((r) => {
          const g = String(r._group)
          groups.set(g, [...(groups.get(g) ?? []), r])
        })
        let posted = 0
        for (const lines of groups.values()) {
          const { error } = await supabase.rpc('create_movement_with_lines', {
            p_header: {
              movement_type: 'RECEIPT', movement_date: lines[0].date,
              destination_warehouse_id: lines[0].warehouse_id, supplier_id: lines[0].supplier_id,
              notes: lines[0].notes,
            },
            p_lines: lines.map((l) => ({ material_id: l.material_id, quantity: l.quantity, notes: null })),
          })
          if (error) throw error
          posted += lines.length
        }
        return posted
      },
    }

    case 'progress': return {
      titleKey: 'common:import.progress.title',
      hintKey: 'common:import.progress.hint',
      templateHeaders: ['date', 'project_code', 'activity_code', 'link_code', 'qty_done', 'contractor'],
      sampleRow: ['2027-01-01', 'PRJ-001', 'TR', 'L-102', '150', 'Main Contractor'],
      requiredHeaders: ['date', 'project_code', 'activity_code', 'qty_done'],
      previewColumns: ['date', 'project_code', 'activity_code', 'link_code', 'qty_done', 'contractor'],
      validate: (raw, ctx) => {
        const errors: string[] = []
        if (!ISO_DATE.test(raw.date ?? '')) errors.push('date must be YYYY-MM-DD')
        const proj = ctx.projects.find((p) => p.code?.toLowerCase() === raw.project_code?.toLowerCase())
        if (!raw.project_code) errors.push('project_code required')
        else if (!proj) errors.push(`project "${raw.project_code}" not found`)
        const act = proj && ctx.activities.find((a) => a.project_id === proj.id && a.code?.toLowerCase() === raw.activity_code?.toLowerCase())
        if (!raw.activity_code) errors.push('activity_code required')
        else if (proj && !act) errors.push(`activity "${raw.activity_code}" not found in project`)
        const qty = Number(raw.qty_done)
        if (!raw.qty_done || isNaN(qty) || qty === 0) errors.push('qty_done must be a non-zero number')
        let contractor_id: string | null = null
        if (raw.contractor) {
          const con = ctx.contractors.find((c) => c.name.toLowerCase() === raw.contractor.toLowerCase())
          if (con) contractor_id = con.id; else errors.push(`contractor "${raw.contractor}" not found`)
        }
        return { errors, warnings: [], record: errors.length ? null : {
          entry_date: raw.date, project_id: proj?.id, activity_id: act?.id,
          link_code: raw.link_code || null, qty_done: qty, contractor_id,
        } }
      },
      post: async (records, companyId) => {
        const { error } = await supabase.from('progress_entries').insert(records.map((r) => ({ ...r, company_id: companyId })))
        if (error) throw error
        return records.length
      },
    }

    case 'boq': return {
      titleKey: 'common:import.boq.title',
      hintKey: 'common:import.boq.hint',
      templateHeaders: ['item_number', 'planned_quantity'],
      sampleRow: ['MAT-0100', '500'],
      requiredHeaders: ['item_number', 'planned_quantity'],
      previewColumns: ['item_number', 'planned_quantity'],
      validate: (raw, ctx) => {
        const errors: string[] = []; const warnings: string[] = []
        const mat = ctx.materials.find((m) => m.item_number.toLowerCase() === raw.item_number?.toLowerCase())
        if (!raw.item_number) errors.push('item_number required')
        else if (!mat) errors.push(`material "${raw.item_number}" not found`)
        const qty = Number(raw.planned_quantity)
        if (!raw.planned_quantity || isNaN(qty) || qty <= 0) errors.push('planned_quantity must be a positive number')
        if (mat && ctx.boqMaterialIds.has(mat.id)) warnings.push('material already in BOQ — will add another line')
        return { errors, warnings, record: errors.length ? null : {
          work_order_id: workOrderId, material_id: mat?.id, planned_quantity: qty,
        } }
      },
      post: async (records, companyId) => {
        const { error } = await supabase.from('work_order_boq').insert(records.map((r) => ({ ...r, company_id: companyId })))
        if (error) throw error
        return records.length
      },
    }
  }
}
