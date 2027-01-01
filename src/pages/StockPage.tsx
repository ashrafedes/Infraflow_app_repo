import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { PageHeader, LoadingSpinner, Alert } from '@/components/ui'
import { Search } from 'lucide-react'
import { formatNumber } from '@/lib/utils'
import type { Material, Warehouse } from '@/types'

interface StockRow {
  warehouse_id: string
  material_id: string
  balance: number
}

/** Stock balances per warehouse × material, derived from all movements. */
export function StockPage() {
  const { t } = useTranslation(['movements', 'masterData', 'common'])
  const [rows, setRows] = useState<StockRow[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [materials, setMaterials] = useState<Map<string, Material>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [warehouseId, setWarehouseId] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    Promise.all([
      supabase.from('v_warehouse_stock').select('*').limit(10000),
      supabase.from('warehouses').select('*').eq('is_active', true).order('name').limit(500),
      supabase.from('materials').select('*').limit(2000),
    ]).then(([st, wh, mat]) => {
      const err = st.error ?? wh.error ?? mat.error
      if (err) { setError(err.message); setLoading(false); return }
      setRows((st.data ?? []) as StockRow[])
      setWarehouses((wh.data ?? []) as Warehouse[])
      setMaterials(new Map(((mat.data ?? []) as Material[]).map((m) => [m.id, m])))
      setLoading(false)
    })
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows
      .filter((r) => !warehouseId || r.warehouse_id === warehouseId)
      .filter((r) => {
        if (!q) return true
        const m = materials.get(r.material_id)
        return (m?.item_number ?? '').toLowerCase().includes(q) || (m?.short_description ?? '').toLowerCase().includes(q)
      })
      .sort((a, b) => {
        const wa = warehouses.find((w) => w.id === a.warehouse_id)?.name ?? ''
        const wb = warehouses.find((w) => w.id === b.warehouse_id)?.name ?? ''
        if (wa !== wb) return wa.localeCompare(wb)
        return (materials.get(a.material_id)?.item_number ?? '').localeCompare(materials.get(b.material_id)?.item_number ?? '')
      })
  }, [rows, warehouseId, search, warehouses, materials])

  const totalForMaterial = useMemo(() => {
    const m = new Map<string, number>()
    filtered.forEach((r) => m.set(r.material_id, (m.get(r.material_id) ?? 0) + Number(r.balance)))
    return m
  }, [filtered])

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <PageHeader title={t('movements:stock.title')} subtitle={t('movements:stock.subtitle')} />
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}

      <div className="mb-4 flex flex-wrap gap-3">
        <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="input w-64">
          <option value="">{t('movements:stock.allWarehouses')}</option>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
        <div className="relative w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('movements:stock.searchMaterial')} className="input pl-10" />
        </div>
      </div>

      <div className="card p-0 overflow-hidden">
        <table className="table">
          <thead>
            <tr>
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
              <tr><td colSpan={6} className="py-8 text-center text-sm text-gray-400">{t('movements:stock.empty')}</td></tr>
            ) : filtered.map((r) => {
              const m = materials.get(r.material_id)
              return (
                <tr key={`${r.warehouse_id}:${r.material_id}`}>
                  <td className="font-medium">{warehouses.find((w) => w.id === r.warehouse_id)?.name ?? '—'}</td>
                  <td className="font-mono text-sm">{m?.item_number ?? '—'}</td>
                  <td>{m?.short_description ?? '—'}</td>
                  <td className="text-sm text-gray-500">{m?.uom ?? ''}</td>
                  <td className="text-end font-semibold">{formatNumber(r.balance)}</td>
                  {!warehouseId && <td className="text-end text-sm text-gray-500">{formatNumber(totalForMaterial.get(r.material_id) ?? 0)}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
