// =============================================================================
// LeadTrack Monthly Targets View (Asia/Kolkata reporting window)
// Target types: Leads added, Meetings held, Policies issued, Actual annual premium
// Displays target vs actual, achievement %, progress bars, remaining targets.
// =============================================================================

import { fetchTargetsWithActuals, fetchVisibleProfiles, upsertMonthlyTarget } from '../api.js';
import {
  calcAchievementPct,
  calcRemaining,
  downloadCsv,
  escapeHtml,
  formatCurrency,
  formatMonthLabel,
  getCurrentISTMonth,
  safeNumber
} from '../utils.js';
import {
  openModal,
  renderEmptyState,
  renderErrorState,
  renderLoadingState,
  showToast,
  withSubmitLock
} from '../ui.js';

function barTone(pct) {
  if (pct >= 80) return 'good';
  if (pct >= 45) return 'warn';
  return 'low';
}

function metricCardHtml(label, actual, target, isCurrency = false) {
  const pct = calcAchievementPct(actual, target);
  const rem = calcRemaining(actual, target);
  const fmt = (v) => (isCurrency ? formatCurrency(v) : safeNumber(v, 0));

  return `
    <div class="card">
      <div class="card-body stack-sm">
        <div class="row-between">
          <span class="kpi-label">${escapeHtml(label)}</span>
          <span class="badge ${pct >= 80 ? 'badge-success' : pct >= 45 ? 'badge-warning' : 'badge-danger'}">${pct}%</span>
        </div>
        <div style="font-size:1.25rem;font-weight:800;">${escapeHtml(fmt(actual))} <span class="muted" style="font-size:0.86rem;font-weight:500;">/ ${escapeHtml(fmt(target))}</span></div>
        <div class="progress-track"><div class="progress-fill ${barTone(pct)}" style="width:${Math.min(100, pct)}%;"></div></div>
        <div class="form-hint">Remaining: <strong>${escapeHtml(fmt(rem))}</strong></div>
      </div>
    </div>
  `;
}

