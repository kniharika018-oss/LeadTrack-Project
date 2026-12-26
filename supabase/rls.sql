-- =============================================================================
-- LeadTrack - Row Level Security (RLS) Policies
-- Enforces strict multi-tenant / role isolation directly in PostgreSQL.
-- Every helper function returns NULL/false for deactivated users, blocking
-- even existing valid JWT sessions immediately.
-- =============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_targets ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 1. profiles policies
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT
  USING (
    id = auth.uid()
    OR public.is_master_admin()
    OR (public.is_admin_do() AND (do_id = auth.uid() OR id = auth.uid()))
    OR (public.is_active_agent() AND (id = public.current_user_do_id() OR role = 'master_admin'))
  );

DROP POLICY IF EXISTS profiles_insert ON public.profiles;
CREATE POLICY profiles_insert ON public.profiles
  FOR INSERT
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND role = 'agent' AND do_id = auth.uid())
  );

DROP POLICY IF EXISTS profiles_update ON public.profiles;
CREATE POLICY profiles_update ON public.profiles
  FOR UPDATE
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND role = 'agent' AND do_id = auth.uid())
  )
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND role = 'agent' AND do_id = auth.uid())
  );

-- No direct deletes on profiles to preserve historical lead ownership & audit logs
DROP POLICY IF EXISTS profiles_delete ON public.profiles;
CREATE POLICY profiles_delete ON public.profiles
  FOR DELETE
  USING (false);

-- -----------------------------------------------------------------------------
-- 2. Reference tables: lead_stages, products, lead_sources
-- Active users can read; only Master Admin can insert/update/delete
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS lead_stages_select ON public.lead_stages;
CREATE POLICY lead_stages_select ON public.lead_stages
  FOR SELECT USING (public.current_user_is_active());

DROP POLICY IF EXISTS lead_stages_manage ON public.lead_stages;
CREATE POLICY lead_stages_manage ON public.lead_stages
  FOR ALL
  USING (public.is_master_admin())
  WITH CHECK (public.is_master_admin());

DROP POLICY IF EXISTS products_select ON public.products;
CREATE POLICY products_select ON public.products
  FOR SELECT USING (public.current_user_is_active());

DROP POLICY IF EXISTS products_manage ON public.products;
CREATE POLICY products_manage ON public.products
  FOR ALL
  USING (public.is_master_admin())
  WITH CHECK (public.is_master_admin());

DROP POLICY IF EXISTS lead_sources_select ON public.lead_sources;
CREATE POLICY lead_sources_select ON public.lead_sources
  FOR SELECT USING (public.current_user_is_active());

DROP POLICY IF EXISTS lead_sources_manage ON public.lead_sources;
CREATE POLICY lead_sources_manage ON public.lead_sources
  FOR ALL
  USING (public.is_master_admin())
  WITH CHECK (public.is_master_admin());

-- -----------------------------------------------------------------------------
-- 3. leads policies
-- Master Admin: all leads
-- DO: only leads where do_id = auth.uid()
-- Agent: only leads where assigned_agent_id = auth.uid()
-- Policy Issued leads can NEVER be deleted.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS leads_select ON public.leads;
CREATE POLICY leads_select ON public.leads
  FOR SELECT
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
    OR (public.is_active_agent() AND assigned_agent_id = auth.uid())
  );

DROP POLICY IF EXISTS leads_insert ON public.leads;
CREATE POLICY leads_insert ON public.leads
  FOR INSERT
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
    OR (
      public.is_active_agent()
      AND assigned_agent_id = auth.uid()
      AND do_id = public.current_user_do_id()
    )
  );

DROP POLICY IF EXISTS leads_update ON public.leads;
CREATE POLICY leads_update ON public.leads
  FOR UPDATE
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
    OR (public.is_active_agent() AND assigned_agent_id = auth.uid())
  )
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
    OR (
      public.is_active_agent()
      AND assigned_agent_id = auth.uid()
      AND do_id = public.current_user_do_id()
    )
  );

