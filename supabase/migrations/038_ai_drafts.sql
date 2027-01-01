-- ============================================================================
-- Phase 5 A2 — AI draft capture architecture (draft-only, human-confirmed)
-- ============================================================================

CREATE TABLE IF NOT EXISTS ai_drafts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  draft_type    text NOT NULL CHECK (draft_type IN ('receipt', 'progress', 'movement')),
  source_kind   text NOT NULL CHECK (source_kind IN ('photo', 'voice', 'text')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'attachment_only')),
  -- extracted payload: { fields: { name: {value, confidence} }, lines: [{...}], document_total }
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  transcript    text,                          -- for voice/text sources
  attachment_path   text,                      -- storage object path (ai-captures bucket)
  model         text,                          -- extraction model name
  cost_usd      numeric(10,6),                 -- per-extraction cost log
  captured_by   uuid REFERENCES auth.users(id),
  confirmed_by  uuid REFERENCES auth.users(id),
  confirmed_at  timestamptz,
  confirmed_record_id uuid,                    -- movement/progress id created on confirm
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ai_drafts ENABLE ROW LEVEL SECURITY;

CREATE POLICY ai_drafts_select ON ai_drafts
  FOR SELECT USING (company_id = public.company_id());

CREATE POLICY ai_drafts_insert ON ai_drafts
  FOR INSERT WITH CHECK (company_id = public.company_id());

CREATE POLICY ai_drafts_update ON ai_drafts
  FOR UPDATE USING (company_id = public.company_id())
  WITH CHECK (company_id = public.company_id());

CREATE POLICY ai_drafts_delete ON ai_drafts
  FOR DELETE USING (
    company_id = public.company_id()
    AND (public.user_role() = 'company_admin' OR captured_by = auth.uid())
  );

-- super_admin visibility (matches other tables' pattern)
CREATE POLICY ai_drafts_super_admin ON ai_drafts
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- Storage bucket for source photos/audio (company-private)
INSERT INTO storage.buckets (id, name, public)
VALUES ('ai-captures', 'ai-captures', false)
ON CONFLICT (id) DO NOTHING;

-- Path convention: {company_id}/{draft_id}/{filename}
CREATE POLICY ai_captures_read ON storage.objects
  FOR SELECT USING (
    bucket_id = 'ai-captures'
    AND (storage.foldername(name))[1]::uuid = public.company_id()
  );

CREATE POLICY ai_captures_write ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'ai-captures'
    AND (storage.foldername(name))[1]::uuid = public.company_id()
  );
