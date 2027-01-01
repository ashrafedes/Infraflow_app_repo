import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, EmptyState, SearchInput } from '@/components/ui'
import { MobileCardList } from '@/components/grid/MobileCardList'
import { Plus, Eye, Upload } from 'lucide-react'
import { BulkImportModal } from '@/components/import/BulkImportModal'
import { formatDate, formatNumber } from '@/lib/utils'
import type { MovementDetail, MovementType, Project } from '@/types'

const typeColors: Record<MovementType, string> = {
  RECEIPT: 'badge-green',
  ISSUE: 'badge-blue',
  USAGE: 'badge-yellow',
  TRANSFER: 'badge-gray',
  RETURN: 'badge-blue',
  ADJUSTMENT: 'badge-red',
}

export function MovementsPage() {
  const { t } = useTranslation('movements')
  const navigate = useNavigate()
  const [items, setItems] = useState<MovementDetail[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<string>('')
  const [projectFilter, setProjectFilter] = useState<string>('')
  const [projects, setProjects] = useState<Project[]>([])
  const [importOpen, setImportOpen] = useState(false)

  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    async function fetchData() {
      let query = supabase.from('v_movement_details')
        .select('movement_id,line_id,movement_number,movement_date,movement_type,created_at,item_number,short_description,uom,quantity,source_warehouse_code,source_work_order_number,source_site_code,supplier_code,destination_warehouse_code,destination_work_order_number,destination_site_code,contractor_name,project_id,project_name')
        .order('created_at', { ascending: false })
        .limit(200)
      if (typeFilter) query = query.eq('movement_type', typeFilter)
      const { data } = await query
      setItems((data ?? []) as MovementDetail[])
      setLoading(false)
    }
    fetchData()
  }, [typeFilter, reloadKey])

  useEffect(() => {
    supabase.from('projects').select('id, code, name').eq('is_active', true).order('name').limit(500)
      .then(({ data }) => setProjects((data ?? []) as Project[]))
  }, [])

  const filtered = items.filter(i => {
    if (projectFilter && i.project_id !== projectFilter) return false
    if (!search) return true
    const q = search.toLowerCase()
    return (
      i.movement_number?.toLowerCase().includes(q) ||
      i.item_number?.toLowerCase().includes(q) ||
      i.source_work_order_number?.toLowerCase().includes(q) ||
      i.destination_work_order_number?.toLowerCase().includes(q) ||
      i.source_site_code?.toLowerCase().includes(q) ||
      i.destination_site_code?.toLowerCase().includes(q) ||
      i.source_warehouse_code?.toLowerCase().includes(q) ||
      i.destination_warehouse_code?.toLowerCase().includes(q) ||
      i.short_description?.toLowerCase().includes(q)
    )
  })

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <PageHeader
        title={t('movements:title')}
        subtitle={t('movements:subtitle')}
        action={
          <div className="flex gap-2">
            <button onClick={() => setImportOpen(true)} className="btn btn-secondary"><Upload className="h-4 w-4" /> {t('common:buttons.import')}</button>
            <Link to="/movements/new" className="btn btn-primary"><Plus className="h-4 w-4" /> {t('movements:newMovement')}</Link>
          </div>
        }
      />

      <div className="mb-4 flex gap-3 flex-wrap">
        <SearchInput value={search} onChange={setSearch} placeholder={t('movements:search')} />
        <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className="input max-w-xs">
          <option value="">{t('movements:allTypes')}</option>
          <option value="RECEIPT">{t('common:movementTypes.RECEIPT')}</option>
          <option value="ISSUE">{t('common:movementTypes.ISSUE')}</option>
          <option value="USAGE">{t('common:movementTypes.USAGE')}</option>
          <option value="TRANSFER">{t('common:movementTypes.TRANSFER')}</option>
          <option value="RETURN">{t('common:movementTypes.RETURN')}</option>
          <option value="ADJUSTMENT">{t('common:movementTypes.ADJUSTMENT')}</option>
        </select>
        <select value={projectFilter} onChange={e => setProjectFilter(e.target.value)} className="input max-w-xs">
          <option value="">{t('movements:allProjects')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState message={t('movements:empty')} action={<Link to="/movements/new" className="btn btn-primary"><Plus className="h-4 w-4" /> {t('movements:newMovement')}</Link>} />
      ) : (
        <div className="card table-container hidden lg:block">
          <table className="table">
            <thead>
              <tr>
                <th>{t('movements:columns.number')}</th><th>{t('movements:columns.date')}</th><th>{t('movements:columns.type')}</th><th>{t('movements:columns.project')}</th><th>{t('movements:columns.item')}</th><th>{t('movements:columns.from')}</th><th>{t('movements:columns.to')}</th><th className="text-right">{t('movements:columns.qty')}</th><th className="text-right">{t('movements:columns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(m => (
                <tr key={m.line_id}>
                  <td className="font-medium">{m.movement_number}</td>
                  <td>{formatDate(m.movement_date)}</td>
                  <td><span className={`badge ${typeColors[m.movement_type]}`}>{t(`common:movementTypes.${m.movement_type}`)}</span></td>
                  <td className="text-gray-500">{m.project_name ?? '—'}</td>
                  <td className="whitespace-nowrap">{m.item_number}</td>
                  <td className="text-gray-500">{m.source_warehouse_code ?? m.source_work_order_number ?? m.supplier_code ?? '—'}</td>
                  <td className="text-gray-500">{m.destination_warehouse_code ?? m.destination_work_order_number ?? m.contractor_name ?? (m.movement_type === 'USAGE' ? t('movements:consumed') : '—')}</td>
                  <td className="text-right">{formatNumber(m.quantity)} {m.uom}</td>
                  <td className="text-right">
                    <Link to={`/movements/${m.movement_id}`} className="btn btn-secondary btn-sm"><Eye className="h-3 w-3" /></Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Mobile card fallback */}
      {filtered.length > 0 && (
        <div className="lg:hidden">
          <MobileCardList
            rows={filtered as unknown as Record<string, unknown>[]}
            rowKey="line_id"
            titleKey="movement_number"
            subtitleKey="short_description"
            fields={[
              { key: 'movement_date', label: t('movements:columns.date'), format: (v) => formatDate(v as string) },
              { key: 'movement_type', label: t('movements:columns.type'), format: (v) => t(`common:movementTypes.${v}`), badge: true },
              {
                key: '_from', label: t('movements:columns.from'),
                format: (_v, r) => String(r.source_warehouse_code ?? r.source_work_order_number ?? r.supplier_code ?? '—'),
              },
              {
                key: '_to', label: t('movements:columns.to'),
                format: (_v, r) => String(r.destination_warehouse_code ?? r.destination_work_order_number ?? r.contractor_name ?? (r.movement_type === 'USAGE' ? t('movements:consumed') : '—')),
              },
              { key: 'quantity', label: t('movements:columns.qty'), format: (v, r) => `${formatNumber(v as number)} ${r.uom ?? ''}` },
            ]}
            actionLabel={t('common:buttons.view')}
            onAction={(row) => navigate(`/movements/${row.movement_id}`)}
            emptyMessage={t('movements:empty')}
          />
        </div>
      )}

      <BulkImportModal entity="receipts" open={importOpen} onClose={() => setImportOpen(false)} onDone={() => setReloadKey((k) => k + 1)} />
    </div>
  )
}
