import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, EmptyState, LoadingSpinner, Modal, PageHeader } from '@/components/ui'
import { ContractForm } from '@/components/contracts/ContractForm'
import { contractStatusColors, paymentLabel } from '@/lib/contracts'
import { cn, formatDate } from '@/lib/utils'
import type { Contract } from '@/types'

export function ContractsPage() {
  const { t } = useTranslation(['contracts', 'common'])
  const navigate = useNavigate()
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'company_admin'
  const [rows, setRows] = useState<Contract[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)

  useEffect(() => {
    supabase.from('contracts').select('*, contractors(name)').order('created_at', { ascending: false }).limit(1000)
      .then(({ data, error: err }) => {
        if (err) setError(err.message)
        setRows((data ?? []).map((c) => ({ ...c, contractor_name: c.contractors?.name })) as Contract[])
        setLoading(false)
      })
  }, [])

  if (loading) return <LoadingSpinner />

  const q = search.trim().toLowerCase()
  const filtered = rows.filter((c) =>
    [c.name, c.contract_number, c.contractor_name ?? ''].some((v) => v.toLowerCase().includes(q)))
  const newButton = isAdmin && (
    <button onClick={() => setCreateOpen(true)} className="btn btn-primary"><Plus className="h-4 w-4" /> {t('contracts:new')}</button>
  )

  return (
    <div>
      <PageHeader title={t('contracts:title')} subtitle={t('contracts:subtitle')} action={newButton} />
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('contracts:search')} className="input mb-4 max-w-xs" />

      {filtered.length === 0 ? <EmptyState message={t('contracts:empty')} /> : (
        <div className="card table-container">
          <table className="table">
            <thead>
              <tr>
                <th>{t('contracts:fields.number')}</th>
                <th>{t('contracts:fields.name')}</th>
                <th>{t('common:labels.contractor')}</th>
                <th>{t('common:labels.startDate')}</th>
                <th>{t('common:labels.endDate')}</th>
                <th>{t('contracts:fields.paymentModel')}</th>
                <th>{t('common:labels.status')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/contracts/${c.id}`} className="font-medium text-brand-600 hover:underline">{c.contract_number}</Link></td>
                  <td>{c.name}</td>
                  <td>{c.contractor_name}</td>
                  <td>{formatDate(c.start_date)}</td>
                  <td>{formatDate(c.end_date)}</td>
                  <td>{paymentLabel(c, t)}</td>
                  <td><span className={cn('badge', contractStatusColors[c.status])}>{t(`contracts:status.${c.status}`)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t('contracts:new')} size="lg">
        <ContractForm onCancel={() => setCreateOpen(false)} onSaved={(id) => navigate(`/contracts/${id}`)} />
      </Modal>
    </div>
  )
}
