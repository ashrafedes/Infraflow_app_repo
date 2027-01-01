import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { Alert } from '@/components/ui'
import type { Contract, ContractStatus, Contractor, PaymentModel } from '@/types'

const STATUSES: ContractStatus[] = ['draft', 'active', 'completed', 'terminated']
const MODELS: PaymentModel[] = ['unit_price', 'percentage']

interface ContractFormProps {
  contract?: Contract
  onSaved: (id: string) => void
  onCancel: () => void
}

export function ContractForm({ contract, onSaved, onCancel }: ContractFormProps) {
  const { t } = useTranslation(['contracts', 'common'])
  const [contractors, setContractors] = useState<Contractor[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    contractor_id: contract?.contractor_id ?? '',
    contract_number: contract?.contract_number ?? '',
    name: contract?.name ?? '',
    start_date: contract?.start_date ?? '',
    end_date: contract?.end_date ?? '',
    status: contract?.status ?? 'active',
    payment_model: contract?.payment_model ?? 'unit_price',
    percentage: contract?.percentage?.toString() ?? '',
    notes: contract?.notes ?? '',
  })
  const set = (field: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [field]: e.target.value }))

  useEffect(() => {
    supabase.from('contractors').select('*').order('name').limit(1000).then(({ data, error: err }) => {
      if (err) setError(err.message)
      setContractors((data ?? []) as Contractor[])
    })
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (form.start_date && form.end_date && form.end_date < form.start_date) { setError(t('contracts:errors.dates')); return }
    setSaving(true); setError(null)
    const payload = {
      ...form,
      contract_number: form.contract_number.trim(),
      name: form.name.trim(),
      start_date: form.start_date || null,
      end_date: form.end_date || null,
      percentage: form.payment_model === 'percentage' ? Number(form.percentage) : null,
      notes: form.notes.trim() || null,
    }
    const table = supabase.from('contracts')
    const { data, error: err } = await (contract ? table.update(payload).eq('id', contract.id) : table.insert(payload)).select('id').single()
    setSaving(false)
    if (err) { setError(err.code === '23505' ? t('contracts:errors.duplicate') : err.message); return }
    onSaved(data.id)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className="label">{t('common:labels.contractor')} *</span>
          <select value={form.contractor_id} onChange={set('contractor_id')} className="input" required>
            <option value="">{t('common:labels.selectPlaceholder')}</option>
            {contractors.filter((c) => c.is_active || c.id === form.contractor_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label><span className="label">{t('contracts:fields.number')} *</span>
          <input value={form.contract_number} onChange={set('contract_number')} className="input" required />
        </label>
        <label className="sm:col-span-2"><span className="label">{t('contracts:fields.name')} *</span>
          <input value={form.name} onChange={set('name')} className="input" required />
        </label>
        <label><span className="label">{t('common:labels.startDate')}</span>
          <input type="date" value={form.start_date} onChange={set('start_date')} className="input" />
        </label>
        <label><span className="label">{t('common:labels.endDate')}</span>
          <input type="date" value={form.end_date} onChange={set('end_date')} className="input" />
        </label>
        <label><span className="label">{t('contracts:fields.paymentModel')} *</span>
          <select value={form.payment_model} onChange={set('payment_model')} className="input">
            {MODELS.map((m) => <option key={m} value={m}>{t(`contracts:models.${m}`)}</option>)}
          </select>
        </label>
        {form.payment_model === 'percentage' && (
          <label><span className="label">{t('contracts:fields.percentage')} *</span>
            <input type="number" min="0.001" max="100" step="0.001" value={form.percentage} onChange={set('percentage')} className="input" required />
          </label>
        )}
        <label><span className="label">{t('common:labels.status')}</span>
          <select value={form.status} onChange={set('status')} className="input">
            {STATUSES.map((s) => <option key={s} value={s}>{t(`contracts:status.${s}`)}</option>)}
          </select>
        </label>
        <label className="sm:col-span-2"><span className="label">{t('contracts:fields.notes')}</span>
          <textarea rows={2} value={form.notes} onChange={set('notes')} className="input" />
        </label>
      </div>
      {error && <Alert type="error" message={error} />}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="btn btn-secondary">{t('common:buttons.cancel')}</button>
        <button type="submit" disabled={saving} className="btn btn-primary">{t('common:buttons.save')}</button>
      </div>
    </form>
  )
}
