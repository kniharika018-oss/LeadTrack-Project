-- =============================================================================
-- LeadTrack - Complete PostgreSQL Schema for Supabase
-- Timezone standard for reporting: Asia/Kolkata (IST)
-- Stale lead rule: 14 days without stage change, note update, visit, or follow-up
-- Exceptions: Policy Issued and Lost leads are never stale
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Helper: Updated timestamp trigger function
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Helper: Normalize Indian mobile number to 10 digits
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_mobile(raw_mobile TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  digits TEXT;
BEGIN
  digits := regexp_replace(COALESCE(raw_mobile, ''), '[^0-9]', '', 'g');
  IF length(digits) = 12 AND left(digits, 2) = '91' THEN
    digits := right(digits, 10);
  ELSIF length(digits) = 11 AND left(digits, 1) = '0' THEN
    digits := right(digits, 10);
  END IF;
  RETURN digits;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Table: profiles
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email TEXT NOT NULL UNIQUE,
  mobile TEXT,
  role TEXT NOT NULL CHECK (role IN ('master_admin', 'admin_do', 'agent')),
  do_id UUID NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  employee_code TEXT UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deactivated_at TIMESTAMPTZ NULL,
  created_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT profiles_agent_requires_do CHECK (
    (role = 'agent' AND do_id IS NOT NULL)
    OR (role IN ('master_admin', 'admin_do') AND do_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_do_id ON public.profiles(do_id);
CREATE INDEX IF NOT EXISTS idx_profiles_is_active ON public.profiles(is_active);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent deactivating a DO while active agents are still assigned to them
CREATE OR REPLACE FUNCTION public.prevent_do_deactivation_with_agents()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  active_agent_count INT;
BEGIN
  IF OLD.role = 'admin_do' AND OLD.is_active = true AND NEW.is_active = false THEN
    SELECT count(*) INTO active_agent_count
    FROM public.profiles
    WHERE role = 'agent'
      AND do_id = OLD.id
      AND is_active = true;

    IF active_agent_count > 0 THEN
      RAISE EXCEPTION 'Cannot deactivate Development Officer while % active agent(s) are assigned. Reassign all agents first.', active_agent_count
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF OLD.is_active = true AND NEW.is_active = false THEN
    NEW.deactivated_at := now();
  ELSIF OLD.is_active = false AND NEW.is_active = true THEN
    NEW.deactivated_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_do_deactivation ON public.profiles;
CREATE TRIGGER trg_prevent_do_deactivation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_do_deactivation_with_agents();

-- Validate DO reference points to an active/existing admin_do
CREATE OR REPLACE FUNCTION public.validate_profile_do_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_role TEXT;
BEGIN
  IF NEW.role = 'agent' THEN
    SELECT role INTO parent_role FROM public.profiles WHERE id = NEW.do_id;
    IF parent_role IS DISTINCT FROM 'admin_do' THEN
      RAISE EXCEPTION 'Agent must be assigned to a valid Development Officer (admin_do).'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_profile_do_role ON public.profiles;
CREATE TRIGGER trg_validate_profile_do_role
  BEFORE INSERT OR UPDATE OF do_id, role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.validate_profile_do_role();

-- -----------------------------------------------------------------------------
-- 4. Security-Definer Auth Helper Functions
-- Deactivated users return NULL / false even if an old JWT is still valid!
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_is_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT is_active FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.current_user_do_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN role = 'admin_do' THEN id
    WHEN role = 'agent' THEN do_id
    ELSE NULL
  END
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_master_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'master_admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_admin_do()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin_do', false);
$$;

CREATE OR REPLACE FUNCTION public.is_active_agent()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'agent', false);
$$;

-- -----------------------------------------------------------------------------
-- 5. Table: lead_stages
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  slug TEXT NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#145C45',
  is_terminal BOOLEAN NOT NULL DEFAULT false,
  is_won BOOLEAN NOT NULL DEFAULT false,
  is_lost BOOLEAN NOT NULL DEFAULT false,
  is_system BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_stages_order ON public.lead_stages(sort_order, name);

DROP TRIGGER IF EXISTS trg_lead_stages_updated_at ON public.lead_stages;
CREATE TRIGGER trg_lead_stages_updated_at
  BEFORE UPDATE ON public.lead_stages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Table: products
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  category TEXT NOT NULL DEFAULT 'Endowment',
  code TEXT UNIQUE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Table: lead_sources
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_lead_sources_updated_at ON public.lead_sources;
CREATE TRIGGER trg_lead_sources_updated_at
  BEFORE UPDATE ON public.lead_sources
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 8. Table: leads
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_uuid UUID UNIQUE,
  customer_name TEXT NOT NULL CHECK (char_length(trim(customer_name)) >= 2),
  mobile TEXT NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  area TEXT,
  occupation TEXT,
  source_id UUID REFERENCES public.lead_sources(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE RESTRICT,
  stage_id UUID NOT NULL REFERENCES public.lead_stages(id) ON DELETE RESTRICT,
  expected_premium NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (expected_premium >= 0),
  actual_premium NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (actual_premium >= 0),
  notes TEXT,
  next_follow_up_date DATE NULL,
  assigned_agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  do_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  policy_issued_at TIMESTAMPTZ NULL,
  lost_at TIMESTAMPTZ NULL,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_leads_do_mobile UNIQUE (do_id, mobile)
);

CREATE INDEX IF NOT EXISTS idx_leads_do_id ON public.leads(do_id);
CREATE INDEX IF NOT EXISTS idx_leads_agent_id ON public.leads(assigned_agent_id);
CREATE INDEX IF NOT EXISTS idx_leads_stage_id ON public.leads(stage_id);
CREATE INDEX IF NOT EXISTS idx_leads_product_id ON public.leads(product_id);
CREATE INDEX IF NOT EXISTS idx_leads_source_id ON public.leads(source_id);
CREATE INDEX IF NOT EXISTS idx_leads_area ON public.leads(lower(area));
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON public.leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_last_activity ON public.leads(last_activity_at);
CREATE INDEX IF NOT EXISTS idx_leads_follow_up ON public.leads(next_follow_up_date);
CREATE INDEX IF NOT EXISTS idx_leads_policy_issued_at ON public.leads(policy_issued_at);

-- Normalize, sync do_id with assigned_agent, maintain activity & terminal timestamps
CREATE OR REPLACE FUNCTION public.leads_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  agent_rec RECORD;
  stage_rec RECORD;
BEGIN
  NEW.customer_name := trim(NEW.customer_name);
  NEW.mobile := public.normalize_mobile(NEW.mobile);
  IF NEW.mobile !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Please enter a valid 10-digit Indian mobile number starting with 6-9.'
      USING ERRCODE = '22P02';
  END IF;

  NEW.area := NULLIF(trim(COALESCE(NEW.area, '')), '');
  NEW.occupation := NULLIF(trim(COALESCE(NEW.occupation, '')), '');

  -- Keep do_id synced to assigned_agent's DO
  SELECT role, do_id INTO agent_rec
  FROM public.profiles
  WHERE id = NEW.assigned_agent_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned user does not exist.' USING ERRCODE = 'P0001';
  END IF;

  IF agent_rec.role = 'agent' THEN
    NEW.do_id := agent_rec.do_id;
  ELSIF agent_rec.role = 'admin_do' THEN
    NEW.do_id := NEW.assigned_agent_id;
  ELSE
    IF NEW.do_id IS NULL THEN
      RAISE EXCEPTION 'Lead must belong to a Development Officer team.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT is_won, is_lost INTO stage_rec
  FROM public.lead_stages
  WHERE id = NEW.stage_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid lead stage.' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.created_by := COALESCE(NEW.created_by, auth.uid(), NEW.assigned_agent_id);
    NEW.last_activity_at := COALESCE(NEW.last_activity_at, now());
    IF stage_rec.is_won THEN
      NEW.policy_issued_at := COALESCE(NEW.policy_issued_at, now());
      NEW.lost_at := NULL;
    ELSIF stage_rec.is_lost THEN
      NEW.lost_at := COALESCE(NEW.lost_at, now());
      NEW.policy_issued_at := NULL;
    END IF;
  ELSE
    NEW.updated_at := now();
    -- Update last_activity_at on stage change, notes change, or follow-up date change
    IF NEW.stage_id IS DISTINCT FROM OLD.stage_id
      OR NEW.notes IS DISTINCT FROM OLD.notes
      OR NEW.next_follow_up_date IS DISTINCT FROM OLD.next_follow_up_date THEN
      NEW.last_activity_at := now();
    END IF;

    IF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
      IF stage_rec.is_won THEN
        NEW.policy_issued_at := COALESCE(OLD.policy_issued_at, now());
        NEW.lost_at := NULL;
      ELSIF stage_rec.is_lost THEN
        NEW.lost_at := now();
        NEW.policy_issued_at := NULL;
      ELSE
        NEW.policy_issued_at := NULL;
        NEW.lost_at := NULL;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leads_before_write ON public.leads;
CREATE TRIGGER trg_leads_before_write
  BEFORE INSERT OR UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.leads_before_write();

-- -----------------------------------------------------------------------------
-- 9. Table: lead_stage_history
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  from_stage_id UUID NULL REFERENCES public.lead_stages(id) ON DELETE RESTRICT,
  to_stage_id UUID NOT NULL REFERENCES public.lead_stages(id) ON DELETE RESTRICT,
  from_agent_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  to_agent_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  from_do_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  to_do_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  change_type TEXT NOT NULL DEFAULT 'stage_change'
    CHECK (change_type IN ('created', 'stage_change', 'reassigned', 'note')),
  note TEXT,
  changed_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stage_history_lead_id ON public.lead_stage_history(lead_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_stage_history_changed_at ON public.lead_stage_history(changed_at DESC);

-- Auto-record lead creation, stage changes, and reassignments
CREATE OR REPLACE FUNCTION public.leads_after_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_id UUID;
BEGIN
  actor_id := COALESCE(auth.uid(), NEW.created_by, NEW.assigned_agent_id);

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.lead_stage_history (
      lead_id, from_stage_id, to_stage_id,
      to_agent_id, to_do_id, change_type, note, changed_by
    ) VALUES (
      NEW.id, NULL, NEW.stage_id,
      NEW.assigned_agent_id, NEW.do_id, 'created',
      'Lead created', actor_id
    );
  ELSE
    IF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
      INSERT INTO public.lead_stage_history (
        lead_id, from_stage_id, to_stage_id,
        from_agent_id, to_agent_id, from_do_id, to_do_id,
        change_type, note, changed_by
      ) VALUES (
        NEW.id, OLD.stage_id, NEW.stage_id,
        OLD.assigned_agent_id, NEW.assigned_agent_id, OLD.do_id, NEW.do_id,
        'stage_change', NULLIF(trim(COALESCE(current_setting('leadtrack.audit_note', true), '')), ''), actor_id
      );
    END IF;

    IF NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id
       OR NEW.do_id IS DISTINCT FROM OLD.do_id THEN
      INSERT INTO public.lead_stage_history (
        lead_id, from_stage_id, to_stage_id,
        from_agent_id, to_agent_id, from_do_id, to_do_id,
        change_type, note, changed_by
      ) VALUES (
        NEW.id, OLD.stage_id, NEW.stage_id,
        OLD.assigned_agent_id, NEW.assigned_agent_id, OLD.do_id, NEW.do_id,
        'reassigned', NULLIF(trim(COALESCE(current_setting('leadtrack.reassign_note', true), '')), ''), actor_id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leads_after_audit ON public.leads;
CREATE TRIGGER trg_leads_after_audit
  AFTER INSERT OR UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.leads_after_audit();

-- Prevent deleting a stage currently in use in leads or history
CREATE OR REPLACE FUNCTION public.prevent_stage_delete_in_use()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.leads WHERE stage_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete stage "%" because one or more leads are currently in this stage. Deactivate it instead.', OLD.name
      USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.lead_stage_history
    WHERE from_stage_id = OLD.id OR to_stage_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete stage "%" because it is referenced in lead stage history. Deactivate it instead.', OLD.name
      USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_stage_delete ON public.lead_stages;
CREATE TRIGGER trg_prevent_stage_delete
  BEFORE DELETE ON public.lead_stages
  FOR EACH ROW EXECUTE FUNCTION public.prevent_stage_delete_in_use();

-- -----------------------------------------------------------------------------
-- 10. Table: agent_visits
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  do_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  visit_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  visit_type TEXT NOT NULL DEFAULT 'in_person'
    CHECK (visit_type IN ('in_person', 'phone_call', 'video_call', 'home_visit', 'office_visit')),
  location TEXT,
  summary TEXT NOT NULL CHECK (char_length(trim(summary)) >= 2),
  outcome TEXT,
  next_follow_up_date DATE NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_visits_lead_id ON public.agent_visits(lead_id, visit_date DESC);
CREATE INDEX IF NOT EXISTS idx_agent_visits_do_id ON public.agent_visits(do_id);
CREATE INDEX IF NOT EXISTS idx_agent_visits_agent_id ON public.agent_visits(agent_id);

-- Auto-populate do_id / update lead last_activity_at on visit
CREATE OR REPLACE FUNCTION public.agent_visits_before_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  lead_rec RECORD;
BEGIN
  SELECT assigned_agent_id, do_id INTO lead_rec FROM public.leads WHERE id = NEW.lead_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found for visit.' USING ERRCODE = 'P0001';
  END IF;
  NEW.agent_id := COALESCE(NEW.agent_id, lead_rec.assigned_agent_id);
  NEW.do_id := lead_rec.do_id;
  NEW.created_by := COALESCE(NEW.created_by, auth.uid(), lead_rec.assigned_agent_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agent_visits_before_insert ON public.agent_visits;
CREATE TRIGGER trg_agent_visits_before_insert
  BEFORE INSERT ON public.agent_visits
  FOR EACH ROW EXECUTE FUNCTION public.agent_visits_before_insert();

CREATE OR REPLACE FUNCTION public.agent_visits_after_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.leads
  SET last_activity_at = GREATEST(last_activity_at, now()),
      next_follow_up_date = COALESCE(NEW.next_follow_up_date, next_follow_up_date),
      updated_at = now()
  WHERE id = NEW.lead_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agent_visits_after_insert ON public.agent_visits;
CREATE TRIGGER trg_agent_visits_after_insert
  AFTER INSERT ON public.agent_visits
  FOR EACH ROW EXECUTE FUNCTION public.agent_visits_after_insert();

-- -----------------------------------------------------------------------------
-- 11. Table: meetings
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  host_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  do_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(trim(title)) >= 2),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scheduled_for TIMESTAMPTZ NOT NULL,
  location_or_mode TEXT DEFAULT 'In-Person',
  agenda TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rescheduled', 'declined', 'completed', 'cancelled')),
  decline_reason TEXT NULL,
  reschedule_note TEXT NULL,
  outcome TEXT NULL,
  completed_at TIMESTAMPTZ NULL,
  responded_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  responded_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT meetings_decline_reason_required CHECK (
    status <> 'declined' OR char_length(trim(COALESCE(decline_reason, ''))) >= 3
  )
);

CREATE INDEX IF NOT EXISTS idx_meetings_lead_id ON public.meetings(lead_id);
CREATE INDEX IF NOT EXISTS idx_meetings_do_id ON public.meetings(do_id);
CREATE INDEX IF NOT EXISTS idx_meetings_host_id ON public.meetings(host_id);
CREATE INDEX IF NOT EXISTS idx_meetings_requested_by ON public.meetings(requested_by);
CREATE INDEX IF NOT EXISTS idx_meetings_status ON public.meetings(status);
CREATE INDEX IF NOT EXISTS idx_meetings_scheduled_for ON public.meetings(scheduled_for DESC);
CREATE INDEX IF NOT EXISTS idx_meetings_completed_at ON public.meetings(completed_at);

CREATE OR REPLACE FUNCTION public.meetings_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  lead_rec RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT do_id INTO lead_rec FROM public.leads WHERE id = NEW.lead_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Lead not found for meeting.' USING ERRCODE = 'P0001';
    END IF;
    NEW.do_id := lead_rec.do_id;
    NEW.requested_by := COALESCE(NEW.requested_by, auth.uid());
    IF NEW.host_id IS NULL THEN
      NEW.host_id := lead_rec.do_id;
    END IF;
  ELSE
    NEW.updated_at := now();
    IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
      NEW.completed_at := COALESCE(NEW.completed_at, now());
    END IF;
    IF NEW.status IN ('accepted', 'rescheduled', 'declined') AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.responded_by := COALESCE(auth.uid(), NEW.responded_by);
      NEW.responded_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meetings_before_write ON public.meetings;
CREATE TRIGGER trg_meetings_before_write
  BEFORE INSERT OR UPDATE ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.meetings_before_write();

CREATE OR REPLACE FUNCTION public.meetings_after_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    UPDATE public.leads
    SET last_activity_at = GREATEST(last_activity_at, now()),
        updated_at = now()
    WHERE id = NEW.lead_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meetings_after_update ON public.meetings;
CREATE TRIGGER trg_meetings_after_update
  AFTER UPDATE ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.meetings_after_update();

-- -----------------------------------------------------------------------------
-- 12. Table: monthly_targets
-- target_month is always normalized to the 1st day of the month (YYYY-MM-01)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.monthly_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  do_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  target_month DATE NOT NULL,
  leads_target INT NOT NULL DEFAULT 0 CHECK (leads_target >= 0),
  meetings_target INT NOT NULL DEFAULT 0 CHECK (meetings_target >= 0),
  policies_target INT NOT NULL DEFAULT 0 CHECK (policies_target >= 0),
  premium_target NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (premium_target >= 0),
  notes TEXT,
  set_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_monthly_targets_agent_month UNIQUE (agent_id, target_month)
);

CREATE INDEX IF NOT EXISTS idx_monthly_targets_month ON public.monthly_targets(target_month DESC);
CREATE INDEX IF NOT EXISTS idx_monthly_targets_do_id ON public.monthly_targets(do_id);

CREATE OR REPLACE FUNCTION public.monthly_targets_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  agent_do UUID;
BEGIN
  NEW.target_month := date_trunc('month', NEW.target_month)::date;
  SELECT do_id INTO agent_do FROM public.profiles WHERE id = NEW.agent_id AND role = 'agent';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Targets can only be assigned to valid agents.' USING ERRCODE = 'P0001';
  END IF;
  NEW.do_id := agent_do;
  NEW.set_by := COALESCE(auth.uid(), NEW.set_by);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_monthly_targets_before_write ON public.monthly_targets;
CREATE TRIGGER trg_monthly_targets_before_write
  BEFORE INSERT OR UPDATE ON public.monthly_targets
  FOR EACH ROW EXECUTE FUNCTION public.monthly_targets_before_write();

-- -----------------------------------------------------------------------------
-- 13. Security-Invoker View: leads_enriched
-- Inherits RLS policies strictly from underlying tables
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.leads_enriched
WITH (security_invoker = true) AS
SELECT
  l.*,
  s.name AS stage_name,
  s.slug AS stage_slug,
  s.color AS stage_color,
  s.sort_order AS stage_sort_order,
  s.is_terminal AS stage_is_terminal,
  s.is_won AS stage_is_won,
  s.is_lost AS stage_is_lost,
  p.name AS product_name,
  p.category AS product_category,
  src.name AS source_name,
  ag.full_name AS agent_name,
  ag.employee_code AS agent_code,
  ag.is_active AS agent_is_active,
  d.full_name AS do_name,
  d.employee_code AS do_code,
  GREATEST(0, floor(extract(epoch FROM (now() - l.last_activity_at)) / 86400)::int) AS days_since_activity,
  (NOT s.is_terminal AND l.last_activity_at < (now() - interval '14 days')) AS is_stale,
  (NOT s.is_terminal
    AND l.next_follow_up_date IS NOT NULL
    AND l.next_follow_up_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
  ) AS is_overdue
FROM public.leads l
JOIN public.lead_stages s ON s.id = l.stage_id
LEFT JOIN public.products p ON p.id = l.product_id
LEFT JOIN public.lead_sources src ON src.id = l.source_id
JOIN public.profiles ag ON ag.id = l.assigned_agent_id
JOIN public.profiles d ON d.id = l.do_id;

-- -----------------------------------------------------------------------------
-- 14. RPC: get_my_profile (returns NULL if inactive / unauthorized)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS TABLE (
  id UUID,
  full_name TEXT,
  email TEXT,
  mobile TEXT,
  role TEXT,
  do_id UUID,
  do_name TEXT,
  employee_code TEXT,
  is_active BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pr.id,
    pr.full_name,
    pr.email,
    pr.mobile,
    pr.role,
    pr.do_id,
    do_pr.full_name AS do_name,
    pr.employee_code,
    pr.is_active
  FROM public.profiles pr
  LEFT JOIN public.profiles do_pr ON do_pr.id = pr.do_id
  WHERE pr.id = auth.uid();
$$;

-- -----------------------------------------------------------------------------
-- 15. RPC: check_duplicate_mobile (scoped strictly to caller's DO team)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_duplicate_mobile(
  p_mobile TEXT,
  p_do_id UUID DEFAULT NULL,
  p_exclude_lead_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm TEXT;
  v_role TEXT;
  v_team_do UUID;
  v_rec RECORD;
BEGIN
  v_role := public.current_user_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Unauthorized or inactive account.' USING ERRCODE = '42501';
  END IF;

  v_norm := public.normalize_mobile(p_mobile);
  IF v_norm !~ '^[6-9][0-9]{9}$' THEN
    RETURN jsonb_build_object('valid', false, 'exists', false);
  END IF;

  IF v_role = 'master_admin' THEN
    v_team_do := p_do_id;
  ELSE
    v_team_do := public.current_user_do_id();
  END IF;

  IF v_team_do IS NULL THEN
    RETURN jsonb_build_object('valid', true, 'exists', false);
  END IF;

  SELECT l.id, l.customer_name, l.mobile, s.name AS stage_name, ag.full_name AS agent_name
  INTO v_rec
  FROM public.leads l
  JOIN public.lead_stages s ON s.id = l.stage_id
  JOIN public.profiles ag ON ag.id = l.assigned_agent_id
  WHERE l.do_id = v_team_do
    AND l.mobile = v_norm
    AND (p_exclude_lead_id IS NULL OR l.id <> p_exclude_lead_id)
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'valid', true,
      'exists', true,
      'lead', jsonb_build_object(
        'id', v_rec.id,
        'customer_name', v_rec.customer_name,
        'mobile', v_rec.mobile,
        'stage_name', v_rec.stage_name,
        'agent_name', v_rec.agent_name
      )
    );
  END IF;

  RETURN jsonb_build_object('valid', true, 'exists', false);
END;
$$;

-- -----------------------------------------------------------------------------
-- 16. RPC: reassign_lead (atomic, RBAC-checked, preserves history)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reassign_lead(
  p_lead_id UUID,
  p_new_agent_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS public.leads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_my_do UUID;
  v_lead public.leads;
  v_target public.profiles;
BEGIN
  v_role := public.current_user_role();
  IF v_role NOT IN ('master_admin', 'admin_do') THEN
    RAISE EXCEPTION 'Only Master Admin or Development Officer can reassign leads.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_new_agent_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target agent not found or is deactivated.' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'admin_do' THEN
    v_my_do := public.current_user_do_id();
    IF v_lead.do_id <> v_my_do THEN
      RAISE EXCEPTION 'You can only reassign leads within your own team.' USING ERRCODE = '42501';
    END IF;
    IF NOT (v_target.id = v_my_do OR (v_target.role = 'agent' AND v_target.do_id = v_my_do)) THEN
      RAISE EXCEPTION 'Target agent must belong to your own team.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_target.role = 'master_admin' THEN
    RAISE EXCEPTION 'Cannot assign a lead directly to Master Admin.' USING ERRCODE = 'P0001';
  END IF;

  -- Check mobile collision if changing DO team (Master Admin cross-team move)
  IF v_target.role = 'agent' AND v_target.do_id <> v_lead.do_id THEN
    IF EXISTS (SELECT 1 FROM public.leads WHERE do_id = v_target.do_id AND mobile = v_lead.mobile AND id <> v_lead.id) THEN
      RAISE EXCEPTION 'Destination DO team already has a lead with mobile %.', v_lead.mobile USING ERRCODE = '23505';
    END IF;
  END IF;

  PERFORM set_config('leadtrack.reassign_note', COALESCE(p_note, 'Lead reassigned'), true);

  UPDATE public.leads
  SET assigned_agent_id = v_target.id,
      do_id = CASE WHEN v_target.role = 'admin_do' THEN v_target.id ELSE v_target.do_id END,
      updated_at = now()
  WHERE id = p_lead_id
  RETURNING * INTO v_lead;

  UPDATE public.meetings
  SET do_id = v_lead.do_id,
      updated_at = now()
  WHERE lead_id = p_lead_id AND status IN ('pending', 'accepted', 'rescheduled');

  RETURN v_lead;
END;
$$;

-- -----------------------------------------------------------------------------
-- 17. RPC: reassign_agent (Master Admin only; preserves all leads & history)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reassign_agent(
  p_agent_id UUID,
  p_new_do_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_agent public.profiles;
  v_new_do public.profiles;
  v_moved_leads INT := 0;
  v_conflicts INT := 0;
  v_lead RECORD;
BEGIN
  IF NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Only Master Admin can reassign agents between DOs.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_agent FROM public.profiles WHERE id = p_agent_id AND role = 'agent' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agent not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_new_do FROM public.profiles WHERE id = p_new_do_id AND role = 'admin_do' AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target Development Officer not found or is deactivated.' USING ERRCODE = 'P0001';
  END IF;

  IF v_agent.do_id = p_new_do_id THEN
    RETURN jsonb_build_object('moved_leads', 0, 'conflicts', 0, 'message', 'Agent is already assigned to this DO.');
  END IF;

  -- Check for mobile number conflicts before moving
  SELECT count(*) INTO v_conflicts
  FROM public.leads src
  JOIN public.leads dst
    ON dst.do_id = p_new_do_id
   AND dst.mobile = src.mobile
  WHERE src.assigned_agent_id = p_agent_id
    AND src.do_id = v_agent.do_id;

  IF v_conflicts > 0 THEN
    RAISE EXCEPTION 'Cannot reassign agent yet: % lead(s) have mobile numbers that already exist in the target DO team. Resolve duplicates first.', v_conflicts
      USING ERRCODE = '23505';
  END IF;

  PERFORM set_config('leadtrack.reassign_note', format('Agent reassigned to DO %s', v_new_do.full_name), true);

  UPDATE public.profiles
  SET do_id = p_new_do_id,
      updated_at = now()
  WHERE id = p_agent_id;

  FOR v_lead IN
    SELECT id FROM public.leads WHERE assigned_agent_id = p_agent_id AND do_id = v_agent.do_id
  LOOP
    UPDATE public.leads
    SET do_id = p_new_do_id,
        updated_at = now()
    WHERE id = v_lead.id;
    v_moved_leads := v_moved_leads + 1;
  END LOOP;

  UPDATE public.meetings
  SET do_id = p_new_do_id,
      host_id = CASE WHEN host_id = v_agent.do_id THEN p_new_do_id ELSE host_id END,
      updated_at = now()
  WHERE requested_by = p_agent_id AND status IN ('pending', 'accepted', 'rescheduled');

  UPDATE public.monthly_targets
  SET do_id = p_new_do_id,
      updated_at = now()
  WHERE agent_id = p_agent_id AND target_month >= date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date;

  RETURN jsonb_build_object(
    'moved_leads', v_moved_leads,
    'conflicts', 0,
    'new_do_name', v_new_do.full_name
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 18. RPC: reorder_lead_stages & delete_lead_stage (Master Admin only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reorder_lead_stages(p_stage_ids UUID[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  i INT;
BEGIN
  IF NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Only Master Admin can reorder lead stages.' USING ERRCODE = '42501';
  END IF;

  FOR i IN 1 .. COALESCE(array_length(p_stage_ids, 1), 0) LOOP
    UPDATE public.lead_stages
    SET sort_order = i * 10,
        updated_at = now()
    WHERE id = p_stage_ids[i];
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_lead_stage(p_stage_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Only Master Admin can delete lead stages.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.lead_stages WHERE id = p_stage_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 19. RPC: sync_offline_lead (Idempotent via client_uuid + duplicate detection)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_offline_lead(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_client_uuid UUID;
  v_existing public.leads;
  v_dup RECORD;
  v_mobile TEXT;
  v_agent_id UUID;
  v_do_id UUID;
  v_stage_id UUID;
  v_role TEXT;
  v_new public.leads;
BEGIN
  v_role := public.current_user_role();
  IF v_role IS NULL THEN
    RETURN jsonb_build_object('status', 'unauthorized', 'message', 'Account is inactive or signed out.');
  END IF;

  v_client_uuid := (p_payload->>'client_uuid')::uuid;
  IF v_client_uuid IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'message', 'Missing client_uuid.');
  END IF;

  -- Idempotency check: if already synced, return success without duplicating!
  SELECT * INTO v_existing FROM public.leads WHERE client_uuid = v_client_uuid LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'already_synced', 'lead_id', v_existing.id, 'customer_name', v_existing.customer_name);
  END IF;

  v_mobile := public.normalize_mobile(p_payload->>'mobile');
  IF v_mobile !~ '^[6-9][0-9]{9}$' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'Invalid 10-digit mobile number.');
  END IF;

  v_agent_id := COALESCE(NULLIF(p_payload->>'assigned_agent_id', '')::uuid, auth.uid());
  IF v_role = 'agent' THEN
    v_agent_id := auth.uid();
    v_do_id := public.current_user_do_id();
  ELSIF v_role = 'admin_do' THEN
    v_do_id := public.current_user_do_id();
  ELSE
    v_do_id := NULLIF(p_payload->>'do_id', '')::uuid;
    IF v_do_id IS NULL THEN
      SELECT CASE WHEN role = 'admin_do' THEN id ELSE do_id END INTO v_do_id
      FROM public.profiles WHERE id = v_agent_id;
    END IF;
  END IF;

  -- Check duplicate mobile within DO team
  SELECT l.id, l.customer_name, ag.full_name AS agent_name, s.name AS stage_name
  INTO v_dup
  FROM public.leads l
  JOIN public.profiles ag ON ag.id = l.assigned_agent_id
  JOIN public.lead_stages s ON s.id = l.stage_id
  WHERE l.do_id = v_do_id AND l.mobile = v_mobile
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'duplicate_conflict',
      'message', format('Mobile %s already exists in your DO team (%s - %s, Stage: %s).', v_mobile, v_dup.customer_name, v_dup.agent_name, v_dup.stage_name),
      'existing_lead_id', v_dup.id,
      'existing_customer', v_dup.customer_name,
      'existing_agent', v_dup.agent_name,
      'existing_stage', v_dup.stage_name
    );
  END IF;

  v_stage_id := NULLIF(p_payload->>'stage_id', '')::uuid;
  IF v_stage_id IS NULL THEN
    SELECT id INTO v_stage_id FROM public.lead_stages WHERE slug = 'new' LIMIT 1;
  END IF;

  INSERT INTO public.leads (
    client_uuid,
    customer_name,
    mobile,
    area,
    occupation,
    source_id,
    product_id,
    stage_id,
    expected_premium,
    actual_premium,
    notes,
    next_follow_up_date,
    assigned_agent_id,
    do_id,
    created_by,
    created_at
  ) VALUES (
    v_client_uuid,
    p_payload->>'customer_name',
    v_mobile,
    NULLIF(trim(COALESCE(p_payload->>'area', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'occupation', '')), ''),
    NULLIF(p_payload->>'source_id', '')::uuid,
    NULLIF(p_payload->>'product_id', '')::uuid,
    v_stage_id,
    COALESCE(NULLIF(p_payload->>'expected_premium', '')::numeric, 0),
    COALESCE(NULLIF(p_payload->>'actual_premium', '')::numeric, 0),
    NULLIF(trim(COALESCE(p_payload->>'notes', '')), ''),
    NULLIF(p_payload->>'next_follow_up_date', '')::date,
    v_agent_id,
    v_do_id,
    auth.uid(),
    COALESCE(NULLIF(p_payload->>'created_at', '')::timestamptz, now())
  )
  RETURNING * INTO v_new;

  RETURN jsonb_build_object(
    'status', 'synced',
    'lead_id', v_new.id,
    'customer_name', v_new.customer_name
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'status', 'duplicate_conflict',
      'message', format('Mobile %s already exists in your DO team.', v_mobile)
    );
  WHEN OTHERS THEN
    RETURN jsonb_build_object('status', 'error', 'message', SQLERRM);
END;
$$;

-- -----------------------------------------------------------------------------
-- 20. RPC: get_targets_with_actuals (Asia/Kolkata monthly window)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_targets_with_actuals(
  p_month TEXT DEFAULT NULL,
  p_do_id UUID DEFAULT NULL,
  p_agent_id UUID DEFAULT NULL
)
RETURNS TABLE (
  agent_id UUID,
  agent_name TEXT,
  agent_code TEXT,
  agent_is_active BOOLEAN,
  do_id UUID,
  do_name TEXT,
  target_id UUID,
  target_month DATE,
  leads_target INT,
  leads_actual INT,
  meetings_target INT,
  meetings_actual INT,
  policies_target INT,
  policies_actual INT,
  premium_target NUMERIC,
  premium_actual NUMERIC,
  notes TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_month DATE;
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
BEGIN
  IF p_month IS NOT NULL AND p_month ~ '^[0-9]{4}-[0-9]{2}$' THEN
    v_month := (p_month || '-01')::date;
  ELSIF p_month IS NOT NULL AND p_month ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    v_month := date_trunc('month', p_month::date)::date;
  ELSE
    v_month := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  END IF;

  -- Strict Asia/Kolkata month boundaries converted to UTC TIMESTAMPTZ
  v_start := (v_month::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end := ((v_month + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata');

  RETURN QUERY
  SELECT
    ag.id AS agent_id,
    ag.full_name AS agent_name,
    ag.employee_code AS agent_code,
    ag.is_active AS agent_is_active,
    ag.do_id AS do_id,
    d.full_name AS do_name,
    mt.id AS target_id,
    v_month AS target_month,
    COALESCE(mt.leads_target, 0) AS leads_target,
    COALESCE((
      SELECT count(*)::int FROM public.leads l
      WHERE l.assigned_agent_id = ag.id
        AND l.created_at >= v_start
        AND l.created_at < v_end
    ), 0) AS leads_actual,
    COALESCE(mt.meetings_target, 0) AS meetings_target,
    COALESCE((
      SELECT count(*)::int FROM public.meetings m
      WHERE m.requested_by = ag.id
        AND m.status = 'completed'
        AND COALESCE(m.completed_at, m.scheduled_for) >= v_start
        AND COALESCE(m.completed_at, m.scheduled_for) < v_end
    ), 0) AS meetings_actual,
    COALESCE(mt.policies_target, 0) AS policies_target,
    COALESCE((
      SELECT count(*)::int FROM public.leads l
      JOIN public.lead_stages s ON s.id = l.stage_id
      WHERE l.assigned_agent_id = ag.id
        AND s.is_won = true
        AND COALESCE(l.policy_issued_at, l.updated_at) >= v_start
        AND COALESCE(l.policy_issued_at, l.updated_at) < v_end
    ), 0) AS policies_actual,
    COALESCE(mt.premium_target, 0)::numeric AS premium_target,
    COALESCE((
      SELECT COALESCE(sum(l.actual_premium), 0)::numeric FROM public.leads l
      JOIN public.lead_stages s ON s.id = l.stage_id
      WHERE l.assigned_agent_id = ag.id
        AND s.is_won = true
        AND COALESCE(l.policy_issued_at, l.updated_at) >= v_start
        AND COALESCE(l.policy_issued_at, l.updated_at) < v_end
    ), 0)::numeric AS premium_actual,
    mt.notes
  FROM public.profiles ag
  JOIN public.profiles d ON d.id = ag.do_id
  LEFT JOIN public.monthly_targets mt
    ON mt.agent_id = ag.id AND mt.target_month = v_month
  WHERE ag.role = 'agent'
    AND (p_do_id IS NULL OR ag.do_id = p_do_id)
    AND (p_agent_id IS NULL OR ag.id = p_agent_id)
  ORDER BY d.full_name, ag.full_name;
END;
$$;
