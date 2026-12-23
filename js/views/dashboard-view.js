// =============================================================================
// LeadTrack Role-Based Dashboard View
// Displays KPIs (clickable -> opens filtered leads list), 4 charts,
// Monthly Target vs Actual (Asia/Kolkata), and Stale/Overdue alerts.
// =============================================================================

import { fetchDashboardBundle } from '../api.js';
import {
  renderDonutChart,
  renderMonthlyBarChart,
  renderAgentComparisonChart,
  renderFunnelChart
} from '../charts.js';
import {
  calcAchievementPct,
  escapeHtml,
  formatCurrency,
  formatMonthLabel,
  getCurrentISTMonth,
  safeNumber
} from '../utils.js';
import { renderEmptyState, renderErrorState, renderLoadingState } from '../ui.js';
import { getRoleLabel } from '../auth.js';

export function computeDashboardKPIs(leads, completedMeetingsMonth = 0, targets = []) {
  const list = Array.isArray(leads) ? leads : [];
  const totalLeads = list.length;
  const newLeads = list.filter((l) => l.stage_slug === 'new').length;
  const contactedLeads = list.filter((l) => l.stage_slug === 'contacted').length;
  const policiesIssued = list.filter((l) => l.stage_is_won === true || l.stage_slug === 'policy_issued').length;
  const lostLeads = list.filter((l) => l.stage_is_lost === true || l.stage_slug === 'lost').length;
  const staleLeads = list.filter((l) => l.is_stale === true).length;
  const overdueFollowups = list.filter((l) => l.is_overdue === true).length;

  const expectedPremium = list
    .filter((l) => !l.stage_is_lost && l.stage_slug !== 'lost')
    .reduce((sum, l) => sum + safeNumber(l.expected_premium, 0), 0);

  const actualPremium = list
    .filter((l) => l.stage_is_won === true || l.stage_slug === 'policy_issued')
    .reduce((sum, l) => sum + safeNumber(l.actual_premium, 0), 0);

  const targetTotals = (targets || []).reduce(
    (acc, t) => ({
      leads_target: acc.leads_target + safeNumber(t.leads_target, 0),
      leads_actual: acc.leads_actual + safeNumber(t.leads_actual, 0),
      meetings_target: acc.meetings_target + safeNumber(t.meetings_target, 0),
      meetings_actual: acc.meetings_actual + safeNumber(t.meetings_actual, 0),
      policies_target: acc.policies_target + safeNumber(t.policies_target, 0),
      policies_actual: acc.policies_actual + safeNumber(t.policies_actual, 0),
      premium_target: acc.premium_target + safeNumber(t.premium_target, 0),
      premium_actual: acc.premium_actual + safeNumber(t.premium_actual, 0)
    }),
    {
      leads_target: 0, leads_actual: 0,
      meetings_target: 0, meetings_actual: 0,
      policies_target: 0, policies_actual: 0,
      premium_target: 0, premium_actual: 0
    }
  );

  return {
    totalLeads,
    newLeads,
    contactedLeads,
    meetingsCompleted: safeNumber(completedMeetingsMonth, 0),
    policiesIssued,
    lostLeads,
    staleLeads,
    overdueFollowups,
    expectedPremium,
    actualPremium,
    targetTotals
  };
}

function progressClass(pct) {
  if (pct >= 80) return 'good';
  if (pct >= 45) return 'warn';
  return 'low';
}

function targetBarHtml(label, actual, target, isCurrency = false) {
  const pct = calcAchievementPct(actual, target);
  const barWidth = Math.min(100, pct);
  const displayActual = isCurrency ? formatCurrency(actual, true) : safeNumber(actual, 0);
  const displayTarget = isCurrency ? formatCurrency(target, true) : safeNumber(target, 0);

  return `
    <div class="progress-wrap">
      <div class="progress-meta">
        <span style="font-weight:600;">${escapeHtml(label)}</span>
        <span class="muted">${escapeHtml(displayActual)} / ${escapeHtml(displayTarget)} · <strong>${pct}%</strong></span>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${progressClass(pct)}" style="width:${barWidth}%;"></div>
      </div>
    </div>
  `;
}

