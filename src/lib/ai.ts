// ============================================================================
// AI capture client — draft-only architecture.
// The AI NEVER posts data. Every extraction lands in ai_drafts as 'pending'
// (or 'attachment_only' when the AI is unavailable) and a human confirms it.
//
// Provider config lives in localStorage key `if_ai` as
// { endpoint, apiKey, model } — an OpenAI-compatible chat-completions URL.
// ============================================================================

import { supabase } from '@/lib/supabase'

export type DraftType = 'receipt' | 'progress' | 'movement'
export type SourceKind = 'photo' | 'voice' | 'text'
export type DraftStatus = 'pending' | 'confirmed' | 'rejected' | 'attachment_only'

export interface FieldValue {
  value: string | number | null
  confidence: number // 0–100
}

export interface DraftPayload {
  fields: Record<string, FieldValue>
  lines: {
    material_name: FieldValue
    item_number: FieldValue
    qty: FieldValue
    uom: FieldValue
    unit_price?: FieldValue
    activity_code?: FieldValue
    link_code?: FieldValue
    // resolved during review (not part of extraction)
    material_id?: string | null
    new_material?: boolean
  }[]
  document_total?: number | null
}

export interface AiDraft {
  id: string
  company_id: string
  draft_type: DraftType
  source_kind: SourceKind
  status: DraftStatus
  payload: DraftPayload
  transcript: string | null
  attachment_path: string | null
  model: string | null
  cost_usd: number | null
  captured_by: string | null
  confirmed_by: string | null
  confirmed_at: string | null
  confirmed_record_id: string | null
  created_at: string
}

export interface AiConfig {
  endpoint: string
  apiKey: string
  model: string
}

export function getAiConfig(): AiConfig | null {
  try {
    const raw = localStorage.getItem('if_ai')
    if (!raw) return null
    const cfg = JSON.parse(raw) as AiConfig
    return cfg.endpoint && cfg.apiKey ? cfg : null
  } catch {
    return null
  }
}

export function setAiConfig(cfg: AiConfig | null): void {
  if (cfg) localStorage.setItem('if_ai', JSON.stringify(cfg))
  else localStorage.removeItem('if_ai')
}

// Confidence → styling tier (per the A2 spec)
export function confidenceTier(c: number): 'ok' | 'warn' | 'low' {
  if (c >= 90) return 'ok'
  if (c >= 70) return 'warn'
  return 'low'
}

export function emptyPayload(): DraftPayload {
  return { fields: {}, lines: [] }
}

// ----------------------------------------------------------------------------
// Extraction — calls an OpenAI-compatible endpoint with a strict JSON schema.
// Returns null when unconfigured or unreachable: capture must never hard-fail.
// ----------------------------------------------------------------------------
export interface ExtractionResult {
  payload: DraftPayload
  transcript: string | null
  model: string
  cost_usd: number | null
}

const RECEIPT_SCHEMA = `{
  "fields": {"supplier_name": {"value": "string|null", "confidence": 0-100},
             "date": {"value": "YYYY-MM-DD|null", "confidence": 0-100},
             "warehouse_code": {"value": "string|null", "confidence": 0-100}},
  "lines": [{"material_name": {"value","confidence"}, "item_number": {"value","confidence"},
             "qty": {"value": "number", "confidence"}, "uom": {"value","confidence"},
             "unit_price": {"value","confidence"}}],
  "document_total": number|null
}`

const PROGRESS_SCHEMA = `{
  "fields": {"project_code": {"value","confidence"}, "link_code": {"value","confidence"},
             "date": {"value": "YYYY-MM-DD|null", "confidence"}},
  "lines": [{"activity_code": {"value","confidence"}, "activity_name": {"value","confidence"},
             "link_code": {"value","confidence"}, "qty": {"value": "number","confidence"},
             "uom": {"value","confidence"}}],
  "document_total": null
}`

export async function extractDraft(opts: {
  draftType: DraftType
  text?: string
  imageBase64?: string
  mimeType?: string
}): Promise<ExtractionResult | null> {
  const cfg = getAiConfig()
  if (!cfg) return null

  const schema = opts.draftType === 'progress' ? PROGRESS_SCHEMA : RECEIPT_SCHEMA
  const prompt =
    `You extract structured data from a ${opts.draftType === 'progress' ? 'daily site progress sheet' : 'delivery note / supplier invoice'} for a construction materials system.` +
    ` Return ONLY JSON matching this schema (every field carries value + confidence 0-100; confidence reflects how certain you are — blurry/smudged/ambiguous values get low confidence):\n${schema}\n` +
    `Do not invent values. Use null with confidence 0 when unreadable.`

  try {
    const messages: unknown[] = [{
      role: 'user',
      content: opts.imageBase64
        ? [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${opts.mimeType ?? 'image/jpeg'};base64,${opts.imageBase64}` } },
          ]
        : `${prompt}\n\nSource text:\n${opts.text ?? ''}`,
    }]
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, messages, response_format: { type: 'json_object' }, temperature: 0 }),
    })
    if (!res.ok) return null
    const json = await res.json()
    const content = json?.choices?.[0]?.message?.content
    if (!content) return null
    const parsed = JSON.parse(content) as DraftPayload
    const usage = json?.usage
    return {
      payload: parsed,
      transcript: opts.text ?? null,
      model: cfg.model,
      cost_usd: usage?.total_tokens ? usage.total_tokens * 0.000003 : null,
    }
  } catch {
    return null
  }
}

// ----------------------------------------------------------------------------
// Upload the source attachment to the ai-captures bucket.
// ----------------------------------------------------------------------------
export async function uploadCapture(companyId: string, draftId: string, file: File): Promise<string | null> {
  const path = `${companyId}/${draftId}/${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`
  const { error } = await supabase.storage.from('ai-captures').upload(path, file, { upsert: true })
  return error ? null : path
}

// ----------------------------------------------------------------------------
// Fuzzy name matching for master data (case-insensitive contains + ratio).
// ----------------------------------------------------------------------------
export function fuzzyScore(a: string, b: string): number {
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  if (!x || !y) return 0
  if (x === y) return 100
  if (x.includes(y) || y.includes(x)) return 85
  // token overlap
  const xt = new Set(x.split(/\s+/))
  const yt = new Set(y.split(/\s+/))
  const inter = [...xt].filter((w) => yt.has(w)).length
  const union = new Set([...xt, ...yt]).size
  return Math.round((inter / union) * 80)
}
