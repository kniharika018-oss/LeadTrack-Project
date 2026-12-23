// =============================================================================
// LeadTrack Supabase Data Access Layer (Reusable, Paginated, RLS-backed)
// Also caches read-only reference metadata for offline lead entry.
// =============================================================================

import { getSupabaseClient } from './supabase-client.js';
import { getCachedData, setCachedData } from './db-offline.js';
import { DEFAULT_PAGE_SIZE } from './constants.js';
import { getCurrentISTMonth, getISTMonthRangeUTC, isNetworkError, normalizeMobile, shiftMonth } from './utils.js';

const CACHE_KEYS = {
  STAGES: 'ref_stages',
  PRODUCTS: 'ref_products',
  SOURCES: 'ref_sources',
  PROFILES: 'ref_profiles',
  LEADS_SNAPSHOT: 'leads_snapshot'
};

/**
 * Fetches reference metadata in parallel (stages, products, sources).
 */
export async function fetchReferenceData({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const [stages, products, sources] = await Promise.all([
      getCachedData(CACHE_KEYS.STAGES),
      getCachedData(CACHE_KEYS.PRODUCTS),
      getCachedData(CACHE_KEYS.SOURCES)
    ]);
    if (stages?.length && products?.length && sources?.length) {
      // Return cached quickly while online callers can explicitly pass forceRefresh
      return { stages, products, sources, fromCache: true };
    }
  }

  try {
    const supabase = await getSupabaseClient();
    const [stagesRes, productsRes, sourcesRes] = await Promise.all([
      supabase.from('lead_stages').select('*').order('sort_order', { ascending: true }).order('name', { ascending: true }),
      supabase.from('products').select('*').order('name', { ascending: true }),
      supabase.from('lead_sources').select('*').order('name', { ascending: true })
    ]);

    if (stagesRes.error) throw stagesRes.error;
    if (productsRes.error) throw productsRes.error;
    if (sourcesRes.error) throw sourcesRes.error;

    const stages = stagesRes.data || [];
    const products = productsRes.data || [];
    const sources = sourcesRes.data || [];

    await Promise.all([
      setCachedData(CACHE_KEYS.STAGES, stages),
      setCachedData(CACHE_KEYS.PRODUCTS, products),
      setCachedData(CACHE_KEYS.SOURCES, sources)
    ]);

    return { stages, products, sources, fromCache: false };
  } catch (err) {
    if (isNetworkError(err)) {
      const [stages, products, sources] = await Promise.all([
        getCachedData(CACHE_KEYS.STAGES),
        getCachedData(CACHE_KEYS.PRODUCTS),
        getCachedData(CACHE_KEYS.SOURCES)
      ]);
      return {
        stages: stages || [],
        products: products || [],
        sources: sources || [],
        fromCache: true
      };
    }
    throw err;
  }
}

export async function fetchVisibleProfiles() {
  try {
    const supabase = await getSupabaseClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, mobile, role, do_id, employee_code, is_active, deactivated_at, created_at')
      .order('role', { ascending: true })
      .order('full_name', { ascending: true });
    if (error) throw error;
    const rows = data || [];
    await setCachedData(CACHE_KEYS.PROFILES, rows);
    return rows;
  } catch (err) {
    if (isNetworkError(err)) {
      return (await getCachedData(CACHE_KEYS.PROFILES)) || [];
    }
    throw err;
  }
}

/**
 * Helper: applies shared lead filters to a PostgREST query builder.
 */
function applyLeadFilters(query, filters = {}) {
  let q = query;
  if (filters.search) {
    const s = String(filters.search).trim().replace(/[%,()]/g, '');
    if (s) {
      q = q.or(`customer_name.ilike.%${s}%,mobile.ilike.%${s}%,area.ilike.%${s}%,occupation.ilike.%${s}%`);
    }
  }
  if (filters.do_id) q = q.eq('do_id', filters.do_id);
  if (filters.agent_id) q = q.eq('assigned_agent_id', filters.agent_id);
  if (filters.stage_id) q = q.eq('stage_id', filters.stage_id);
  if (filters.stage_slug) q = q.eq('stage_slug', filters.stage_slug);
  if (filters.product_id) q = q.eq('product_id', filters.product_id);
  if (filters.source_id) q = q.eq('source_id', filters.source_id);
  if (filters.area) q = q.ilike('area', `%${String(filters.area).trim()}%`);
  if (filters.is_stale === true || filters.is_stale === 'true') q = q.eq('is_stale', true);
  if (filters.is_overdue === true || filters.is_overdue === 'true') q = q.eq('is_overdue', true);
  if (filters.date_from) {
    const startISO = new Date(`${filters.date_from}T00:00:00+05:30`).toISOString();
    q = q.gte('created_at', startISO);
  }
  if (filters.date_to) {
    const endISO = new Date(`${filters.date_to}T23:59:59.999+05:30`).toISOString();
    q = q.lte('created_at', endISO);
  }
  return q;
}