DROP POLICY IF EXISTS leads_delete ON public.leads;
CREATE POLICY leads_delete ON public.leads
  FOR DELETE
  USING (
    -- Issued policies are protected permanently for audit integrity
    NOT EXISTS (
      SELECT 1 FROM public.lead_stages s
      WHERE s.id = leads.stage_id AND s.is_won = true
    )
    AND (
      public.is_master_admin()
      OR (
        public.is_admin_do()
        AND do_id = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.lead_stages s
          WHERE s.id = leads.stage_id AND s.slug = 'new'
        )
        AND NOT EXISTS (SELECT 1 FROM public.meetings m WHERE m.lead_id = leads.id AND m.status = 'completed')
      )
      OR (
        public.is_active_agent()
        AND assigned_agent_id = auth.uid()
        AND created_by = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.lead_stages s
          WHERE s.id = leads.stage_id AND s.slug = 'new'
        )
        AND NOT EXISTS (SELECT 1 FROM public.meetings m WHERE m.lead_id = leads.id)
        AND NOT EXISTS (SELECT 1 FROM public.agent_visits v WHERE v.lead_id = leads.id)
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 4. lead_stage_history policies (append-only audit trail)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS stage_history_select ON public.lead_stage_history;
CREATE POLICY stage_history_select ON public.lead_stage_history
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = lead_stage_history.lead_id
        AND (
          public.is_master_admin()
          OR (public.is_admin_do() AND l.do_id = auth.uid())
          OR (public.is_active_agent() AND l.assigned_agent_id = auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS stage_history_insert ON public.lead_stage_history;
CREATE POLICY stage_history_insert ON public.lead_stage_history
  FOR INSERT
  WITH CHECK (
    changed_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = lead_stage_history.lead_id
        AND (
          public.is_master_admin()
          OR (public.is_admin_do() AND l.do_id = auth.uid())
          OR (public.is_active_agent() AND l.assigned_agent_id = auth.uid())
        )
    )
  );

-- Immutable history: no update/delete allowed via API
DROP POLICY IF EXISTS stage_history_update ON public.lead_stage_history;
CREATE POLICY stage_history_update ON public.lead_stage_history FOR UPDATE USING (false);

DROP POLICY IF EXISTS stage_history_delete ON public.lead_stage_history;
CREATE POLICY stage_history_delete ON public.lead_stage_history FOR DELETE USING (false);

-- -----------------------------------------------------------------------------
-- 5. agent_visits policies
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS agent_visits_select ON public.agent_visits;
CREATE POLICY agent_visits_select ON public.agent_visits
  FOR SELECT
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
    OR (public.is_active_agent() AND agent_id = auth.uid())
  );

DROP POLICY IF EXISTS agent_visits_insert ON public.agent_visits;
CREATE POLICY agent_visits_insert ON public.agent_visits
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = agent_visits.lead_id
        AND (
          public.is_master_admin()
          OR (public.is_admin_do() AND l.do_id = auth.uid())
          OR (public.is_active_agent() AND l.assigned_agent_id = auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS agent_visits_delete ON public.agent_visits;
CREATE POLICY agent_visits_delete ON public.agent_visits
  FOR DELETE
  USING (public.is_master_admin());

-- -----------------------------------------------------------------------------
-- 6. meetings policies
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS meetings_select ON public.meetings;
CREATE POLICY meetings_select ON public.meetings
  FOR SELECT
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND (do_id = auth.uid() OR host_id = auth.uid()))
    OR (public.is_active_agent() AND requested_by = auth.uid())
  );

DROP POLICY IF EXISTS meetings_insert ON public.meetings;
CREATE POLICY meetings_insert ON public.meetings
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = meetings.lead_id
        AND (
          public.is_master_admin()
          OR (public.is_admin_do() AND l.do_id = auth.uid())
          OR (public.is_active_agent() AND l.assigned_agent_id = auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS meetings_update ON public.meetings;
CREATE POLICY meetings_update ON public.meetings
  FOR UPDATE
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND (do_id = auth.uid() OR host_id = auth.uid()))
    OR (public.is_active_agent() AND requested_by = auth.uid() AND status IN ('pending', 'accepted', 'rescheduled'))
  )
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND (do_id = auth.uid() OR host_id = auth.uid()))
    -- Agents may only cancel their own pending meeting or update outcome? No, DO/Admin accept/decline/reschedule/complete.
    OR (public.is_active_agent() AND requested_by = auth.uid() AND status = 'cancelled')
  );

