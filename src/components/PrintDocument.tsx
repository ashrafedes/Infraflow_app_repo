import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'

interface PrintDocumentProps {
  backTo: string
  company: string
  title: string
  facts: [string, string][]
  signatures: string[]
  children: ReactNode
}

/** A4-style printable document (browser print → paper or "Save as PDF"). */
export function PrintDocument({ backTo, company, title, facts, signatures, children }: PrintDocumentProps) {
  const { t } = useTranslation('common')
  return (
    <div className="mx-auto max-w-4xl">
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to={backTo} className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t('common:buttons.back')}
        </Link>
        <button onClick={() => window.print()} className="btn btn-primary"><Printer className="h-4 w-4" /> {t('common:buttons.printPdf')}</button>
      </div>
      <article className="card print-block space-y-6 p-8">
        <header className="!block border-b border-gray-300 pb-4 text-center">
          <p className="text-xl font-bold">{company}</p>
          <h1 className="mt-2 text-lg font-semibold">{title}</h1>
        </header>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="flex gap-2"><dt className="text-gray-500">{label}:</dt><dd className="font-medium">{value}</dd></div>
          ))}
        </dl>
        {children}
        <footer className="grid grid-cols-2 gap-12 pt-12 text-sm">
          {signatures.map((s) => (
            <div key={s} className="text-center"><div className="mb-2 h-12 border-b border-gray-400" />{s}</div>
          ))}
        </footer>
      </article>
    </div>
  )
}