/**
 * Paginated leads query from security-invoker leads_enriched view.
 */
export async function fetchLeadsPaginated({ filters = {}, page = 1, pageSize = DEFAULT_PAGE_SIZE } = {}) {
  try {
    const supabase = await getSupabaseClient();
    const safePage = Math.max(1, Number(page) || 1);
    const safeSize = Math.max(1, Math.min(100, Number(pageSize) || DEFAULT_PAGE_SIZE));
    const fromIdx = (safePage - 1) * safeSize;
    const toIdx = fromIdx + safeSize - 1;

    let query = supabase
      .from('leads_enriched')
      .select('*', { count: 'exact' })
      .order('updated_at', { ascending: false })
      .range(fromIdx, toIdx);

    query = applyLeadFilters(query, filters);

    const { data, count, error } = await query;
    if (error) throw error;

    // Cache first unfiltered page for offline viewing
    const hasFilter = Object.values(filters).some((v) => v !== '' && v !== null && v !== undefined && v !== false);
    if (!hasFilter && safePage === 1) {
      await setCachedData(CACHE_KEYS.LEADS_SNAPSHOT, data || []);
    }

    const total = Number.isFinite(count) ? count : (data?.length || 0);
    return {
      rows: data || [],
      total,
      page: safePage,
      pageSize: safeSize,
      totalPages: Math.max(1, Math.ceil(total / safeSize)),
      from: total === 0 ? 0 : fromIdx + 1,
      to: Math.min(total, fromIdx + (data?.length || 0)),
      fromCache: false
    };
  } catch (err) {
    if (isNetworkError(err)) {
      const cached = (await getCachedData(CACHE_KEYS.LEADS_SNAPSHOT)) || [];
      return {
        rows: cached,
        total: cached.length,
        page: 1,
        pageSize: cached.length || DEFAULT_PAGE_SIZE,
        totalPages: 1,
        from: cached.length ? 1 : 0,
        to: cached.length,
        fromCache: true
      };
    }
    throw err;
  }
}

/**
 * Fetches all matching filtered leads (up to 5,000) for accurate CSV export & filtered totals.
 */
