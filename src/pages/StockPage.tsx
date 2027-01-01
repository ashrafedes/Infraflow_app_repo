import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, Alert } from '@/components/ui'
import { Search } from 'lucide-react'
import { formatNumber } from '@/lib/utils'
import type { Material, Project, Warehouse } from '@/types'

interface StockRow {
  project_id: string | null
  warehouse_id: string
  material_id: string
  balance: number
}

/** Stock balances per project × warehouse × material, derived from all movements. */
export function StockPage() {
  const { t } = useTranslation(['movements', 'masterData', 'common'])
  const [rows, setRows] = useState<StockRow[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [materials, setMaterials] = useState<Map<string, Material>>(new Map())
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [warehouseId, setWarehouseId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    Promise.all([
      supabase.from('v_project_warehouse_stock').select('*').limit(10000),
      supabase.from('warehouses').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('materials').select('*').limit(2000),
      supabase.from('projects').select('*').eq('is_active', true).order('name').limit(500),
    ]).then(([st, wh, mat, prj]) => {
      const err = st.error ?? wh.error ?? mat.error ?? prj.error
      if (err) { setError(err.message); setLoading(false); return }
      setRows((st.data ?? []) as StockRow[])
      setWarehouses((wh.data ?? []) as Warehouse[])
      setMaterials(new Map(((mat.data ?? []) as Material[]).map((m) => [m.id, m])))
      setProjects((prj.data ?? []) as Project[])
      setLoading(false)
    })
  }, [])

  const projectName = (id: string | null) =>
    id ? (projects.find((p) => p.id === id)?.name ?? '—') : t('movements:stock.unassigned')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows
      .filter((r) => !warehouseId || r.warehouse_id === warehouseId)
      .filter((r) => {
        if (!projectId) return true
        if (projectId === '__unassigned__') return r.project_id === null
        return r.project_id === projectId
      })
      .filter((r) => {
        if (!q) return true
        const m = materials.get(r.material_id)
        return (m?.item_number ?? '').toLowerCase().includes(q) || (m?.short_description ?? '').toLowerCase().includes(q)
      })
      .sort((a, b) => {
        const pa = projectName(a.project_id), pb = projectName(b.project_id)
        if (pa !== pb) return pa.localeCompare(pb)
        const wa = warehouses.find((w) => w.id === a.warehouse_id)?.name ?? ''
        const wb = warehouses.find((w) => w.id === b.warehouse_id)?.name ?? ''
        if (wa !== wb) return wa.localeCompare(wb)
        return (materials.get(a.material_id)?.item_number ?? '').localeCompare(materials.get(b.material_id)?.item_number ?? '')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, warehouseId, projectId, search, warehouses, materials, projects])

  const totalForMaterial = useMemo(() => {
    const m = new Map<string, number>()
    filtered.forEach((r) => m.set(`${r.project_id}:${r.material_id}`, (m.get(`${r.project_id}:${r.material_id}`) ?? 0) + Number(r.balance)))
    return m
  }, [filtered])

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <PageHeader title={t('movements:stock.title')} subtitle={t('movements:stock.subtitle')} />
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}

      <div className="mb-4 flex flex-wrap gap-3">
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input w-64">
          <option value="">{t('movements:stock.allProjects')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="__unassigned__">{t('movements:stock.unassigned')}</option>
        </select>
        <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="input w-64">
          <option value="">{t('movements:stock.allWarehouses')}</option>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
        <div className="relative w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('movements:stock.searchMaterial')} className="input pl-10" />
        </div>
      </div>

      <div className="card table-container p-0">
        <table className="table">
          <thead>
            <tr>
              <th>{t('movements:stock.project')}</th>
              <th>{t('movements:stock.warehouse')}</th>
              <th>{t('movements:stock.materialCode')}</th>
              <th>{t('movements:stock.material')}</th>
              <th>{t('common:labels.uom')}</th>
              <th className="!text-end">{t('movements:stock.balance')}</th>
              {!warehouseId && <th className="!text-end">{t('movements:stock.totalAll')}</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={7} className="py-8 text-center text-sm text-gray-400">{t('movements:stock.empty')}</td></tr>
            ) : filtered.map((r) => {
              const m = materials.get(r.material_id)
              return (
                <tr key={`${r.project_id}:${r.warehouse_id}:${r.material_id}`}>
                  <td className="text-sm">
                    {r.project_id ? projectName(r.project_id) : <span className="badge badge-gray">{t('movements:stock.unassigned')}</span>}
                  </td>
                  <td className="font-medium">{warehouses.find((w) => w.id === r.warehouse_id)?.name ?? '—'}</td>
                  <td className="font-mono text-sm">{m?.item_number ?? '—'}</td>
                  <td>{m?.short_description ?? '—'}</td>
                  <td className="text-sm text-gray-500">{m?.uom ?? ''}</td>
                  <td className="text-end font-semibold">{formatNumber(r.balance)}</td>
                  {!warehouseId && <td className="text-end text-sm text-gray-500">{formatNumber(totalForMaterial.get(`${r.project_id}:${r.material_id}`) ?? 0)}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