export async function renderTargetsView(ctx, routeParams = {}) {
  const { container, profile, state } = ctx;
  if (routeParams.month) state.targetsMonth = routeParams.month;
  const month = state.targetsMonth || getCurrentISTMonth();

  container.innerHTML = renderLoadingState('Loading monthly targets...');

  if (!navigator.onLine) {
    container.innerHTML = renderEmptyState({
      title: 'Targets unavailable offline',
      description: 'Connect to the internet to review or update monthly targets.'
    });
    return;
  }

  let rows, profiles;
  try {
    [rows, profiles] = await Promise.all([
      fetchTargetsWithActuals({
        month,
        doId: profile.role === 'admin_do' ? profile.id : (state.targetsDoFilter || null),
        agentId: profile.role === 'agent' ? profile.id : null
      }),
      fetchVisibleProfiles().catch(() => [])
    ]);
  } catch (err) {
    container.innerHTML = renderErrorState(err?.message || 'Could not load targets.', 'tgt-retry');
    container.querySelector('#tgt-retry')?.addEventListener('click', () => renderTargetsView(ctx));
    return;
  }

  const dos = profiles.filter((p) => p.role === 'admin_do');
  const canEdit = profile.role === 'master_admin' || profile.role === 'admin_do';

  const totals = rows.reduce(
    (acc, r) => ({
      leads_target: acc.leads_target + safeNumber(r.leads_target, 0),
      leads_actual: acc.leads_actual + safeNumber(r.leads_actual, 0),
      meetings_target: acc.meetings_target + safeNumber(r.meetings_target, 0),
      meetings_actual: acc.meetings_actual + safeNumber(r.meetings_actual, 0),
      policies_target: acc.policies_target + safeNumber(r.policies_target, 0),
      policies_actual: acc.policies_actual + safeNumber(r.policies_actual, 0),
      premium_target: acc.premium_target + safeNumber(r.premium_target, 0),
      premium_actual: acc.premium_actual + safeNumber(r.premium_actual, 0)
    }),
    {
      leads_target: 0, leads_actual: 0,
      meetings_target: 0, meetings_actual: 0,
      policies_target: 0, policies_actual: 0,
      premium_target: 0, premium_actual: 0
    }
  );

  container.innerHTML = `
    <div class="stack-lg">
      <div class="row-between">
        <div>
          <h2 style="font-size:1.15rem;font-weight:800;">Monthly Targets &amp; Achievement</h2>
          <p class="muted" style="font-size:0.82rem;">Reporting month: <strong>${escapeHtml(formatMonthLabel(month))}</strong> · Strictly calculated in <strong>Asia/Kolkata (IST)</strong></p>
        </div>
        <div class="row-wrap">
          <input id="tgt-month" type="month" class="input" value="${escapeHtml(month)}" style="width:auto;" />
          ${profile.role === 'master_admin' ? `
            <select id="tgt-do-filter" class="select" style="width:auto;min-width:170px;">
              <option value="">All DO Teams</option>
              ${dos.map((d) => `<option value="${escapeHtml(d.id)}" ${d.id === state.targetsDoFilter ? 'selected' : ''}>${escapeHtml(d.full_name)}</option>`).join('')}
            </select>
          ` : ''}
          <button type="button" id="tgt-export" class="btn btn-outline btn-sm" ${rows.length === 0 ? 'disabled' : ''}>Export CSV</button>
        </div>
      </div>

      <section class="target-grid">
        ${metricCardHtml('Leads Added', totals.leads_actual, totals.leads_target)}
        ${metricCardHtml('Meetings Held (DO)', totals.meetings_actual, totals.meetings_target)}
        ${metricCardHtml('Policies Issued', totals.policies_actual, totals.policies_target)}
        ${metricCardHtml('Actual Annual Premium', totals.premium_actual, totals.premium_target, true)}
      </section>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">${profile.role === 'agent' ? 'My Monthly Breakdown' : 'Agent-wise Target vs Actual'}</h3>
            <p class="card-subtitle">Achievement % and remaining values never display NaN when targets are 0.</p>
          </div>
        </div>

        ${rows.length === 0
          ? renderEmptyState({
              title: 'No agents found for this selection',
              description: 'Add agents to your team before assigning monthly performance targets.'
            })
          : `
            <div class="table-wrap table-desktop-only">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Agent / DO</th>
                    <th>Leads</th>
                    <th>Meetings</th>
                    <th>Policies</th>
                    <th>Actual Premium</th>
                    ${canEdit ? '<th class="text-right">Action</th>' : ''}
                  </tr>
                </thead>
                <tbody>
                  ${rows.map((r) => {
                    const lp = calcAchievementPct(r.leads_actual, r.leads_target);
                    const mp = calcAchievementPct(r.meetings_actual, r.meetings_target);
                    const pp = calcAchievementPct(r.policies_actual, r.policies_target);
                    const prp = calcAchievementPct(r.premium_actual, r.premium_target);
                    const cellBar = (act, tgt, pct, curr = false) => `
                      <div class="stack-sm" style="gap:4px;min-width:128px;">
                        <div style="font-size:0.8rem;"><strong>${escapeHtml(curr ? formatCurrency(act, true) : act)}</strong> / ${escapeHtml(curr ? formatCurrency(tgt, true) : tgt)} <span class="muted">(${pct}%)</span></div>
                        <div class="progress-track" style="height:6px;"><div class="progress-fill ${barTone(pct)}" style="width:${Math.min(100, pct)}%;"></div></div>
                        <div class="table-sub">Rem: ${escapeHtml(curr ? formatCurrency(calcRemaining(act, tgt), true) : calcRemaining(act, tgt))}</div>
                      </div>
                    `;
                    return `
                      <tr>
                        <td>
                          <strong>${escapeHtml(r.agent_name)}</strong>
                          ${!r.agent_is_active ? ' <span class="badge badge-muted">Inactive</span>' : ''}
                          <div class="table-sub">${escapeHtml(r.do_name)}</div>
                        </td>
                        <td>${cellBar(r.leads_actual, r.leads_target, lp)}</td>
                        <td>${cellBar(r.meetings_actual, r.meetings_target, mp)}</td>
                        <td>${cellBar(r.policies_actual, r.policies_target, pp)}</td>
                        <td>${cellBar(r.premium_actual, r.premium_target, prp, true)}</td>
                        ${canEdit ? `<td class="text-right"><button type="button" class="btn btn-outline btn-sm" data-edit-target="${escapeHtml(r.agent_id)}">${r.target_id ? 'Edit Target' : 'Set Target'}</button></td>` : ''}
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>

            <div class="mobile-cards-list">
              ${rows.map((r) => `
                <article class="mobile-lead-card">
                  <div class="row-between">
                    <strong>${escapeHtml(r.agent_name)}</strong>
                    ${canEdit ? `<button type="button" class="btn btn-outline btn-sm" data-edit-target="${escapeHtml(r.agent_id)}">${r.target_id ? 'Edit' : 'Set'}</button>` : ''}
                  </div>
                  <div class="muted" style="font-size:0.76rem;">DO: ${escapeHtml(r.do_name)}</div>
                  <div class="kv-grid" style="font-size:0.82rem;gap:8px;">
                    <div>Leads: <strong>${r.leads_actual}/${r.leads_target}</strong> (${calcAchievementPct(r.leads_actual, r.leads_target)}%)</div>
                    <div>Meetings: <strong>${r.meetings_actual}/${r.meetings_target}</strong> (${calcAchievementPct(r.meetings_actual, r.meetings_target)}%)</div>
                    <div>Policies: <strong>${r.policies_actual}/${r.policies_target}</strong> (${calcAchievementPct(r.policies_actual, r.policies_target)}%)</div>
                    <div>Premium: <strong>${escapeHtml(formatCurrency(r.premium_actual, true))}/${escapeHtml(formatCurrency(r.premium_target, true))}</strong></div>
                  </div>
                </article>
              `).join('')}
            </div>
          `
        }
      </div>
    </div>
  `;

  const reload = () => renderTargetsView(ctx);

  container.querySelector('#tgt-month')?.addEventListener('change', (e) => {
    state.targetsMonth = e.target.value || getCurrentISTMonth();
    reload();
  });

  container.querySelector('#tgt-do-filter')?.addEventListener('change', (e) => {
    state.targetsDoFilter = e.target.value;
    reload();
  });

  container.querySelector('#tgt-export')?.addEventListener('click', () => {
    downloadCsv(`leadtrack-targets-${month}.csv`, rows, [
      { label: 'Month', value: () => month },
      { label: 'Agent', key: 'agent_name' },
      { label: 'DO', key: 'do_name' },
      { label: 'Leads Target', key: 'leads_target' },
      { label: 'Leads Actual', key: 'leads_actual' },
      { label: 'Leads %', value: (r) => calcAchievementPct(r.leads_actual, r.leads_target) },
      { label: 'Meetings Target', key: 'meetings_target' },
      { label: 'Meetings Actual', key: 'meetings_actual' },
      { label: 'Meetings %', value: (r) => calcAchievementPct(r.meetings_actual, r.meetings_target) },
      { label: 'Policies Target', key: 'policies_target' },
      { label: 'Policies Actual', key: 'policies_actual' },
      { label: 'Policies %', value: (r) => calcAchievementPct(r.policies_actual, r.policies_target) },
      { label: 'Premium Target', key: 'premium_target' },
      { label: 'Premium Actual', key: 'premium_actual' },
      { label: 'Premium %', value: (r) => calcAchievementPct(r.premium_actual, r.premium_target) }
    ]);
    showToast(`Exported ${rows.length} target record(s).`, 'success');
  });

  container.querySelectorAll('[data-edit-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = rows.find((r) => r.agent_id === btn.dataset.editTarget);
      if (!rec) return;
      const modal = openModal({
        title: `Set Target — ${rec.agent_name} (${formatMonthLabel(month)})`,
        size: 'sm',
        bodyHtml: `
          <form class="form-grid">
            <div class="form-group">
              <label for="tf-leads" class="form-label">Leads Added Target</label>
              <input id="tf-leads" type="number" min="0" step="1" class="input" value="${safeNumber(rec.leads_target, 0)}" />
            </div>
            <div class="form-group">
              <label for="tf-meetings" class="form-label">Meetings Held Target</label>
              <input id="tf-meetings" type="number" min="0" step="1" class="input" value="${safeNumber(rec.meetings_target, 0)}" />
            </div>
            <div class="form-group">
              <label for="tf-policies" class="form-label">Policies Issued Target</label>
              <input id="tf-policies" type="number" min="0" step="1" class="input" value="${safeNumber(rec.policies_target, 0)}" />
            </div>
            <div class="form-group">
              <label for="tf-premium" class="form-label">Actual Premium Target (₹)</label>
              <input id="tf-premium" type="number" min="0" step="1000" class="input" value="${safeNumber(rec.premium_target, 0)}" />
            </div>
            <div class="form-group form-span-2">
              <label for="tf-notes" class="form-label">Notes</label>
              <textarea id="tf-notes" class="textarea" placeholder="Optional target focus note...">${escapeHtml(rec.notes || '')}</textarea>
            </div>
          </form>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
          <button type="button" id="tf-save" class="btn btn-primary btn-sm">Save Target</button>
        `
      });

      modal.element.querySelector('#tf-save').addEventListener('click', () => {
        const sBtn = modal.element.querySelector('#tf-save');
        withSubmitLock(sBtn, 'Saving...', async () => {
          try {
            await upsertMonthlyTarget({
              agent_id: rec.agent_id,
              do_id: rec.do_id,
              target_month: month,
              leads_target: Number(modal.element.querySelector('#tf-leads').value) || 0,
              meetings_target: Number(modal.element.querySelector('#tf-meetings').value) || 0,
              policies_target: Number(modal.element.querySelector('#tf-policies').value) || 0,
              premium_target: Number(modal.element.querySelector('#tf-premium').value) || 0,
              notes: modal.element.querySelector('#tf-notes').value.trim()
            });
            showToast('Monthly target saved!', 'success');
            modal.close();
            reload();
          } catch (err) {
            showToast(err?.message || 'Failed to save target.', 'error');
          }
        });
      });
    });
  });
}