export async function fetchLeadsForReport(filters = {}) {
  const supabase = await getSupabaseClient();
  let query = supabase
    .from('leads_enriched')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(5000);
  query = applyLeadFilters(query, filters);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function fetchDistinctAreas() {
  try {
    const supabase = await getSupabaseClient();
    const { data, error } = await supabase
      .from('leads_enriched')
      .select('area')
      .not('area', 'is', null)
      .limit(1000);
    if (error) throw error;
    const set = new Set((data || []).map((r) => String(r.area || '').trim()).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export async function fetchLeadDetail(leadId) {
  const supabase = await getSupabaseClient();
  const [leadRes, historyRes, visitsRes, meetingsRes] = await Promise.all([
    supabase.from('leads_enriched').select('*').eq('id', leadId).single(),
    supabase
      .from('lead_stage_history')
      .select(`
        *,
        from_stage:from_stage_id(name, color),
        to_stage:to_stage_id(name, color),
        actor:changed_by(full_name, role),
        from_agent:from_agent_id(full_name),
        to_agent:to_agent_id(full_name)
      `)
      .eq('lead_id', leadId)
      .order('changed_at', { ascending: false }),
    supabase
      .from('agent_visits')
      .select('*, agent:agent_id(full_name)')
      .eq('lead_id', leadId)
      .order('visit_date', { ascending: false }),
    supabase
      .from('meetings')
      .select('*, host:host_id(full_name), requester:requested_by(full_name)')
      .eq('lead_id', leadId)
      .order('scheduled_for', { ascending: false })
  ]);

  if (leadRes.error) throw leadRes.error;
  return {
    lead: leadRes.data,
    history: historyRes.data || [],
    visits: visitsRes.data || [],
    meetings: meetingsRes.data || []
  };
}

export async function checkDuplicateMobile(mobile, doId = null, excludeLeadId = null) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.rpc('check_duplicate_mobile', {
    p_mobile: normalizeMobile(mobile),
    p_do_id: doId || null,
    p_exclude_lead_id: excludeLeadId || null
  });
  if (error) throw error;
  return data;
}

export async function createLeadOnline(payload) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase
    .from('leads')
    .insert({
      client_uuid: payload.client_uuid || null,
      customer_name: String(payload.customer_name || '').trim(),
      mobile: normalizeMobile(payload.mobile),
      area: payload.area?.trim() || null,
      occupation: payload.occupation?.trim() || null,
      source_id: payload.source_id || null,
      product_id: payload.product_id || null,
      stage_id: payload.stage_id,
      expected_premium: Number(payload.expected_premium) || 0,
      actual_premium: Number(payload.actual_premium) || 0,
      notes: payload.notes?.trim() || null,
      next_follow_up_date: payload.next_follow_up_date || null,
      assigned_agent_id: payload.assigned_agent_id,
      do_id: payload.do_id
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateLead(leadId, patch) {
  const supabase = await getSupabaseClient();
  const cleanPatch = { ...patch };
  if (cleanPatch.mobile !== undefined) cleanPatch.mobile = normalizeMobile(cleanPatch.mobile);
  const { data, error } = await supabase
    .from('leads')
    .update(cleanPatch)
    .eq('id', leadId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteLead(leadId) {
  const supabase = await getSupabaseClient();
  const { error } = await supabase.from('leads').delete().eq('id', leadId);
  if (error) throw error;
}

export async function reassignLead(leadId, newAgentId, note = '') {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.rpc('reassign_lead', {
    p_lead_id: leadId,
    p_new_agent_id: newAgentId,
    p_note: note || null
  });
  if (error) throw error;
  return data;
}

export async function addAgentVisit(payload) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase
    .from('agent_visits')
    .insert({
      lead_id: payload.lead_id,
      visit_date: payload.visit_date || new Date().toISOString(),
      visit_type: payload.visit_type || 'in_person',
      location: payload.location?.trim() || null,
      summary: String(payload.summary || '').trim(),
      outcome: payload.outcome?.trim() || null,
      next_follow_up_date: payload.next_follow_up_date || null
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function syncOfflineLeadRPC(payload) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_offline_lead', { p_payload: payload });
  if (error) throw error;
  return data;
}

// -----------------------------------------------------------------------------
// Meetings API
// -----------------------------------------------------------------------------
export async function fetchMeetings({ status = '', do_id = '', agent_id = '' } = {}) {
  const supabase = await getSupabaseClient();
  let query = supabase
    .from('meetings')
    .select(`
      *,
      lead:lead_id(id, customer_name, mobile, area, stage_id),
      requester:requested_by(id, full_name, employee_code),
      host:host_id(id, full_name, role),
      do_user:do_id(id, full_name)
    `)
    .order('scheduled_for', { ascending: false })
    .limit(500);
  if (status) query = query.eq('status', status);
  if (do_id) query = query.eq('do_id', do_id);
  if (agent_id) query = query.eq('requested_by', agent_id);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function createMeetingRequest(payload) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase
    .from('meetings')
    .insert({
      lead_id: payload.lead_id,
      host_id: payload.host_id,
      title: String(payload.title || '').trim(),
      scheduled_for: payload.scheduled_for,
      location_or_mode: payload.location_or_mode || 'In-Person',
      agenda: payload.agenda?.trim() || null,
      status: 'pending'
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateMeeting(meetingId, patch) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase
    .from('meetings')
    .update(patch)
    .eq('id', meetingId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

// -----------------------------------------------------------------------------
// Targets API (Asia/Kolkata)
// -----------------------------------------------------------------------------
export async function fetchTargetsWithActuals({ month = getCurrentISTMonth(), doId = null, agentId = null } = {}) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.rpc('get_targets_with_actuals', {
    p_month: month,
    p_do_id: doId || null,
    p_agent_id: agentId || null
  });
  if (error) throw error;
  return data || [];
}

export async function upsertMonthlyTarget(payload) {
  const supabase = await getSupabaseClient();
  const monthDate = `${String(payload.target_month).slice(0, 7)}-01`;
  const { data, error } = await supabase
    .from('monthly_targets')
    .upsert({
      agent_id: payload.agent_id,
      do_id: payload.do_id,
      target_month: monthDate,
      leads_target: Math.max(0, Number(payload.leads_target) || 0),
      meetings_target: Math.max(0, Number(payload.meetings_target) || 0),
      policies_target: Math.max(0, Number(payload.policies_target) || 0),
      premium_target: Math.max(0, Number(payload.premium_target) || 0),
      notes: payload.notes?.trim() || null
    }, { onConflict: 'agent_id,target_month' })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

// -----------------------------------------------------------------------------
// Team Management (via secure server-side Edge Function for Auth user creation/ban)
// -----------------------------------------------------------------------------
export async function invokeAdminUsersFunction(body) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) {
    let message = error.message || 'Team management action failed.';
    try {
      const ctx = await error.context?.json?.();
      if (ctx?.error) message = ctx.error;
    } catch {
      // Ignore context parse failure
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function reassignAgentToDo(agentId, newDoId) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.rpc('reassign_agent', {
    p_agent_id: agentId,
    p_new_do_id: newDoId
  });
  if (error) throw error;
  return data;
}

// -----------------------------------------------------------------------------
// Master Admin Config CRUD: Products, Lead Sources, Lead Stages
// -----------------------------------------------------------------------------
export async function saveProduct(payload, id = null) {
  const supabase = await getSupabaseClient();
  const row = {
    name: String(payload.name || '').trim(),
    category: String(payload.category || 'Endowment').trim(),
    code: payload.code?.trim() || null,
    description: payload.description?.trim() || null,
    is_active: payload.is_active !== false
  };
  const res = id
    ? await supabase.from('products').update(row).eq('id', id).select('*').single()
    : await supabase.from('products').insert(row).select('*').single();
  if (res.error) throw res.error;
  return res.data;
}

export async function saveLeadSource(payload, id = null) {
  const supabase = await getSupabaseClient();
  const row = {
    name: String(payload.name || '').trim(),
    description: payload.description?.trim() || null,
    is_active: payload.is_active !== false
  };
  const res = id
    ? await supabase.from('lead_sources').update(row).eq('id', id).select('*').single()
    : await supabase.from('lead_sources').insert(row).select('*').single();
  if (res.error) throw res.error;
  return res.data;
}

export async function saveLeadStage(payload, id = null) {
  const supabase = await getSupabaseClient();
  const row = {
    name: String(payload.name || '').trim(),
    color: payload.color || '#145C45',
    is_active: payload.is_active !== false
  };
  if (!id) {
    row.slug = payload.slug;
    row.sort_order = Number(payload.sort_order) || 90;
    row.is_terminal = Boolean(payload.is_terminal);
    row.is_won = Boolean(payload.is_won);
    row.is_lost = Boolean(payload.is_lost);
  }
  const res = id
    ? await supabase.from('lead_stages').update(row).eq('id', id).select('*').single()
    : await supabase.from('lead_stages').insert(row).select('*').single();
  if (res.error) throw res.error;
  return res.data;
}

export async function reorderLeadStages(stageIds) {
  const supabase = await getSupabaseClient();
  const { error } = await supabase.rpc('reorder_lead_stages', { p_stage_ids: stageIds });
  if (error) throw error;
}

export async function deleteLeadStage(stageId) {
  const supabase = await getSupabaseClient();
  const { error } = await supabase.rpc('delete_lead_stage', { p_stage_id: stageId });
  if (error) throw error;
}

// -----------------------------------------------------------------------------
// Dashboard Aggregation Helper (Strictly RLS-scoped!)
// -----------------------------------------------------------------------------
export async function fetchDashboardBundle({ month = getCurrentISTMonth(), doId = null, agentId = null } = {}) {
  const [leads, meetings, targets, ref] = await Promise.all([
    fetchLeadsForReport({ do_id: doId || '', agent_id: agentId || '' }),
    fetchMeetings({ do_id: doId || '', agent_id: agentId || '' }),
    fetchTargetsWithActuals({ month, doId, agentId }),
    fetchReferenceData({ forceRefresh: false })
  ]);

  const monthRange = getISTMonthRangeUTC(month);
  const completedMeetingsMonth = meetings.filter((m) => {
    if (m.status !== 'completed') return false;
    const t = m.completed_at || m.scheduled_for;
    return t && t >= monthRange.startISO && t < monthRange.endISO;
  }).length;

  const monthlySeries = [];
  for (let i = -5; i <= 0; i++) {
    const mStr = shiftMonth(month, i);
    const range = getISTMonthRangeUTC(mStr);
    const issued = leads.filter((l) => {
      if (!l.stage_is_won) return false;
      const t = l.policy_issued_at || l.updated_at;
      return t && t >= range.startISO && t < range.endISO;
    });
    monthlySeries.push({
      month: mStr,
      policies: issued.length,
      premium: issued.reduce((sum, l) => sum + (Number(l.actual_premium) || 0), 0)
    });
  }

  return {
    leads,
    meetings,
    targets,
    stages: ref.stages,
    completedMeetingsMonth,
    monthlySeries,
    month
  };
}
