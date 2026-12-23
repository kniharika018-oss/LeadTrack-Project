-- =============================================================================
-- LeadTrack - Seed Data (Dummy Data Only)
-- -----------------------------------------------------------------------------
-- Step 1: Run this script after schema.sql and rls.sql to populate default
--         stages, products, and lead sources.
-- Step 2: Create Auth users in Supabase Dashboard -> Authentication -> Users
--         (or via the admin-users Edge Function), then replace the emails below
--         and run Step 2 DO/Agent/Lead sample data block.
--
-- Recommended dummy demo accounts (NO real credentials stored in repo):
--   Master Admin: admin@leadtrack.demo       (role: master_admin)
--   DO 1:         do.north@leadtrack.demo    (role: admin_do)
--   DO 2:         do.south@leadtrack.demo    (role: admin_do)
--   Agent 1A:     aarav@leadtrack.demo       (role: agent -> DO 1)
--   Agent 1B:     meera@leadtrack.demo       (role: agent -> DO 1)
--   Agent 1C:     rohan@leadtrack.demo       (role: agent -> DO 1)
--   Agent 2A:     kavya@leadtrack.demo       (role: agent -> DO 2)
--   Agent 2B:     siddharth@leadtrack.demo   (role: agent -> DO 2)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- STEP 1: Reference Data (Safe to re-run)
-- -----------------------------------------------------------------------------
INSERT INTO public.lead_stages (name, slug, sort_order, color, is_terminal, is_won, is_lost, is_system, is_active)
VALUES
  ('New',                'new',                10, '#2563EB', false, false, false, true, true),
  ('Contacted',          'contacted',          20, '#0891B2', false, false, false, true, true),
  ('Met',                'met',                30, '#7C3AED', false, false, false, true, true),
  ('Canvassing',         'canvassing',         40, '#D97706', false, false, false, true, true),
  ('DO Meeting',         'do_meeting',         50, '#EA580C', false, false, false, true, true),
  ('Proposal Submitted', 'proposal_submitted', 60, '#0D9488', false, false, false, true, true),
  ('Policy Issued',      'policy_issued',      70, '#145C45', true,  true,  false, true, true),
  ('Lost',               'lost',               80, '#DC2626', true,  false, true,  true, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  sort_order = EXCLUDED.sort_order,
  color = EXCLUDED.color,
  is_terminal = EXCLUDED.is_terminal,
  is_won = EXCLUDED.is_won,
  is_lost = EXCLUDED.is_lost;

INSERT INTO public.products (name, category, code, description, is_active)
VALUES
  ('Endowment Assurance Plan', 'Endowment',  'END-01', 'Combined protection and long-term savings plan (dummy catalog entry).', true),
  ('Term Shield Protection',   'Term',       'TRM-01', 'High-cover pure term life protection plan.', true),
  ('Whole Life Income Plan',   'Whole Life', 'WHL-01', 'Lifelong coverage with guaranteed annual survival benefit.', true),
  ('Child Future Scholar',     'Child',      'CHD-01', 'Education and milestone savings plan for children.', true),
  ('Retirement Annuity Plus',  'Pension',    'PEN-01', 'Deferred pension and guaranteed annuity income plan.', true),
  ('Money Back 20-Year',       'Money Back', 'MBK-01', 'Periodic survival payouts during the policy term.', true),
  ('Wealth Growth ULIP',       'ULIP',       'ULP-01', 'Market-linked insurance and wealth creation plan.', true)
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.lead_sources (name, description, is_active)
VALUES
  ('Referral',          'Existing policyholder or friend referral', true),
  ('Walk-in',           'Direct branch or office walk-in inquiry', true),
  ('Cold Call',         'Outbound prospecting phone call', true),
  ('Social Media',      'Enquiry via social channels or campaigns', true),
  ('Community Event',   'Housing society camp, seminar, or exhibition', true),
  ('Corporate Tie-up',  'HR desk or workplace financial literacy drive', true),
  ('Website Enquiry',   'Inbound online callback request', true)
ON CONFLICT (name) DO NOTHING;

-- -----------------------------------------------------------------------------
-- STEP 2: Sample Profiles, Leads, History, Visits, Meetings & Targets
-- Automatically executes only after matching auth.users emails exist!
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_admin UUID;
  v_do1 UUID;
  v_do2 UUID;
  v_ag1a UUID;
  v_ag1b UUID;
  v_ag1c UUID;
  v_ag2a UUID;
  v_ag2b UUID;

  s_new UUID; s_contacted UUID; s_met UUID; s_canvass UUID;
  s_do_mtg UUID; s_proposal UUID; s_issued UUID; s_lost UUID;

  p_end UUID; p_trm UUID; p_whl UUID; p_chd UUID; p_pen UUID; p_mbk UUID; p_ulp UUID;
  src_ref UUID; src_walk UUID; src_cold UUID; src_soc UUID; src_evt UUID; src_corp UUID;

  v_lead_id UUID;
  v_month DATE := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_prev_month DATE := (date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')) - interval '1 month')::date;
BEGIN
  SELECT id INTO v_admin FROM auth.users WHERE email = 'admin@leadtrack.demo';
  SELECT id INTO v_do1   FROM auth.users WHERE email = 'do.north@leadtrack.demo';
  SELECT id INTO v_do2   FROM auth.users WHERE email = 'do.south@leadtrack.demo';
  SELECT id INTO v_ag1a  FROM auth.users WHERE email = 'aarav@leadtrack.demo';
  SELECT id INTO v_ag1b  FROM auth.users WHERE email = 'meera@leadtrack.demo';
  SELECT id INTO v_ag1c  FROM auth.users WHERE email = 'rohan@leadtrack.demo';
  SELECT id INTO v_ag2a  FROM auth.users WHERE email = 'kavya@leadtrack.demo';
  SELECT id INTO v_ag2b  FROM auth.users WHERE email = 'siddharth@leadtrack.demo';

  IF v_admin IS NULL OR v_do1 IS NULL OR v_do2 IS NULL OR v_ag1a IS NULL THEN
    RAISE NOTICE 'Step 2 skipped: create demo auth.users first (see header comments in supabase/seed.sql). Reference stages/products/sources were seeded successfully.';
    RETURN;
  END IF;

  INSERT INTO public.profiles (id, full_name, email, mobile, role, do_id, employee_code, is_active)
  VALUES
    (v_admin, 'Ananya Kulkarni', 'admin@leadtrack.demo',     '9820000001', 'master_admin', NULL,  'MA-001', true),
    (v_do1,   'Vikram Deshmukh', 'do.north@leadtrack.demo',  '9820000011', 'admin_do',     NULL,  'DO-101', true),
    (v_do2,   'Sunita Nair',     'do.south@leadtrack.demo',  '9820000022', 'admin_do',     NULL,  'DO-102', true)
  ON CONFLICT (id) DO NOTHING;

  IF v_ag1a IS NOT NULL THEN
    INSERT INTO public.profiles (id, full_name, email, mobile, role, do_id, employee_code, is_active, created_by)
    VALUES (v_ag1a, 'Aarav Sharma', 'aarav@leadtrack.demo', '9820000101', 'agent', v_do1, 'AG-101', true, v_do1)
    ON CONFLICT (id) DO NOTHING;
  END IF;
  IF v_ag1b IS NOT NULL THEN
    INSERT INTO public.profiles (id, full_name, email, mobile, role, do_id, employee_code, is_active, created_by)
    VALUES (v_ag1b, 'Meera Joshi', 'meera@leadtrack.demo', '9820000102', 'agent', v_do1, 'AG-102', true, v_do1)
    ON CONFLICT (id) DO NOTHING;
  END IF;
  IF v_ag1c IS NOT NULL THEN
    INSERT INTO public.profiles (id, full_name, email, mobile, role, do_id, employee_code, is_active, created_by)
    VALUES (v_ag1c, 'Rohan Verma', 'rohan@leadtrack.demo', '9820000103', 'agent', v_do1, 'AG-103', true, v_do1)
    ON CONFLICT (id) DO NOTHING;
  END IF;
  IF v_ag2a IS NOT NULL THEN
    INSERT INTO public.profiles (id, full_name, email, mobile, role, do_id, employee_code, is_active, created_by)
    VALUES (v_ag2a, 'Kavya Menon', 'kavya@leadtrack.demo', '9820000201', 'agent', v_do2, 'AG-201', true, v_do2)
    ON CONFLICT (id) DO NOTHING;
  END IF;
  IF v_ag2b IS NOT NULL THEN
    INSERT INTO public.profiles (id, full_name, email, mobile, role, do_id, employee_code, is_active, created_by)
    VALUES (v_ag2b, 'Siddharth Rao', 'siddharth@leadtrack.demo', '9820000202', 'agent', v_do2, 'AG-202', true, v_do2)
    ON CONFLICT (id) DO NOTHING;
  END IF;

  -- Skip inserting duplicate sample leads if already seeded
  IF EXISTS (SELECT 1 FROM public.leads LIMIT 1) THEN
    RAISE NOTICE 'Leads table already contains records; skipping duplicate dummy leads.';
    RETURN;
  END IF;

  SELECT id INTO s_new FROM public.lead_stages WHERE slug = 'new';
  SELECT id INTO s_contacted FROM public.lead_stages WHERE slug = 'contacted';
  SELECT id INTO s_met FROM public.lead_stages WHERE slug = 'met';
  SELECT id INTO s_canvass FROM public.lead_stages WHERE slug = 'canvassing';
  SELECT id INTO s_do_mtg FROM public.lead_stages WHERE slug = 'do_meeting';
  SELECT id INTO s_proposal FROM public.lead_stages WHERE slug = 'proposal_submitted';
  SELECT id INTO s_issued FROM public.lead_stages WHERE slug = 'policy_issued';
  SELECT id INTO s_lost FROM public.lead_stages WHERE slug = 'lost';

  SELECT id INTO p_end FROM public.products WHERE code = 'END-01';
  SELECT id INTO p_trm FROM public.products WHERE code = 'TRM-01';
  SELECT id INTO p_whl FROM public.products WHERE code = 'WHL-01';
  SELECT id INTO p_chd FROM public.products WHERE code = 'CHD-01';
  SELECT id INTO p_pen FROM public.products WHERE code = 'PEN-01';
  SELECT id INTO p_mbk FROM public.products WHERE code = 'MBK-01';
  SELECT id INTO p_ulp FROM public.products WHERE code = 'ULP-01';

  SELECT id INTO src_ref FROM public.lead_sources WHERE name = 'Referral';
  SELECT id INTO src_walk FROM public.lead_sources WHERE name = 'Walk-in';
  SELECT id INTO src_cold FROM public.lead_sources WHERE name = 'Cold Call';
  SELECT id INTO src_soc FROM public.lead_sources WHERE name = 'Social Media';
  SELECT id INTO src_evt FROM public.lead_sources WHERE name = 'Community Event';
  SELECT id INTO src_corp FROM public.lead_sources WHERE name = 'Corporate Tie-up';

  -- Sample leads for DO 1 team
  INSERT INTO public.leads (customer_name, mobile, area, occupation, source_id, product_id, stage_id, expected_premium, actual_premium, notes, next_follow_up_date, assigned_agent_id, do_id, created_by, policy_issued_at, last_activity_at, created_at)
  VALUES
    ('Rajesh Patel',       '9811100001', 'Andheri West',  'Business Owner',    src_ref,  p_end, s_issued,    85000, 90000, 'Issued annual endowment policy with rider.', NULL, v_ag1a, v_do1, v_ag1a, now() - interval '3 days', now() - interval '3 days', now() - interval '22 days'),
    ('Neha Gupta',         '9811100002', 'Bandra East',   'Software Engineer', src_corp, p_trm, s_proposal,  42000, 0,     'Medical review completed, awaiting underwriting.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 2, v_ag1a, v_do1, v_ag1a, NULL, now() - interval '2 days', now() - interval '10 days'),
    ('Amitabh Chatterjee', '9811100003', 'Powai',         'Doctor',            src_ref,  p_pen, s_do_mtg,    150000, 0,    'Requested joint DO meeting to finalize annuity.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, v_ag1a, v_do1, v_ag1a, NULL, now() - interval '1 day', now() - interval '6 days'),
    ('Sonal Mehta',        '9811100004', 'Borivali West', 'Teacher',           src_cold, p_chd, s_contacted, 30000, 0,     'No response after initial brochure WhatsApp.', (now() AT TIME ZONE 'Asia/Kolkata')::date - 5, v_ag1a, v_do1, v_ag1a, NULL, now() - interval '18 days', now() - interval '20 days'),
    ('Deepak Malhotra',    '9811100005', 'Dadar West',    'Accountant',        src_walk, p_mbk, s_lost,      48000, 0,     'Chose competitor plan due to budget timing.', NULL, v_ag1a, v_do1, v_ag1a, NULL, now() - interval '25 days', now() - interval '30 days'),
    ('Prakash Iyer',       '9811100006', 'Thane West',    'Bank Manager',      src_evt,  p_whl, s_new,       65000, 0,     'Met at society camp, interested in lifelong income.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 3, v_ag1a, v_do1, v_ag1a, NULL, now() - interval '1 day', now() - interval '1 day'),
    ('Ritu Bansal',        '9811100007', 'Malad West',    'Architect',         src_soc,  p_ulp, s_met,       110000, 0,    'Reviewed 10-year projection chart.', (now() AT TIME ZONE 'Asia/Kolkata')::date - 2, v_ag1b, v_do1, v_ag1b, NULL, now() - interval '16 days', now() - interval '19 days'),
    ('Manoj Tiwari',       '9811100008', 'Goregaon East', 'Consultant',        src_ref,  p_end, s_issued,    72000, 75000, 'Policy bond delivered electronically.', NULL, v_ag1b, v_do1, v_ag1b, now() - interval '5 days', now() - interval '5 days', now() - interval '18 days'),
    ('Shreya Kapoor',      '9811100009', 'Kandivali East','Pharmacist',        src_walk, p_chd, s_canvass,   36000, 0,     'Comparing 15-year vs 18-year child term.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 4, v_ag1b, v_do1, v_ag1b, NULL, now() - interval '4 days', now() - interval '9 days'),
    ('Harshvardhan Joshi', '9811100010', 'Santacruz',     'CA Partner',        src_corp, p_pen, s_issued,    200000, 210000,'Previous month high-value policy issued.', NULL, v_ag1c, v_do1, v_ag1c, now() - interval '35 days', now() - interval '35 days', now() - interval '50 days')
  ON CONFLICT DO NOTHING;

  -- Sample leads for DO 2 team (note: same mobile 9811100001 intentionally allowed across DIFFERENT DO teams!)
  IF v_ag2a IS NOT NULL THEN
    INSERT INTO public.leads (customer_name, mobile, area, occupation, source_id, product_id, stage_id, expected_premium, actual_premium, notes, next_follow_up_date, assigned_agent_id, do_id, created_by, policy_issued_at, last_activity_at, created_at)
    VALUES
      ('Divya Krishnan',   '9822200001', 'Indiranagar',  'Product Manager', src_soc,  p_trm, s_issued,   55000, 58000, 'Completed e-KYC and first premium paid.', NULL, v_ag2a, v_do2, v_ag2a, now() - interval '4 days', now() - interval '4 days', now() - interval '14 days'),
      ('Karthik Reddy',    '9822200002', 'Koramangala',  'Startup Founder', src_ref,  p_ulp, s_do_mtg,   180000, 0,    'Second meeting scheduled with DO.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, v_ag2a, v_do2, v_ag2a, NULL, now() - interval '1 day', now() - interval '7 days'),
      ('Anjali Menon',     '9822200003', 'Jayanagar',    'Professor',       src_evt,  p_pen, s_new,      45000, 0,     'Asked for weekend call.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 5, v_ag2a, v_do2, v_ag2a, NULL, now() - interval '1 day', now() - interval '1 day'),
      ('Rajesh Patel (S)', '9811100001', 'Whitefield',   'Engineer',        src_cold, p_mbk, s_contacted,40000, 0,     'Independent South-team lead verifying cross-DO mobile isolation.', (now() AT TIME ZONE 'Asia/Kolkata')::date - 3, v_ag2b, v_do2, v_ag2b, NULL, now() - interval '15 days', now() - interval '16 days')
    ON CONFLICT DO NOTHING;
  END IF;

  -- Add sample visit & meeting
  SELECT id INTO v_lead_id FROM public.leads WHERE mobile = '9811100003' AND do_id = v_do1 LIMIT 1;
  IF v_lead_id IS NOT NULL THEN
    INSERT INTO public.agent_visits (lead_id, agent_id, do_id, visit_date, visit_type, location, summary, outcome, created_by)
    VALUES (v_lead_id, v_ag1a, v_do1, now() - interval '2 days', 'office_visit', 'Powai Clinic', 'Discussed retirement corpus requirements and tax benefits.', 'Requested DO illustration walkthrough', v_ag1a);

    INSERT INTO public.meetings (lead_id, requested_by, host_id, do_id, title, scheduled_for, location_or_mode, agenda, status)
    VALUES (v_lead_id, v_ag1a, v_do1, v_do1, 'Annuity Plan Closing Discussion', now() + interval '2 days', 'Video Call', 'Walk through pension payout schedule with Dr. Chatterjee.', 'accepted');
  END IF;

  -- Add completed DO meeting in current IST month (counts toward targets)
  SELECT id INTO v_lead_id FROM public.leads WHERE mobile = '9811100001' AND do_id = v_do1 LIMIT 1;
  IF v_lead_id IS NOT NULL THEN
    INSERT INTO public.meetings (lead_id, requested_by, host_id, do_id, title, scheduled_for, location_or_mode, agenda, status, outcome, completed_at, responded_by, responded_at)
    VALUES (v_lead_id, v_ag1a, v_do1, v_do1, 'Endowment Policy Finalization', now() - interval '4 days', 'In-Person', 'Finalize rider & premium frequency.', 'completed', 'Customer signed proposal form.', now() - interval '4 days', v_do1, now() - interval '5 days');
  END IF;

  -- Monthly targets for current month
  INSERT INTO public.monthly_targets (agent_id, do_id, target_month, leads_target, meetings_target, policies_target, premium_target, set_by, notes)
  VALUES
    (v_ag1a, v_do1, v_month, 15, 5, 3, 250000, v_do1, 'Q4 push target'),
    (v_ag1b, v_do1, v_month, 12, 4, 2, 180000, v_do1, 'Focus on child & term plans'),
    (v_ag1c, v_do1, v_month, 10, 3, 2, 200000, v_do1, 'Senior HNI referrals')
  ON CONFLICT (agent_id, target_month) DO NOTHING;

  IF v_ag2a IS NOT NULL THEN
    INSERT INTO public.monthly_targets (agent_id, do_id, target_month, leads_target, meetings_target, policies_target, premium_target, set_by, notes)
    VALUES
      (v_ag2a, v_do2, v_month, 14, 4, 3, 220000, v_do2, 'South zone corporate leads'),
      (v_ag2b, v_do2, v_month, 10, 3, 2, 150000, v_do2, 'Follow up pending prospects')
    ON CONFLICT (agent_id, target_month) DO NOTHING;
  END IF;

  -- Also add one previous month target row
  INSERT INTO public.monthly_targets (agent_id, do_id, target_month, leads_target, meetings_target, policies_target, premium_target, set_by, notes)
  VALUES (v_ag1c, v_do1, v_prev_month, 10, 3, 1, 180000, v_do1, 'Previous month completed target')
  ON CONFLICT (agent_id, target_month) DO NOTHING;

  RAISE NOTICE 'LeadTrack dummy seed data inserted successfully!';
END;
$$;
