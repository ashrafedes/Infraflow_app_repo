import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { Alert, ConfirmDialog, EmptyState, LoadingSpinner, Modal, PageHeader } from '@/components/ui'
import { AttachmentList } from '@/components/AttachmentList'
import { ContractForm } from '@/components/contracts/ContractForm'
import { ContractPrices } from '@/components/contracts/ContractPrices'
import { contractStatusColors, paymentLabel } from '@/lib/contracts'
import { cn, formatDate } from '@/lib/utils'
import type { Contract } from '@/types'

const DOC_CATEGORIES = ['signed_contract', 'commercial_register', 'other'] as const

export function ContractDetailPage() {
  const { t } = useTranslation(['contracts', 'common'])
  const { id } = useParams<{ id: string }>()
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'company_admin'
  const navigate = useNavigate()
  const [contract, setContract] = useState<Contract | null>(null)
  const [workOrders, setWorkOrders] = useState<{ id: string; work_order_number: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    const [c, w] = await Promise.all([
      supabase.from('contracts').select('*, contractors(name)').eq('id', id).maybeSingle(),
      supabase.from('work_orders').select('id, work_order_number').eq('contract_id', id).order('work_order_number').limit(1000),
    ])
    setError((c.error ?? w.error)?.message ?? null)
    setContract(c.data && { ...c.data, contractor_name: c.data.contractors?.name } as Contract)
    setWorkOrders(w.data ?? [])
    setLoading(false)
  }, [id])

  useEffect(() => { load() }, [load])

  const handleDelete = async () => {
    if (!contract) return
    if (workOrders.length > 0) { setError(t('contracts:errors.hasWorkOrders')); setDeleteOpen(false); return }
    setDeleting(true)
    const { error: delErr } = await supabase.from('contracts').delete().eq('id', contract.id)
    setDeleting(false)
    if (delErr) { setError(delErr.message); setDeleteOpen(false); return }
    navigate('/contracts')
  }

  if (loading) return <LoadingSpinner />
  if (!contract) return error ? <Alert type="error" message={error} /> : <EmptyState message={t('contracts:notFound')} />

  const facts: [string, string][] = [
    [t('common:labels.contractor'), contract.contractor_name ?? '—'],
    [t('common:labels.startDate'), formatDate(contract.start_date)],
    [t('common:labels.endDate'), formatDate(contract.end_date)],
    [t('contracts:fields.paymentModel'), paymentLabel(contract, t)],
  ]

  return (
    <div className="space-y-6">
      <Link to="/contracts" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t('contracts:back')}
      </Link>
      <PageHeader
        title={`${contract.contract_number} — ${contract.name}`}
        subtitle={contract.notes ?? undefined}
        action={
          <div className="flex items-center gap-3">
            <span className={cn('badge', contractStatusColors[contract.status])}>{t(`contracts:status.${contract.status}`)}</span>
            {isAdmin && <button onClick={() => setEditOpen(true)} className="btn btn-secondary"><Pencil className="h-4 w-4" /> {t('common:buttons.edit')}</button>}
            {isAdmin && <button onClick={() => setDeleteOpen(true)} className="btn btn-danger"><Trash2 className="h-4 w-4" /> {t('common:buttons.delete')}</button>}
          </div>
        }
      />
      {error && <Alert type="error" message={error} />}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="card p-4"><p className="text-xs text-gray-500">{label}</p><p className="mt-1 font-medium">{value}</p></div>
        ))}
      </div>

      {contract.payment_model === 'unit_price' && (
        <div className="card p-6"><ContractPrices contractId={contract.id} readOnly={!isAdmin} /></div>
      )}

      <div className="card p-6">
        <h3 className="mb-3 font-semibold">{t('contracts:workOrders')}</h3>
        {workOrders.length === 0 ? <p className="text-sm text-gray-500">{t('contracts:noWorkOrders')}</p> : (
          <div className="flex flex-wrap gap-2">
            {workOrders.map((w) => <Link key={w.id} to={`/work-orders?wo=${w.id}`} className="badge badge-blue hover:underline">{w.work_order_number}</Link>)}
          </div>
        )}
      </div>

      <AttachmentList
        entityType="contract" entityId={contract.id}
        categories={DOC_CATEGORIES.map((value) => ({ value, label: t(`contracts:docs.${value}`) }))}
      />

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={t('contracts:edit')} size="lg">
        <ContractForm contract={contract} onCancel={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); load() }} />
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => { if (!deleting) setDeleteOpen(false) }}
        onConfirm={handleDelete}
        title={t('contracts:delete')}
        message={t('contracts:deleteConfirm', { number: contract.contract_number })}
        confirmLabel={t('common:buttons.delete')}
        danger
      />
    </div>
  )
}
