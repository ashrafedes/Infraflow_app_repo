import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, Alert, DirtyBadge, ConfirmDialog, Modal } from '@/components/ui'
import { Plus, Save, ClipboardPaste, Trash2, Upload, QrCode } from 'lucide-react'
import { BulkImportModal } from '@/components/import/BulkImportModal'
import { QrLabelModal } from '@/components/QrLabelModal'
import { Datasheet, comboboxEditor, textCellEditor, checkboxCell, readOnlyCell, numberEditor } from '@/components/grid/Datasheet'
import { MobileCardList } from '@/components/grid/MobileCardList'
import type { ComboboxItem } from '@/components/combobox/SearchableCombobox'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { parseClipboard, readClipboardText, transformers, type ClipboardColumnSchema } from '@/lib/clipboard'
import { PasteFallbackModal } from '@/components/PasteFallbackModal'
import { formatNumber } from '@/lib/utils'
import type { Column } from 'react-data-grid'
import type { Material, MaterialCategory, Project } from '@/types'

// ============================================================================
// MaterialRow — extends Material with internal tracking flags
// ============================================================================
interface MaterialRow extends Material {
  _isNew?: boolean
  _dirty?: boolean
  _tempId?: string
}

let tempIdCounter = 0
function nextTempId(): string {
  return `_new_${++tempIdCounter}`
}

// Paste fill order — the documented data order shown in the Paste dialog
// (Item # | Description | UOM | Unit Cost | Long Description), independent
// of the rendered column order; extra pasted columns map to the fields after.
const PASTE_KEYS = ['item_number', 'short_description', 'uom', 'unit_cost', 'long_description', 'category_id', 'project_id', 'is_active']