export async function renderDashboardView(ctx) {
  const { container, profile, navigate, state } = ctx;
  const selectedMonth = state.dashboardMonth || getCurrentISTMonth();
  const isOffline = !navigator.onLine;

  container.innerHTML = renderLoadingState('Loading dashboard metrics...');

  if (isOffline) {
    container.innerHTML = renderEmptyState({
      title: 'Dashboard unavailable offline',
      description: 'Live charts and role KPIs require internet. You can still add and queue new customer leads from the Leads tab.',
      actionLabel: 'Go to Leads',
      actionId: 'dash-go-leads-offline'
    });
    container.querySelector('#dash-go-leads-offline')?.addEventListener('click', () => navigate('leads'));
    return;
  }

  let bundle;
  try {
    bundle = await fetchDashboardBundle({
      month: selectedMonth,
      doId: profile.role === 'admin_do' ? profile.id : null,
      agentId: profile.role === 'agent' ? profile.id : null
    });
  } catch (err) {
    container.innerHTML = renderErrorState(err?.message || 'Could not load dashboard metrics.', 'dash-retry');
    container.querySelector('#dash-retry')?.addEventListener('click', () => renderDashboardView(ctx));
    return;
  }

  const { leads, stages, completedMeetingsMonth, monthlySeries, targets, meetings } = bundle;
  const kpi = computeDashboardKPIs(leads, completedMeetingsMonth, targets);
  const pendingMeetings = meetings.filter((m) => m.status === 'pending').length;

  const scopeLabel =
    profile.role === 'master_admin'
      ? 'Organization-wide Overview'
      : profile.role === 'admin_do'
        ? `Team Overview (${profile.full_name})`
        : `Personal Overview (${profile.full_name})`;

  // Build stage distribution
  const stageMap = new Map();
  for (const s of stages) {
    stageMap.set(s.id, { stage_id: s.id, name: s.name, slug: s.slug, color: s.color, sort_order: s.sort_order, is_lost: s.is_lost, count: 0 });
  }
  for (const l of leads) {
    const entry = stageMap.get(l.stage_id);
    if (entry) entry.count++;
  }
  const stageDistribution = Array.from(stageMap.values()).sort((a, b) => a.sort_order - b.sort_order);
  const funnelSteps = stageDistribution.filter((s) => !s.is_lost && (s.count > 0 || s.slug !== 'custom'));

  // Build agent comparison rows
  const agentStats = new Map();
  for (const l of leads) {
    const key = l.assigned_agent_id;
    const prev = agentStats.get(key) || { name: l.agent_name || 'Agent', leads: 0, policies: 0, premium: 0 };
    prev.leads += 1;
    if (l.stage_is_won || l.stage_slug === 'policy_issued') {
      prev.policies += 1;
      prev.premium += safeNumber(l.actual_premium, 0);
    }
    agentStats.set(key, prev);
  }
  const agentRows = Array.from(agentStats.values());

  container.innerHTML = `
    <div class="stack-lg">
      <div class="row-between">
        <div>
          <h2 style="font-size:1.2rem;font-weight:800;letter-spacing:-0.02em;">${escapeHtml(scopeLabel)}</h2>
          <p class="muted" style="font-size:0.84rem;">${escapeHtml(getRoleLabel(profile.role))} · Reporting month: <strong>${escapeHtml(formatMonthLabel(selectedMonth))}</strong> (Asia/Kolkata)</p>
        </div>
        <div class="row-wrap">
          <label for="dash-month-picker" class="sr-only">Reporting Month</label>
          <input id="dash-month-picker" type="month" class="input" value="${escapeHtml(selectedMonth)}" style="width:auto;" />
          <button type="button" id="dash-refresh-btn" class="btn btn-outline btn-sm">Refresh</button>
        </div>
      </div>

      ${kpi.staleLeads > 0 || kpi.overdueFollowups > 0 || pendingMeetings > 0 ? `
        <div class="row-wrap" style="gap:10px;">
          ${kpi.staleLeads > 0 ? `<button type="button" class="banner banner-warning" style="flex:1;min-width:220px;cursor:pointer;text-align:left;" data-nav-filter="stale"><span><strong>${kpi.staleLeads} stale lead${kpi.staleLeads === 1 ? '' : 's'}</strong> with no activity for 14+ days</span><span class="badge badge-stale">View →</span></button>` : ''}
          ${kpi.overdueFollowups > 0 ? `<button type="button" class="banner banner-danger" style="flex:1;min-width:220px;cursor:pointer;text-align:left;" data-nav-filter="overdue"><span><strong>${kpi.overdueFollowups} overdue follow-up${kpi.overdueFollowups === 1 ? '' : 's'}</strong> past due date</span><span class="badge badge-danger">View →</span></button>` : ''}
          ${pendingMeetings > 0 ? `<button type="button" class="banner banner-info" style="flex:1;min-width:220px;cursor:pointer;text-align:left;" id="dash-pending-meetings"><span><strong>${pendingMeetings} pending meeting request${pendingMeetings === 1 ? '' : 's'}</strong></span><span class="badge badge-info">Review →</span></button>` : ''}
        </div>
      ` : ''}

      <section class="kpi-grid" aria-label="Dashboard statistics">
        <button type="button" class="kpi-card kpi-primary clickable" data-kpi-filter="all">
          <span class="kpi-label">Total Leads <span>→</span></span>
          <span class="kpi-value">${kpi.totalLeads}</span>
          <span class="kpi-meta">Click to view all leads</span>
        </button>

        <button type="button" class="kpi-card clickable" data-kpi-filter="stage:new">
          <span class="kpi-label">New Leads <span>→</span></span>
          <span class="kpi-value">${kpi.newLeads}</span>
          <span class="kpi-meta">Awaiting first contact</span>
        </button>

        <button type="button" class="kpi-card clickable" data-kpi-filter="stage:contacted">
          <span class="kpi-label">Contacted <span>→</span></span>
          <span class="kpi-value">${kpi.contactedLeads}</span>
          <span class="kpi-meta">In active outreach</span>
        </button>

        <button type="button" class="kpi-card clickable" id="kpi-meetings-card">
          <span class="kpi-label">Meetings Completed <span>→</span></span>
          <span class="kpi-value">${kpi.meetingsCompleted}</span>
          <span class="kpi-meta">In ${escapeHtml(formatMonthLabel(selectedMonth))}</span>
        </button>

        <button type="button" class="kpi-card kpi-success clickable" data-kpi-filter="stage:policy_issued">
          <span class="kpi-label">Policies Issued <span>→</span></span>
          <span class="kpi-value">${kpi.policiesIssued}</span>
          <span class="kpi-meta">Closed won policies</span>
        </button>

        <button type="button" class="kpi-card kpi-danger clickable" data-kpi-filter="stage:lost">
          <span class="kpi-label">Lost Leads <span>→</span></span>
          <span class="kpi-value">${kpi.lostLeads}</span>
          <span class="kpi-meta">Excluded from stale count</span>
        </button>

        <button type="button" class="kpi-card kpi-stale clickable" data-kpi-filter="stale">
          <span class="kpi-label">Stale Leads (14d+) <span>→</span></span>
          <span class="kpi-value">${kpi.staleLeads}</span>
          <span class="kpi-meta">Needs follow-up action</span>
        </button>

        <button type="button" class="kpi-card clickable" data-kpi-filter="all">
          <span class="kpi-label">Expected Premium</span>
          <span class="kpi-value" style="font-size:1.3rem;">${escapeHtml(formatCurrency(kpi.expectedPremium, true))}</span>
          <span class="kpi-meta">${escapeHtml(formatCurrency(kpi.expectedPremium))}</span>
        </button>

        <button type="button" class="kpi-card kpi-success clickable" data-kpi-filter="stage:policy_issued">
          <span class="kpi-label">Actual Premium</span>
          <span class="kpi-value" style="font-size:1.3rem;">${escapeHtml(formatCurrency(kpi.actualPremium, true))}</span>
          <span class="kpi-meta">${escapeHtml(formatCurrency(kpi.actualPremium))}</span>
        </button>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Monthly Target vs Actual (${escapeHtml(formatMonthLabel(selectedMonth))})</h3>
            <p class="card-subtitle">Calculated using Asia/Kolkata (IST) calendar month boundaries</p>
          </div>
          <button type="button" id="dash-open-targets" class="btn btn-secondary btn-sm">Open Targets</button>
        </div>
        <div class="card-body">
          ${kpi.targetTotals.leads_target > 0 || kpi.targetTotals.meetings_target > 0 || kpi.targetTotals.policies_target > 0 || kpi.targetTotals.premium_target > 0
            ? `
              <div class="target-grid">
                ${targetBarHtml('Leads Added', kpi.targetTotals.leads_actual, kpi.targetTotals.leads_target)}
                ${targetBarHtml('Meetings Held', kpi.targetTotals.meetings_actual, kpi.targetTotals.meetings_target)}
                ${targetBarHtml('Policies Issued', kpi.targetTotals.policies_actual, kpi.targetTotals.policies_target)}
                ${targetBarHtml('Actual Annual Premium', kpi.targetTotals.premium_actual, kpi.targetTotals.premium_target, true)}
              </div>
            `
            : `<p class="muted" style="font-size:0.88rem;">No monthly targets have been set for ${escapeHtml(formatMonthLabel(selectedMonth))} yet.</p>`
          }
        </div>
      </section>

      ${leads.length === 0 ? `
        <div class="card">
          ${renderEmptyState({
            title: 'No leads in this workspace yet',
            description: 'Add your first customer lead to unlock charts, stage distribution, conversion funnel, and performance tracking.',
            actionLabel: '+ Add First Lead',
            actionId: 'dash-add-first-lead'
          })}
        </div>
      ` : `
        <section class="charts-grid">
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Lead Stage Distribution</h3>
                <p class="card-subtitle">Click a stage slice or legend item to filter leads</p>
              </div>
            </div>
            <div class="card-body chart-canvas-wrap" id="chart-stage-donut"></div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Monthly Policy Performance</h3>
                <p class="card-subtitle">Last 6 months · Actual premium &amp; policies issued</p>
              </div>
            </div>
            <div class="card-body chart-canvas-wrap" id="chart-monthly-policy"></div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">${profile.role === 'agent' ? 'My Output Summary' : 'Agent Performance Comparison'}</h3>
                <p class="card-subtitle">Based on visible leads and issued policies</p>
              </div>
            </div>
            <div class="card-body chart-canvas-wrap" id="chart-agent-compare"></div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Conversion Funnel</h3>
                <p class="card-subtitle">Active pipeline progression across stages</p>
              </div>
            </div>
            <div class="card-body chart-canvas-wrap" id="chart-funnel"></div>
          </div>
        </section>
      `}
    </div>
  `;

  // Wire controls
  container.querySelector('#dash-month-picker')?.addEventListener('change', (e) => {
    state.dashboardMonth = e.target.value || getCurrentISTMonth();
    renderDashboardView(ctx);
  });
  container.querySelector('#dash-refresh-btn')?.addEventListener('click', () => renderDashboardView(ctx));
  container.querySelector('#dash-open-targets')?.addEventListener('click', () => navigate('targets', { month: selectedMonth }));
  container.querySelector('#dash-pending-meetings')?.addEventListener('click', () => navigate('meetings', { status: 'pending' }));
  container.querySelector('#kpi-meetings-card')?.addEventListener('click', () => navigate('meetings', { status: 'completed' }));
  container.querySelector('#dash-add-first-lead')?.addEventListener('click', () => ctx.openAddLeadModal());

  // Clickable KPIs & banners -> open matching filtered lead list!
  const handleFilterClick = (token) => {
    if (token === 'all') {
      navigate('leads', { reset: true });
    } else if (token === 'stale') {
      navigate('leads', { reset: true, is_stale: true });
    } else if (token === 'overdue') {
      navigate('leads', { reset: true, is_overdue: true });
    } else if (token.startsWith('stage:')) {
      const slug = token.slice(6);
      navigate('leads', { reset: true, stage_slug: slug });
    }
  };

  container.querySelectorAll('[data-kpi-filter]').forEach((btn) => {
    btn.addEventListener('click', () => handleFilterClick(btn.dataset.kpiFilter));
  });
  container.querySelectorAll('[data-nav-filter]').forEach((btn) => {
    btn.addEventListener('click', () => handleFilterClick(btn.dataset.navFilter));
  });

  // Render charts
  if (leads.length > 0) {
    const donutEl = container.querySelector('#chart-stage-donut');
    renderDonutChart(donutEl, stageDistribution);
    donutEl.querySelectorAll('[data-stage-click]').forEach((el) => {
      el.addEventListener('click', () => {
        const sid = el.dataset.stageClick;
        if (sid) navigate('leads', { reset: true, stage_id: sid });
      });
    });

    renderMonthlyBarChart(container.querySelector('#chart-monthly-policy'), monthlySeries);
    renderAgentComparisonChart(container.querySelector('#chart-agent-compare'), agentRows);
    renderFunnelChart(container.querySelector('#chart-funnel'), funnelSteps);
  }
}