DROP POLICY IF EXISTS meetings_delete ON public.meetings;
CREATE POLICY meetings_delete ON public.meetings
  FOR DELETE
  USING (public.is_master_admin());

-- -----------------------------------------------------------------------------
-- 7. monthly_targets policies
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS targets_select ON public.monthly_targets;
CREATE POLICY targets_select ON public.monthly_targets
  FOR SELECT
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
    OR (public.is_active_agent() AND agent_id = auth.uid())
  );

DROP POLICY IF EXISTS targets_insert ON public.monthly_targets;
CREATE POLICY targets_insert ON public.monthly_targets
  FOR INSERT
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
  );

DROP POLICY IF EXISTS targets_update ON public.monthly_targets;
CREATE POLICY targets_update ON public.monthly_targets
  FOR UPDATE
  USING (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
  )
  WITH CHECK (
    public.is_master_admin()
    OR (public.is_admin_do() AND do_id = auth.uid())
  );

DROP POLICY IF EXISTS targets_delete ON public.monthly_targets;
CREATE POLICY targets_delete ON public.monthly_targets
  FOR DELETE
  USING (public.is_master_admin());

-- -----------------------------------------------------------------------------
-- 8. Explicit Grants for authenticated role only (never PUBLIC/anon!)
-- -----------------------------------------------------------------------------
REVOKE ALL ON public.profiles, public.lead_stages, public.products, public.lead_sources,
  public.leads, public.lead_stage_history, public.agent_visits, public.meetings,
  public.monthly_targets, public.leads_enriched FROM anon, PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.profiles, public.lead_stages, public.products, public.lead_sources,
  public.leads, public.lead_stage_history, public.agent_visits, public.meetings,
  public.monthly_targets TO authenticated;

GRANT SELECT ON public.leads_enriched TO authenticated;

REVOKE EXECUTE ON FUNCTION
  public.get_my_profile(),
  public.check_duplicate_mobile(TEXT, UUID, UUID),
  public.reassign_lead(UUID, UUID, TEXT),
  public.reassign_agent(UUID, UUID),
  public.reorder_lead_stages(UUID[]),
  public.delete_lead_stage(UUID),
  public.sync_offline_lead(JSONB),
  public.get_targets_with_actuals(TEXT, UUID, UUID),
  public.current_user_is_active(),
  public.current_user_role(),
  public.current_user_do_id(),
  public.is_master_admin(),
  public.is_admin_do(),
  public.is_active_agent(),
  public.normalize_mobile(TEXT)
FROM PUBLIC, anon;

REVOKE EXECUTE ON FUNCTION
  public.agent_visits_after_insert(),
  public.leads_after_audit(),
  public.meetings_after_update()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.get_my_profile(),
  public.check_duplicate_mobile(TEXT, UUID, UUID),
  public.reassign_lead(UUID, UUID, TEXT),
  public.reassign_agent(UUID, UUID),
  public.reorder_lead_stages(UUID[]),
  public.delete_lead_stage(UUID),
  public.sync_offline_lead(JSONB),
  public.get_targets_with_actuals(TEXT, UUID, UUID),
  public.current_user_is_active(),
  public.current_user_role(),
  public.current_user_do_id(),
  public.is_master_admin(),
  public.is_admin_do(),
  public.is_active_agent(),
  public.normalize_mobile(TEXT)
TO authenticated;