export function MaterialsPage() {
  const { t } = useTranslation('materials')
  const [rows, setRows] = useState<MaterialRow[]>([])
  const [categories, setCategories] = useState<MaterialCategory[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [fProject, setFProject] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [catModalOpen, setCatModalOpen] = useState(false)
  const [newCat, setNewCat] = useState('')
  const [pasteErrors, setPasteErrors] = useState<string | null>(null)
  const [pasteModalOpen, setPasteModalOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [qrMaterial, setQrMaterial] = useState<MaterialRow | null>(null)
  const gridContainerRef = useRef<HTMLDivElement>(null)

  // Category combobox items
  const categoryItems: ComboboxItem[] = useMemo(
    () => categories.map((c) => ({ id: c.id, label: c.name })),
    [categories]
  )

  const categoryLabel = useCallback(
    (id: string) => categories.find((c) => c.id === id)?.name ?? '',
    [categories]
  )

  // Project combobox items — empty = unassigned (legacy/shared) material
  const projectItems: ComboboxItem[] = useMemo(
    () => [{ id: '', label: t('materials:columns.unassigned') }, ...projects.map((p) => ({ id: p.id, label: p.name, code: p.code }))],
    [projects, t]
  )

  const projectLabel = useCallback(
    (id: string) => id ? (projects.find((p) => p.id === id)?.name ?? '') : t('materials:columns.unassigned'),
    [projects, t]
  )

  const fetchData = async () => {
    setLoading(true)
    const [mat, cat, prj] = await Promise.all([
      supabase.from('materials').select('*, material_categories(name), projects(name, code)').order('item_number').limit(1000),
      supabase.from('material_categories').select('*').order('name').limit(100),
      supabase.from('projects').select('id, code, name').eq('is_active', true).order('name').limit(500),
    ])
    setRows(((mat.data ?? []) as (MaterialRow & { material_categories?: { name: string } | null; projects?: { name: string } | null })[]).map((m) => ({ ...m, category_name: m.material_categories?.name, project_name: m.projects?.name })))
    setCategories((cat.data ?? []) as MaterialCategory[])
    setProjects((prj.data ?? []) as Project[])
    setLoading(false)
  }

  useEffect(() => { fetchData() }, [])

  // ============================================================================
  // Dirty tracking
  // ============================================================================
  const dirtyRowIds = useMemo(() => {
    const ids = new Set<string>()
    rows.forEach((r) => {
      if (r._dirty) {
        ids.add(r._isNew ? (r._tempId ?? '') : r.id)
      }
    })
    return ids
  }, [rows])

  const isDirty = dirtyRowIds.size > 0

  const rowKeyGetter = useCallback(
    (row: MaterialRow) => (row._isNew ? (row._tempId ?? '') : row.id),
    []
  )

  // ============================================================================
  // Row save (upsert)
  // ============================================================================
  const saveRow = useCallback(async (row: MaterialRow) => {
    setError(null)
    // Validate required fields
    if (!row.item_number?.trim()) {
      setError(t('materials:errors.itemNumberRequired'))
      return false
    }
    if (!row.short_description?.trim()) {
      setError(t('materials:errors.shortDescriptionRequired'))
      return false
    }
    if (!row.uom?.trim()) {
      setError(t('materials:errors.uomRequired'))
      return false
    }
    if (!row.project_id) {
      setError(t('materials:errors.projectRequired'))
      return false
    }

    const payload = {
      item_number: row.item_number.trim(),
      short_description: row.short_description.trim(),
      long_description: row.long_description?.trim() || null,
      category_id: row.category_id || null,
      uom: row.uom.trim(),
      unit_cost: row.unit_cost ?? null,
      is_active: row.is_active,
      project_id: row.project_id || null,
    }

    const toRow = (m: MaterialRow & { material_categories?: { name: string } | null; projects?: { name: string } | null }): MaterialRow => ({
      ...m,
      category_name: m.material_categories?.name,
      project_name: m.projects?.name,
    })

    if (row._isNew) {
      const { data, error: err } = await supabase.from('materials').insert(payload).select('*, material_categories(name), projects(name, code)').single()
      if (err) { setError(err.message); return false }
      // Replace the temp row with the real one
      setRows((prev) => prev.map((r) => (r._tempId === row._tempId ? toRow(data as MaterialRow & { material_categories?: { name: string } | null }) : r)))
    } else {
      const { data, error: err } = await supabase.from('materials').update(payload).eq('id', row.id).select('*, material_categories(name), projects(name, code)').single()
      if (err) { setError(err.message); return false }
      setRows((prev) => prev.map((r) => (r.id === row.id ? toRow(data as MaterialRow & { material_categories?: { name: string } | null }) : r)))
    }
    return true
  }, [])

  // ============================================================================
  // Save all dirty rows
  // ============================================================================
  const saveAll = useCallback(async () => {
    const dirtyRows = rows.filter((r) => r._dirty)
    if (dirtyRows.length === 0) return
    setError(null)
    let allOk = true
    for (const row of dirtyRows) {
      const ok = await saveRow(row)
      if (!ok) { allOk = false; break }
    }
    if (allOk) {
      setSuccess(t('materials:saved', { count: dirtyRows.length }))
      setTimeout(() => setSuccess(null), 3000)
    }
  }, [rows, saveRow])

  // ============================================================================
  // Add new row (Ctrl+N or button)
  // ============================================================================
  const addNewRow = useCallback(() => {
    const tempId = nextTempId()
    // Auto-generate the next MAT-#### item number; the cell stays editable
    const maxSeq = rows.reduce((max, r) => {
      const m = /^MAT-(\d+)$/i.exec(r.item_number?.trim() ?? '')
      return m ? Math.max(max, parseInt(m[1], 10)) : max
    }, 0)
    const newRow: MaterialRow = {
      id: tempId,
      company_id: '',
      item_number: `MAT-${String(maxSeq + 1).padStart(4, '0')}`,
      short_description: '',
      long_description: null,
      category_id: null,
      uom: '',
      unit_cost: null,
      is_active: true,
      project_id: null,
      created_at: new Date().toISOString(),
      category_name: undefined,
      _isNew: true,
      _dirty: true,
      _tempId: tempId,
    }
    setRows((prev) => [...prev, newRow])
    // Focus will be handled by the grid after render
  }, [rows])

  // ============================================================================
  // Handle row changes (from inline editing)
  // ============================================================================
  const handleRowsChange = useCallback((newRows: MaterialRow[]) => {
    // Mark changed rows as dirty
    setRows((prev) => {
      return newRows.map((nr) => {
        const prevRow = prev.find((pr) => rowKeyGetter(pr) === rowKeyGetter(nr))
        if (prevRow && JSON.stringify(stripFlags(prevRow)) !== JSON.stringify(stripFlags(nr))) {
          return { ...nr, _dirty: true }
        }
        return nr
      })
    })
  }, [rowKeyGetter])

  // ============================================================================
  // Delete / deactivate
  // ============================================================================
  const handleDelete = async () => {
    if (!deleteId) return
    // Find the row — could be a real id or temp id
    const row = rows.find((r) => r.id === deleteId)
    if (row?._isNew) {
      // Just remove the unsaved temp row
      setRows((prev) => prev.filter((r) => r._tempId !== row._tempId))
    } else {
      await supabase.from('materials').delete().eq('id', deleteId)
      setRows((prev) => prev.filter((r) => r.id !== deleteId))
    }
    setDeleteId(null)
  }

  // ============================================================================
  // Add category
  // ============================================================================
  const handleAddCategory = async () => {
    if (!newCat.trim()) return
    const { error: err } = await supabase.from('material_categories').insert({ name: newCat.trim() })
    if (err) { setError(err.message); return }
    setNewCat('')
    setCatModalOpen(false)
    fetchData()
  }

  // ============================================================================
  // Copy/paste from Excel
  // ============================================================================
  // Column order the Paste dialog maps onto: Item # | Description | UOM |
  // Unit Cost | Long Description (trailing columns optional).
  const pasteSchema: ClipboardColumnSchema[] = useMemo(() => [
    { key: 'item_number', required: true, transform: transformers.toString },
    { key: 'short_description', required: true, transform: transformers.toString },
    { key: 'uom', required: true, transform: transformers.toString },
    { key: 'unit_cost', transform: transformers.toNumber },
    { key: 'long_description', transform: transformers.toNullIfEmpty },
  ], [])

  const applyPastedText = useCallback((text: string) => {
    if (!text.trim()) return
    const result = parseClipboard(text, pasteSchema)
    if (result.hasErrors) {
      const errorLines = result.errors.map((e) => `Row ${e.rowIndex + 1}: ${e.message}`).join('\n')
      setPasteErrors(errorLines)
      return
    }
    setPasteErrors(null)
    // Add parsed rows as new materials
    const newRows: MaterialRow[] = result.rows.map((r) => {
      const tempId = nextTempId()
      return {
        id: tempId,
        company_id: '',
        item_number: String(r.item_number ?? ''),
        short_description: String(r.short_description ?? ''),
        long_description: (r.long_description as string) ?? null,
        category_id: null,
        uom: String(r.uom ?? ''),
        unit_cost: (r.unit_cost as number) ?? null,
        is_active: true,
        project_id: null,
        created_at: new Date().toISOString(),
        _isNew: true,
        _dirty: true,
        _tempId: tempId,
      }
    })
    setRows((prev) => [...prev, ...newRows])
    setSuccess(t('materials:pasted', { count: newRows.length }))
    setTimeout(() => setSuccess(null), 4000)
  }, [pasteSchema, t])

  const handlePaste = async () => {
    try {
      const text = await readClipboardText()
      if (!text.trim()) return
      applyPastedText(text)
    } catch {
      setPasteModalOpen(true)
    }
  }


  // ============================================================================
  // Keyboard shortcuts
  // ============================================================================
  useKeyboardShortcuts({
    onNew: addNewRow,
    onSave: saveAll,
    onCancel: () => {
      // Discard dirty new rows, reload
      if (isDirty) fetchData()
    },
  }, [isDirty, rows, saveAll])

  // ============================================================================
  // Filtered rows for display
  // ============================================================================
  const filteredRows = useMemo(() => {
    let list = rows
    if (fProject === '__shared__') list = list.filter((r) => !r.project_id)
    else if (fProject) list = list.filter((r) => r.project_id === fProject)
    if (!search.trim()) return list
    const q = search.toLowerCase()
    return list.filter(
      (r) =>
        r.item_number.toLowerCase().includes(q) ||
        r.short_description.toLowerCase().includes(q)
    )
  }, [rows, search, fProject])

  // Cell-anchored paste: fills from the focused cell across rows/columns.
  // Column keys follow the rendered column order; combobox columns resolve
  // pasted text against category/project names. Displayed index maps back
  // through filteredRows so it works while a filter is active.
  const handlePasteCells = useCallback(({ startRowIdx, startColumnKey, cells }: { startRowIdx: number; startColumnKey: string | null; cells: string[][] }) => {
    const startCol = Math.max(0, PASTE_KEYS.indexOf(startColumnKey ?? 'item_number'))
    setPasteErrors(null)
    setRows((prev) => {
      const next = [...prev]
      cells.forEach((cellsRow, r) => {
        const idx = startRowIdx + r
        const displayed = filteredRows[idx]
        let row: MaterialRow
        if (displayed) {
          const realIdx = next.findIndex((x) => rowKeyGetter(x) === rowKeyGetter(displayed))
          row = { ...next[realIdx], _dirty: true }
          next[realIdx] = row
        } else {
          const tempId = nextTempId()
          row = {
            id: tempId, company_id: '', item_number: '', short_description: '',
            long_description: null, category_id: null, uom: '', unit_cost: null,
            is_active: true, project_id: null, created_at: new Date().toISOString(),
            _isNew: true, _dirty: true, _tempId: tempId,
          }
          next.push(row)
        }
        cellsRow.forEach((val, c) => {
          const key = PASTE_KEYS[startCol + c]
          if (!key) return
          if (key === 'category_id') {
            const cat = categories.find((x) => x.name.toLowerCase() === val.toLowerCase())
            if (val === '') row.category_id = null
            else if (cat) row.category_id = cat.id
          } else if (key === 'project_id') {
            const p = projects.find((x) => x.name.toLowerCase() === val.toLowerCase() || x.code.toLowerCase() === val.toLowerCase())
            row.project_id = p ? p.id : null
          } else if (key === 'unit_cost') {
            row.unit_cost = val === '' ? null : (parseFloat(val) || 0)
          } else if (key === 'is_active') {
            row.is_active = !/^(0|false|no|inactive)$/i.test(val)
          } else {
            ;(row as unknown as Record<string, unknown>)[key] = val
          }
        })
      })
      return next
    })
    setSuccess(t('materials:pasted', { count: cells.length }))
    setTimeout(() => setSuccess(null), 4000)
  }, [filteredRows, categories, projects, rowKeyGetter, t])

  // ============================================================================
  // Column definitions
  // ============================================================================
  const columns: readonly Column<MaterialRow>[] = useMemo(() => [
    {
      key: 'item_number',
      name: t('materials:columns.itemNumber'),
      width: 140,
      resizable: true,
      editable: true,
      renderEditCell: textCellEditor<MaterialRow>(),
      cellClass: 'font-medium',
    },
    {
      key: 'short_description',
      name: t('materials:columns.shortDescription'),
      width: 220,
      resizable: true,
      editable: true,
      renderEditCell: textCellEditor<MaterialRow>(),
    },
    {
      key: 'long_description',
      name: t('materials:columns.longDescription'),
      width: 240,
      resizable: true,
      editable: true,
      renderEditCell: textCellEditor<MaterialRow>(),
      renderCell: readOnlyCell<MaterialRow>(),
    },
    {
      key: 'category_id',
      name: t('materials:columns.category'),
      width: 160,
      resizable: true,
      ...comboboxEditor<MaterialRow>(categoryItems, categoryLabel),
    },
    {
      key: 'project_id',
      name: t('materials:columns.project'),
      width: 170,
      resizable: true,
      ...comboboxEditor<MaterialRow>(projectItems, projectLabel),
    },
    {
      key: 'uom',
      name: t('materials:columns.uom'),
      width: 80,
      editable: true,
      renderEditCell: textCellEditor<MaterialRow>(),
    },
    {
      key: 'unit_cost',
      name: t('materials:columns.unitCost'),
      width: 110,
      editable: true,
      renderEditCell: numberEditor<MaterialRow>({ min: 0, step: '0.01' }),
      renderCell: readOnlyCell<MaterialRow>((v) => formatNumber(Number(v))),
    },
    {
      key: 'is_active',
      name: t('materials:columns.isActive'),
      width: 70,
      renderCell: checkboxCell<MaterialRow>(),
    },
    {
      key: '_actions',
      name: '',
      width: 80,
      sortable: false,
      resizable: false,
      renderCell: ({ row }) => (
        <div className="flex items-center gap-2">
          {!row._isNew && (
            <button
              onClick={(e) => { e.stopPropagation(); setQrMaterial(row) }}
              className="text-gray-400 hover:text-brand-600"
              title={t('common:scan.qrLabel')}
            >
              <QrCode className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation()
              setDeleteId(row._isNew ? (row._tempId ?? row.id) : row.id)
            }}
            className="text-gray-400 hover:text-red-600"
            title={t('common:buttons.delete')}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ], [categoryItems, categoryLabel, t])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('materials:title')}
        subtitle={t('materials:subtitle')}
        action={
          <div className="flex gap-2">
            <button onClick={() => setImportOpen(true)} className="btn btn-secondary">
              <Upload className="h-4 w-4" /> {t('common:buttons.import')}
            </button>
            <button onClick={addNewRow} className="btn btn-primary">
              <Plus className="h-4 w-4" /> {t('materials:buttons.addRow')}
            </button>
          </div>
        }
      />

      <div className="mb-4 flex items-center gap-3 flex-wrap">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('materials:search')}
          className="input max-w-xs"
        />
        <select value={fProject} onChange={(e) => setFProject(e.target.value)} className="input w-48">
          <option value="">{t('materials:columns.project')}: {t('materials:allFilter')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="__shared__">{t('materials:columns.unassigned')}</option>
        </select>
        <button onClick={handlePaste} className="btn btn-secondary" title={t('materials:buttons.paste')}>
          <ClipboardPaste className="h-4 w-4" /> {t('materials:buttons.paste')}
        </button>
        <button onClick={saveAll} disabled={!isDirty} className="btn btn-primary" title={t('materials:buttons.saveAll')}>
          <Save className="h-4 w-4" /> {t('materials:buttons.saveAll')}
        </button>
        <button onClick={() => setCatModalOpen(true)} className="btn btn-secondary">
          <Plus className="h-4 w-4" /> {t('materials:buttons.category')}
        </button>
        <DirtyBadge dirty={isDirty} />
      </div>

      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {success && <div className="mb-4"><Alert type="success" message={success} /></div>}
      {pasteErrors && (
        <div className="mb-4">
          <Alert type="error" message={`${t('materials:pasteValidationErrors')}\n${pasteErrors}`} />
        </div>
      )}

      <div ref={gridContainerRef} className="card flex-1 overflow-hidden p-0 hidden lg:block">
        <Datasheet<MaterialRow>
          columns={columns}
          rows={filteredRows}
          onRowsChange={handleRowsChange}
          onPasteCells={handlePasteCells}
          rowKeyGetter={rowKeyGetter}
          dirtyRowIds={dirtyRowIds}
          emptyMessage={t('materials:empty')}
          rowHeight={38}
        />
      </div>

      <PasteFallbackModal
        open={pasteModalOpen}
        onClose={() => setPasteModalOpen(false)}
        title={t('materials:pasteFallbackTitle')}
        hint={t('materials:pasteFallbackHint')}
        columns={t('materials:pasteColumns')}
        applyLabel={t('materials:pasteApply')}
        onApply={(text) => { setPasteModalOpen(false); applyPastedText(text) }}
      />

      <div className="lg:hidden">
        <MobileCardList
          rows={filteredRows as unknown as Record<string, unknown>[]}
          titleKey="item_number"
          subtitleKey="short_description"
          fields={[
            { key: 'category_name', label: t('materials:columns.category'), badge: true },
            { key: 'uom', label: t('materials:columns.uom') },
            { key: 'unit_cost', label: t('materials:columns.unitCost') },
            { key: 'is_active', label: t('materials:columns.isActive'), format: (v) => (v ? t('common:labels.yes') : t('common:labels.no')) },
          ]}
          emptyMessage={t('materials:empty')}
        />
      </div>

      <Modal open={catModalOpen} onClose={() => setCatModalOpen(false)} title={t('materials:categoryModal.title')} size="sm">
        <div className="space-y-4">
          <div><label className="label">{t('materials:categoryModal.categoryName')}</label><input value={newCat} onChange={(e) => setNewCat(e.target.value)} className="input" autoFocus /></div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setCatModalOpen(false)} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
            <button onClick={handleAddCategory} className="btn btn-primary">{t('materials:categoryModal.add')}</button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('materials:delete.title')}
        message={t('materials:delete.message')}
        confirmLabel={t('common:buttons.delete')}
        danger
      />

      <BulkImportModal entity="materials" open={importOpen} onClose={() => setImportOpen(false)} onDone={fetchData} />
      <QrLabelModal material={qrMaterial} onClose={() => setQrMaterial(null)} />
    </div>
  )
}

// Strip internal flags for comparison
function stripFlags(row: MaterialRow): Record<string, unknown> {
  const { _isNew, _dirty, _tempId, ...rest } = row
  void _isNew; void _dirty; void _tempId
  return rest as Record<string, unknown>
}
