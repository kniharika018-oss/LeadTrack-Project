// =============================================================================
// LeadTrack Lead Management View
// Includes:
//   - Multi-filter bar (search, date range, DO, agent, stage, product, source, area, stale, overdue)
//   - Accurate filtered totals & CSV export (formula-safe)
//   - Server-side pagination + 360px mobile cards
//   - Add/Edit Lead modal with duplicate-mobile check & offline queueing fallback
//   - Offline sync queue & duplicate conflict resolution panel
//   - Lead Detail slide-over drawer: stage history, visits, meetings, reassign, delete
// =============================================================================

import {
  addAgentVisit,
  checkDuplicateMobile,
  createLeadOnline,
  createMeetingRequest,
  deleteLead,
  fetchDistinctAreas,
  fetchLeadDetail,
  fetchLeadsForReport,
  fetchLeadsPaginated,
  fetchReferenceData,
  fetchVisibleProfiles,
  reassignLead,
  updateLead
} from '../api.js';
import {
  discardOfflineLead,
  getSyncSummary,
  queueOfflineLead,
  retryOfflineLead,
  syncPendingLeads
} from '../sync.js';
import {
  DEFAULT_PAGE_SIZE,
  VISIT_TYPES
} from '../constants.js';
import {
  debounce,
  downloadCsv,
  escapeHtml,
  formatCurrency,
  formatDateIST,
  formatDateTimeIST,
  isNetworkError,
  isValidIndianMobile,
  istInputToUTCISO,
  normalizeMobile,
  safeNumber,
  toISTDateTimeInputValue
} from '../utils.js';
import {
  confirmDialog,
  openDrawer,
  openModal,
  renderEmptyState,
  renderErrorState,
  renderLoadingState,
  renderPagination,
  showToast,
  withSubmitLock
} from '../ui.js';

function emptyFilters() {
  return {
    search: '',
    do_id: '',
    agent_id: '',
    stage_id: '',
    stage_slug: '',
    product_id: '',
    source_id: '',
    area: '',
    date_from: '',
    date_to: '',
    is_stale: false,
    is_overdue: false
  };
}

function canDeleteLead(lead, profile) {
  if (!lead || !profile) return false;
  if (lead.stage_is_won || lead.stage_slug === 'policy_issued') return false;
  if (profile.role === 'master_admin') return true;
  if (profile.role === 'admin_do' && lead.do_id === profile.id && lead.stage_slug === 'new') return true;
  if (profile.role === 'agent' && lead.assigned_agent_id === profile.id && lead.created_by === profile.id && lead.stage_slug === 'new') return true;
  return false;
}

function stageBadgeHtml(name, color) {
  const c = color || '#145C45';
  return `<span class="badge" style="background:${escapeHtml(c)}1A;color:${escapeHtml(c)};border:1px solid ${escapeHtml(c)}33;"><span class="badge-dot" style="background:${escapeHtml(c)};"></span>${escapeHtml(name || 'Unknown')}</span>`;
}

/**
 * Reusable Add/Edit Lead Modal (exported so Dashboard "+ Add Lead" button can invoke it too!)
 */
export async function openLeadFormModal({ profile, existingLead = null, onSaved = null }) {
  const ref = await fetchReferenceData({ forceRefresh: false });
  const profiles = await fetchVisibleProfiles().catch(() => []);
  const activeStages = ref.stages.filter((s) => s.is_active || s.id === existingLead?.stage_id);
  const activeProducts = ref.products.filter((p) => p.is_active || p.id === existingLead?.product_id);
  const activeSources = ref.sources.filter((s) => s.is_active || s.id === existingLead?.source_id);

  const isEdit = Boolean(existingLead);
  const defaultStageId = existingLead?.stage_id || activeStages.find((s) => s.slug === 'new')?.id || activeStages[0]?.id || '';
  const dos = profiles.filter((p) => p.role === 'admin_do' && p.is_active);
  const assignableAgents = profiles.filter((p) => {
    if (!p.is_active) return false;
    if (profile.role === 'master_admin') return p.role === 'agent' || p.role === 'admin_do';
    if (profile.role === 'admin_do') return (p.role === 'agent' && p.do_id === profile.id) || p.id === profile.id;
    return p.id === profile.id;
  });

  const canPickAgent = !isEdit && (profile.role === 'master_admin' || profile.role === 'admin_do');

  const bodyHtml = `
    <form id="lead-form" class="form-grid" novalidate>
      <div class="form-group">
        <label for="lf-name" class="form-label">Customer Name <span class="req">*</span></label>
        <input id="lf-name" class="input" maxlength="120" required value="${escapeHtml(existingLead?.customer_name || '')}" placeholder="e.g. Rajesh Sharma" />
      </div>

      <div class="form-group">
        <label for="lf-mobile" class="form-label">Mobile Number (10 digits) <span class="req">*</span></label>
        <input id="lf-mobile" class="input mono" inputmode="numeric" maxlength="14" required value="${escapeHtml(existingLead?.mobile || '')}" placeholder="98XXXXXXXX" />
        <div id="lf-dup-msg" class="form-error hidden"></div>
      </div>

      <div class="form-group">
        <label for="lf-area" class="form-label">Area / Locality</label>
        <input id="lf-area" class="input" maxlength="100" value="${escapeHtml(existingLead?.area || '')}" placeholder="e.g. Andheri West" />
      </div>

      <div class="form-group">
        <label for="lf-occupation" class="form-label">Occupation</label>
        <input id="lf-occupation" class="input" maxlength="100" value="${escapeHtml(existingLead?.occupation || '')}" placeholder="e.g. Software Engineer" />
      </div>

      <div class="form-group">
        <label for="lf-source" class="form-label">Lead Source</label>
        <select id="lf-source" class="select">
          <option value="">-- Select source --</option>
          ${activeSources.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === existingLead?.source_id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>

      <div class="form-group">
        <label for="lf-product" class="form-label">Product Interest</label>
        <select id="lf-product" class="select">
          <option value="">-- Select product --</option>
          ${activeProducts.map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === existingLead?.product_id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
        </select>
      </div>

      <div class="form-group">
        <label for="lf-stage" class="form-label">Current Stage <span class="req">*</span></label>
        <select id="lf-stage" class="select" required>
          ${activeStages.map((s) => `<option value="${escapeHtml(s.id)}" data-won="${s.is_won}" ${s.id === defaultStageId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>

      <div class="form-group">
        <label for="lf-followup" class="form-label">Next Follow-up Date</label>
        <input id="lf-followup" type="date" class="input" value="${escapeHtml(existingLead?.next_follow_up_date ? String(existingLead.next_follow_up_date).slice(0, 10) : '')}" />
      </div>

      <div class="form-group">
        <label for="lf-expected" class="form-label">Expected Annual Premium (₹)</label>
        <input id="lf-expected" type="number" min="0" step="100" class="input" value="${escapeHtml(existingLead?.expected_premium ?? '')}" placeholder="0" />
      </div>

      <div class="form-group">
        <label for="lf-actual" class="form-label">Actual Annual Premium (₹)</label>
        <input id="lf-actual" type="number" min="0" step="100" class="input" value="${escapeHtml(existingLead?.actual_premium ?? '')}" placeholder="0" />
        <span class="form-hint">Recorded when policy is issued.</span>
      </div>

      ${canPickAgent ? `
        <div class="form-group form-span-2">
          <label for="lf-agent" class="form-label">Assign To <span class="req">*</span></label>
          <select id="lf-agent" class="select" required>
            ${assignableAgents.map((a) => `<option value="${escapeHtml(a.id)}" data-do="${escapeHtml(a.role === 'admin_do' ? a.id : (a.do_id || ''))}" ${a.id === profile.id ? 'selected' : ''}>${escapeHtml(a.full_name)} (${a.role === 'admin_do' ? 'DO' : 'Agent'})</option>`).join('')}
          </select>
          ${profile.role === 'master_admin' && dos.length === 0 ? `<span class="form-error">Create a Development Officer first before adding leads.</span>` : ''}
        </div>
      ` : ''}

      <div class="form-group form-span-2">
        <label for="lf-notes" class="form-label">Notes</label>
        <textarea id="lf-notes" class="textarea" maxlength="2000" placeholder="Add customer discussion notes, family goals, preferred call time...">${escapeHtml(existingLead?.notes || '')}</textarea>
      </div>
    </form>
    <div id="lf-form-error" class="banner banner-danger hidden" style="margin-top:12px;"></div>
    ${!navigator.onLine && !isEdit ? `<div class="banner banner-offline" style="margin-top:12px;">You are offline. This lead will be saved safely in your local queue and synced when internet returns.</div>` : ''}
  `;

  const footerHtml = `
    <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
    <button type="button" id="lf-save-btn" class="btn btn-primary btn-sm">${isEdit ? 'Save Changes' : 'Add Lead'}</button>
  `;

  const modal = openModal({
    title: isEdit ? `Edit Lead — ${existingLead.customer_name}` : 'Add New Customer Lead',
    bodyHtml,
    footerHtml,
    size: 'lg'
  });

  const el = modal.element;
  const mobileInput = el.querySelector('#lf-mobile');
  const dupMsg = el.querySelector('#lf-dup-msg');
  const errBox = el.querySelector('#lf-form-error');
  const saveBtn = el.querySelector('#lf-save-btn');
  const agentSel = el.querySelector('#lf-agent');

  const showErr = (m) => {
    errBox.textContent = m;
    errBox.classList.toggle('hidden', !m);
  };

  // Live duplicate-mobile check within DO team
  const runDupCheck = debounce(async () => {
    dupMsg.classList.add('hidden');
    dupMsg.textContent = '';
    if (!navigator.onLine) return;
    const norm = normalizeMobile(mobileInput.value);
    if (!isValidIndianMobile(norm)) return;

    const selectedOpt = agentSel?.options[agentSel.selectedIndex];
    const targetDo = existingLead?.do_id || selectedOpt?.dataset?.do || (profile.role === 'admin_do' ? profile.id : profile.do_id);
    if (!targetDo) return;

    try {
      const res = await checkDuplicateMobile(norm, targetDo, existingLead?.id || null);
      if (res?.exists && res.lead) {
        dupMsg.textContent = `Duplicate in DO team: ${res.lead.customer_name} (Agent: ${res.lead.agent_name}, Stage: ${res.lead.stage_name}).`;
        dupMsg.classList.remove('hidden');
      }
    } catch {
      // Server constraint enforces uniqueness anyway
    }
  }, 350);

  mobileInput.addEventListener('input', runDupCheck);
  agentSel?.addEventListener('change', runDupCheck);

  saveBtn.addEventListener('click', () => {
    withSubmitLock(saveBtn, isEdit ? 'Saving...' : 'Adding...', async () => {
      showErr('');
      const customer_name = el.querySelector('#lf-name').value.trim();
      const mobile = normalizeMobile(mobileInput.value);
      const area = el.querySelector('#lf-area').value.trim();
      const occupation = el.querySelector('#lf-occupation').value.trim();
      const source_id = el.querySelector('#lf-source').value || null;
      const product_id = el.querySelector('#lf-product').value || null;
      const stage_id = el.querySelector('#lf-stage').value;
      const next_follow_up_date = el.querySelector('#lf-followup').value || null;
      const expected_premium = Math.max(0, Number(el.querySelector('#lf-expected').value) || 0);
      const actual_premium = Math.max(0, Number(el.querySelector('#lf-actual').value) || 0);
      const notes = el.querySelector('#lf-notes').value.trim();

      if (customer_name.length < 2) return showErr('Customer name must be at least 2 characters.');
      if (!isValidIndianMobile(mobile)) return showErr('Please enter a valid 10-digit Indian mobile number starting with 6–9.');
      if (!stage_id) return showErr('Please select a lead stage.');

      if (isEdit) {
        try {
          await updateLead(existingLead.id, {
            customer_name,
            mobile,
            area: area || null,
            occupation: occupation || null,
            source_id,
            product_id,
            stage_id,
            next_follow_up_date,
            expected_premium,
            actual_premium,
            notes: notes || null
          });
          showToast('Lead updated successfully.', 'success');
          modal.close();
          onSaved?.();
        } catch (err) {
          if (err?.code === '23505' || String(err?.message).includes('uq_leads_do_mobile')) {
            showErr(`Mobile ${mobile} already exists in this DO team.`);
          } else {
            showErr(err?.message || 'Failed to update lead.');
          }
        }
        return;
      }

      const assigned_agent_id = canPickAgent ? agentSel?.value : profile.id;
      const selectedOpt = agentSel?.options[agentSel.selectedIndex];
      const do_id = canPickAgent
        ? selectedOpt?.dataset?.do
        : (profile.role === 'admin_do' ? profile.id : profile.do_id);

      if (!assigned_agent_id || !do_id) {
        return showErr('Could not determine DO team assignment.');
      }

      const payload = {
        customer_name, mobile, area, occupation, source_id, product_id,
        stage_id, next_follow_up_date, expected_premium, actual_premium,
        notes, assigned_agent_id, do_id
      };

      // Queue offline cleanly if offline
      if (!navigator.onLine) {
        try {
          await queueOfflineLead(payload, profile);
          showToast('Saved locally! Will sync automatically when online.', 'info', 'Queued Offline');
          modal.close();
          onSaved?.();
        } catch (err) {
          showErr(err?.message || 'Could not queue lead offline.');
        }
        return;
      }

      try {
        await createLeadOnline(payload);
        showToast('Customer lead added successfully.', 'success');
        modal.close();
        onSaved?.();
      } catch (err) {
        if (isNetworkError(err)) {
          try {
            await queueOfflineLead(payload, profile);
            showToast('Network lost — lead queued offline safely and will auto-sync.', 'warning', 'Saved Offline');
            modal.close();
            onSaved?.();
          } catch (qErr) {
            showErr(qErr?.message || 'Offline save failed.');
          }
        } else if (err?.code === '23505' || String(err?.message).includes('uq_leads_do_mobile')) {
          showErr(`Duplicate mobile: ${mobile} already exists in this DO team.`);
        } else {
          showErr(err?.message || 'Failed to create lead.');
        }
      }
    });
  });
}

/**
 * Lead Detail Slide-Over Drawer: Info, Quick Stage Update, History, Visits, Meetings, Reassign, Delete
 */
async function openLeadDetailDrawer({ leadId, profile, ref, profiles, onChanged }) {
  const drawer = openDrawer({
    title: 'Loading lead...',
    bodyHtml: renderLoadingState('Loading lead record & history...')
  });

  const reloadDrawer = async () => {
    let detail;
    try {
      detail = await fetchLeadDetail(leadId);
    } catch (err) {
      drawer.element.querySelector('.modal-body').innerHTML = renderErrorState(err?.message || 'Could not load lead.');
      return;
    }

    const { lead, history, visits, meetings } = detail;
    const activeStages = ref.stages.filter((s) => s.is_active || s.id === lead.stage_id);
    const canReassign = profile.role === 'master_admin' || profile.role === 'admin_do';
    const deletable = canDeleteLead(lead, profile);
    const reassignTargets = profiles.filter((p) => {
      if (!p.is_active) return false;
      if (profile.role === 'master_admin') return p.role === 'agent' || p.role === 'admin_do';
      return (p.role === 'agent' && p.do_id === profile.id) || p.id === profile.id;
    });
    const hostOptions = profiles.filter((p) =>
      p.is_active && (p.id === lead.do_id || p.role === 'master_admin')
    );

    drawer.element.querySelector('.modal-title').textContent = lead.customer_name;
    const headerDiv = drawer.element.querySelector('.modal-header > div');
    const subEl = headerDiv.querySelector('p');
    const subText = `${lead.mobile} · ${lead.area || 'No area'} · Agent: ${lead.agent_name}`;
    if (subEl) subEl.textContent = subText;
    else headerDiv.insertAdjacentHTML('beforeend', `<p class="muted" style="font-size:0.78rem;margin-top:2px;">${escapeHtml(subText)}</p>`);

    drawer.element.querySelector('.modal-body').innerHTML = `
      <div class="stack-lg">
        <div class="row-wrap">
          ${stageBadgeHtml(lead.stage_name, lead.stage_color)}
          ${lead.is_stale ? `<span class="badge badge-stale">Stale (${lead.days_since_activity}d idle)</span>` : ''}
          ${lead.is_overdue ? `<span class="badge badge-danger">Overdue Follow-up</span>` : ''}
        </div>

        <div class="kv-grid">
          <div><div class="kv-label">Product Interest</div><div class="kv-value">${escapeHtml(lead.product_name || '—')}</div></div>
          <div><div class="kv-label">Lead Source</div><div class="kv-value">${escapeHtml(lead.source_name || '—')}</div></div>
          <div><div class="kv-label">Occupation</div><div class="kv-value">${escapeHtml(lead.occupation || '—')}</div></div>
          <div><div class="kv-label">DO Team</div><div class="kv-value">${escapeHtml(lead.do_name || '—')}</div></div>
          <div><div class="kv-label">Expected Premium</div><div class="kv-value">${escapeHtml(formatCurrency(lead.expected_premium))}</div></div>
          <div><div class="kv-label">Actual Premium</div><div class="kv-value">${escapeHtml(formatCurrency(lead.actual_premium))}</div></div>
          <div><div class="kv-label">Next Follow-up</div><div class="kv-value">${escapeHtml(lead.next_follow_up_date ? formatDateIST(lead.next_follow_up_date) : '—')}</div></div>
          <div><div class="kv-label">Last Activity</div><div class="kv-value">${escapeHtml(formatDateTimeIST(lead.last_activity_at))}</div></div>
        </div>

        ${lead.notes ? `<div class="banner" style="background:var(--surface-muted);flex-direction:column;gap:4px;"><strong style="font-size:0.78rem;color:var(--text-muted);text-transform:uppercase;">Notes</strong><p style="white-space:pre-wrap;font-size:0.88rem;">${escapeHtml(lead.notes)}</p></div>` : ''}

        <div class="row-wrap">
          <button type="button" id="drw-edit-btn" class="btn btn-outline btn-sm">Edit Lead</button>
          <button type="button" id="drw-req-meeting-btn" class="btn btn-secondary btn-sm">Request Meeting</button>
          ${deletable ? `<button type="button" id="drw-delete-btn" class="btn btn-danger-outline btn-sm" style="margin-left:auto;">Delete</button>` : ''}
        </div>

        <!-- Quick Stage Change -->
        <div class="card">
          <div class="card-header"><span class="card-title">Update Stage</span></div>
          <div class="card-body row-wrap">
            <select id="drw-stage-sel" class="select" style="flex:1;min-width:160px;">
              ${activeStages.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === lead.stage_id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
            <input id="drw-stage-premium" type="number" min="0" step="100" class="input" placeholder="Actual prem (if issued)" value="${escapeHtml(lead.actual_premium || '')}" style="width:170px;" />
            <button type="button" id="drw-stage-save" class="btn btn-primary btn-sm">Update</button>
          </div>
        </div>

        ${canReassign ? `
          <div class="card">
            <div class="card-header"><span class="card-title">Reassign Lead</span></div>
            <div class="card-body stack-sm">
              <div class="row-wrap">
                <select id="drw-reassign-sel" class="select" style="flex:1;min-width:180px;">
                  ${reassignTargets.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === lead.assigned_agent_id ? 'selected' : ''}>${escapeHtml(a.full_name)} (${a.role === 'admin_do' ? 'DO' : 'Agent'})</option>`).join('')}
                </select>
                <button type="button" id="drw-reassign-btn" class="btn btn-outline btn-sm">Reassign</button>
              </div>
              <input id="drw-reassign-note" class="input" placeholder="Optional reason for reassignment (preserved in history)" />
            </div>
          </div>
        ` : ''}

        <!-- Log Customer Visit -->
        <div class="card">
          <div class="card-header"><span class="card-title">Record Customer Visit / Call</span></div>
          <form id="drw-visit-form" class="card-body stack-sm">
            <div class="form-grid">
              <select id="dv-type" class="select">
                ${VISIT_TYPES.map((t) => `<option value="${t.value}">${escapeHtml(t.label)}</option>`).join('')}
              </select>
              <input id="dv-location" class="input" placeholder="Location (optional)" />
            </div>
            <textarea id="dv-summary" class="textarea" style="min-height:62px;" placeholder="Visit summary (required)..." required></textarea>
            <div class="form-grid">
              <input id="dv-outcome" class="input" placeholder="Outcome (optional)" />
              <input id="dv-followup" type="date" class="input" title="Update next follow-up date" />
            </div>
            <button type="submit" id="dv-save-btn" class="btn btn-primary btn-sm" style="align-self:flex-start;">Log Visit</button>
          </form>
        </div>

        <!-- Visits List -->
        <div>
          <h3 class="card-title" style="margin-bottom:10px;">Customer Visits (${visits.length})</h3>
          ${visits.length === 0
            ? `<p class="muted" style="font-size:0.84rem;">No visits recorded yet.</p>`
            : `<div class="stack-sm">${visits.map((v) => `
              <div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;font-size:0.84rem;">
                <div class="row-between">
                  <strong>${escapeHtml(VISIT_TYPES.find((t) => t.value === v.visit_type)?.label || v.visit_type)}</strong>
                  <span class="muted" style="font-size:0.75rem;">${escapeHtml(formatDateTimeIST(v.visit_date))}</span>
                </div>
                <p style="margin-top:4px;">${escapeHtml(v.summary)}</p>
                ${v.outcome ? `<p class="muted" style="margin-top:2px;">Outcome: ${escapeHtml(v.outcome)}</p>` : ''}
              </div>
            `).join('')}</div>`
          }
        </div>

        <!-- Meetings linked -->
        <div>
          <h3 class="card-title" style="margin-bottom:10px;">Meetings (${meetings.length})</h3>
          ${meetings.length === 0
            ? `<p class="muted" style="font-size:0.84rem;">No meetings linked to this lead.</p>`
            : `<div class="stack-sm">${meetings.map((m) => `
              <div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;font-size:0.84rem;">
                <div class="row-between">
                  <strong>${escapeHtml(m.title)}</strong>
                  <span class="badge">${escapeHtml(m.status)}</span>
                </div>
                <div class="muted" style="font-size:0.76rem;margin-top:3px;">${escapeHtml(formatDateTimeIST(m.scheduled_for))} · Host: ${escapeHtml(m.host?.full_name || '—')}</div>
                ${m.outcome ? `<p style="margin-top:4px;">Outcome: ${escapeHtml(m.outcome)}</p>` : ''}
                ${m.decline_reason ? `<p class="text-danger" style="margin-top:4px;">Declined: ${escapeHtml(m.decline_reason)}</p>` : ''}
              </div>
            `).join('')}</div>`
          }
        </div>

        <!-- Stage & Reassignment History -->
        <div>
          <h3 class="card-title" style="margin-bottom:10px;">Audit History (${history.length})</h3>
          ${history.length === 0
            ? `<p class="muted" style="font-size:0.84rem;">No history entries recorded.</p>`
            : `<div class="timeline">${history.map((h) => `
              <div class="timeline-item">
                <span class="timeline-dot"></span>
                <div style="font-weight:600;">
                  ${h.change_type === 'created'
                    ? `Lead created in <strong>${escapeHtml(h.to_stage?.name || 'Stage')}</strong>`
                    : h.change_type === 'reassigned'
                      ? `Reassigned: ${escapeHtml(h.from_agent?.full_name || '—')} → ${escapeHtml(h.to_agent?.full_name || '—')}`
                      : `${escapeHtml(h.from_stage?.name || '—')} → <strong>${escapeHtml(h.to_stage?.name || '—')}</strong>`
                  }
                </div>
                ${h.note ? `<div class="text-secondary" style="font-size:0.8rem;">${escapeHtml(h.note)}</div>` : ''}
                <div class="timeline-time">${escapeHtml(formatDateTimeIST(h.changed_at))} · by ${escapeHtml(h.actor?.full_name || 'System')}</div>
              </div>
            `).join('')}</div>`
          }
        </div>
      </div>
    `;

    const el = drawer.element;
    el.querySelector('#drw-edit-btn')?.addEventListener('click', () => {
      openLeadFormModal({
        profile,
        existingLead: lead,
        onSaved: () => { reloadDrawer(); onChanged?.(); }
      });
    });

    el.querySelector('#drw-delete-btn')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Delete Lead',
        message: `Permanently delete lead "${lead.customer_name}" (${lead.mobile})? This cannot be undone.`,
        confirmLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      try {
        await deleteLead(lead.id);
        showToast('Lead deleted.', 'success');
        drawer.close();
        onChanged?.();
      } catch (err) {
        showToast(err?.message || 'Delete blocked by business rules.', 'error');
      }
    });

    el.querySelector('#drw-stage-save')?.addEventListener('click', () => {
      const btn = el.querySelector('#drw-stage-save');
      withSubmitLock(btn, 'Updating...', async () => {
        const newStageId = el.querySelector('#drw-stage-sel').value;
        const premVal = Number(el.querySelector('#drw-stage-premium').value) || 0;
        const stageObj = activeStages.find((s) => s.id === newStageId);
        const patch = { stage_id: newStageId };
        if (stageObj?.is_won || premVal > 0) patch.actual_premium = premVal;
        try {
          await updateLead(lead.id, patch);
          showToast(`Stage updated to "${stageObj?.name || ''}".`, 'success');
          reloadDrawer();
          onChanged?.();
        } catch (err) {
          showToast(err?.message || 'Failed to update stage.', 'error');
        }
      });
    });

    el.querySelector('#drw-reassign-btn')?.addEventListener('click', () => {
      const btn = el.querySelector('#drw-reassign-btn');
      withSubmitLock(btn, 'Moving...', async () => {
        const newAgentId = el.querySelector('#drw-reassign-sel').value;
        const note = el.querySelector('#drw-reassign-note').value.trim();
        if (newAgentId === lead.assigned_agent_id) {
          showToast('Lead is already assigned to this user.', 'info');
          return;
        }
        try {
          await reassignLead(lead.id, newAgentId, note);
          showToast('Lead reassigned and history preserved.', 'success');
          reloadDrawer();
          onChanged?.();
        } catch (err) {
          showToast(err?.message || 'Failed to reassign lead.', 'error');
        }
      });
    });

    el.querySelector('#drw-visit-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const btn = el.querySelector('#dv-save-btn');
      withSubmitLock(btn, 'Saving...', async () => {
        const summary = el.querySelector('#dv-summary').value.trim();
        if (summary.length < 2) {
          showToast('Please enter a short visit summary.', 'warning');
          return;
        }
        try {
          await addAgentVisit({
            lead_id: lead.id,
            visit_type: el.querySelector('#dv-type').value,
            location: el.querySelector('#dv-location').value.trim(),
            summary,
            outcome: el.querySelector('#dv-outcome').value.trim(),
            next_follow_up_date: el.querySelector('#dv-followup').value || null
          });
          showToast('Visit logged and activity timestamp updated.', 'success');
          reloadDrawer();
          onChanged?.();
        } catch (err) {
          showToast(err?.message || 'Failed to record visit.', 'error');
        }
      });
    });

    el.querySelector('#drw-req-meeting-btn')?.addEventListener('click', () => {
      const m = openModal({
        title: `Request Meeting — ${lead.customer_name}`,
        size: 'sm',
        bodyHtml: `
          <form id="quick-mtg-form" class="form-grid-1">
            <div class="form-group">
              <label class="form-label" for="qm-host">Meeting Host</label>
              <select id="qm-host" class="select">
                ${hostOptions.map((h) => `<option value="${escapeHtml(h.id)}" ${h.id === lead.do_id ? 'selected' : ''}>${escapeHtml(h.full_name)} (${h.role === 'master_admin' ? 'Master Admin' : 'DO'})</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="qm-title">Title <span class="req">*</span></label>
              <input id="qm-title" class="input" required value="Discussion with ${escapeHtml(lead.customer_name)}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="qm-when">Date &amp; Time (IST) <span class="req">*</span></label>
              <input id="qm-when" type="datetime-local" class="input" required value="${escapeHtml(toISTDateTimeInputValue(new Date(Date.now() + 86400000).toISOString()))}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="qm-mode">Mode / Location</label>
              <input id="qm-mode" class="input" value="In-Person" />
            </div>
            <div class="form-group">
              <label class="form-label" for="qm-agenda">Agenda</label>
              <textarea id="qm-agenda" class="textarea" placeholder="Policy closing, illustration review..."></textarea>
            </div>
          </form>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
          <button type="button" id="qm-submit" class="btn btn-primary btn-sm">Send Request</button>
        `
      });
      m.element.querySelector('#qm-submit').addEventListener('click', () => {
        const submitBtn = m.element.querySelector('#qm-submit');
        withSubmitLock(submitBtn, 'Sending...', async () => {
          const title = m.element.querySelector('#qm-title').value.trim();
          const scheduled_for = istInputToUTCISO(m.element.querySelector('#qm-when').value);
          if (!title || !scheduled_for) return showToast('Title and valid date/time are required.', 'warning');
          try {
            await createMeetingRequest({
              lead_id: lead.id,
              host_id: m.element.querySelector('#qm-host').value,
              title,
              scheduled_for,
              location_or_mode: m.element.querySelector('#qm-mode').value.trim(),
              agenda: m.element.querySelector('#qm-agenda').value.trim()
            });
            showToast('Meeting request sent!', 'success');
            m.close();
            reloadDrawer();
            onChanged?.();
          } catch (err) {
            showToast(err?.message || 'Failed to request meeting.', 'error');
          }
        });
      });
    });
  };

  await reloadDrawer();
}

/**
 * Main Leads Management View
 */
export async function renderLeadsView(ctx, routeParams = {}) {
  const { container, profile, state, refreshSyncBadge } = ctx;

  if (!state.leadFilters || routeParams.reset) {
    state.leadFilters = emptyFilters();
    state.leadPage = 1;
  }
  if (routeParams.stage_id) state.leadFilters.stage_id = routeParams.stage_id;
  if (routeParams.stage_slug) state.leadFilters.stage_slug = routeParams.stage_slug;
  if (routeParams.is_stale) state.leadFilters.is_stale = true;
  if (routeParams.is_overdue) state.leadFilters.is_overdue = true;

  container.innerHTML = renderLoadingState('Loading leads...');

  const [ref, profiles, areas, syncSummary] = await Promise.all([
    fetchReferenceData({ forceRefresh: false }),
    fetchVisibleProfiles().catch(() => []),
    fetchDistinctAreas().catch(() => []),
    getSyncSummary(profile.id).catch(() => ({ total: 0, pending: 0, conflicts: 0, errors: 0, items: [] }))
  ]);

  // Resolve stage_slug shortcut to stage_id
  if (state.leadFilters.stage_slug && !state.leadFilters.stage_id) {
    const found = ref.stages.find((s) => s.slug === state.leadFilters.stage_slug);
    if (found) state.leadFilters.stage_id = found.id;
  }

  const dos = profiles.filter((p) => p.role === 'admin_do');
  const agents = profiles.filter((p) => {
    if (profile.role === 'master_admin') return p.role === 'agent';
    if (profile.role === 'admin_do') return p.role === 'agent' && p.do_id === profile.id;
    return p.id === profile.id;
  });

  const f = state.leadFilters;

  const [pageData, reportRows] = await Promise.all([
    fetchLeadsPaginated({ filters: f, page: state.leadPage || 1, pageSize: DEFAULT_PAGE_SIZE }),
    navigator.onLine ? fetchLeadsForReport(f).catch(() => []) : Promise.resolve([])
  ]);

  const filteredTotals = (reportRows.length ? reportRows : pageData.rows).reduce(
    (acc, r) => ({
      expected: acc.expected + safeNumber(r.expected_premium, 0),
      actual: acc.actual + (r.stage_is_won ? safeNumber(r.actual_premium, 0) : 0),
      stale: acc.stale + (r.is_stale ? 1 : 0),
      overdue: acc.overdue + (r.is_overdue ? 1 : 0)
    }),
    { expected: 0, actual: 0, stale: 0, overdue: 0 }
  );

  // Build active filter chips
  const chips = [];
  if (f.search) chips.push({ key: 'search', label: `Search: ${f.search}` });
  if (f.stage_id) chips.push({ key: 'stage_id', label: `Stage: ${ref.stages.find((s) => s.id === f.stage_id)?.name || 'Selected'}` });
  if (f.do_id) chips.push({ key: 'do_id', label: `DO: ${dos.find((d) => d.id === f.do_id)?.full_name || 'Selected'}` });
  if (f.agent_id) chips.push({ key: 'agent_id', label: `Agent: ${profiles.find((a) => a.id === f.agent_id)?.full_name || 'Selected'}` });
  if (f.product_id) chips.push({ key: 'product_id', label: `Product: ${ref.products.find((p) => p.id === f.product_id)?.name || 'Selected'}` });
  if (f.source_id) chips.push({ key: 'source_id', label: `Source: ${ref.sources.find((s) => s.id === f.source_id)?.name || 'Selected'}` });
  if (f.area) chips.push({ key: 'area', label: `Area: ${f.area}` });
  if (f.date_from) chips.push({ key: 'date_from', label: `From: ${f.date_from}` });
  if (f.date_to) chips.push({ key: 'date_to', label: `To: ${f.date_to}` });
  if (f.is_stale) chips.push({ key: 'is_stale', label: 'Stale (14d+)' });
  if (f.is_overdue) chips.push({ key: 'is_overdue', label: 'Overdue Follow-ups' });

  const renderQueuePanel = () => {
    if (!syncSummary.total) return '';
    return `
      <div class="card" style="border-color:${syncSummary.conflicts > 0 ? 'var(--danger-border)' : 'var(--info-border)'};">
        <div class="card-header">
          <div>
            <h3 class="card-title">Offline Lead Queue (${syncSummary.total})</h3>
            <p class="card-subtitle">
              ${syncSummary.pending} pending · ${syncSummary.conflicts} duplicate conflict(s) · ${syncSummary.errors} error(s)
            </p>
          </div>
          <button type="button" id="queue-sync-now" class="btn btn-primary btn-sm" ${!navigator.onLine ? 'disabled' : ''}>Sync Now</button>
        </div>
        <div class="card-body stack-sm">
          ${syncSummary.items.map((item) => `
            <div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center;">
              <div style="min-width:0;flex:1;">
                <div class="row-wrap">
                  <strong>${escapeHtml(item.customer_name)}</strong>
                  <span class="mono muted" style="font-size:0.82rem;">${escapeHtml(item.mobile)}</span>
                  <span class="badge ${item.sync_status === 'duplicate_conflict' ? 'badge-danger' : item.sync_status === 'error' ? 'badge-warning' : 'badge-info'}">
                    ${item.sync_status === 'duplicate_conflict' ? 'Duplicate Conflict' : item.sync_status === 'error' ? 'Sync Error' : 'Pending Sync'}
                  </span>
                </div>
                ${item.error_message ? `<p class="text-danger" style="font-size:0.8rem;margin-top:4px;">${escapeHtml(item.error_message)}</p>` : ''}
              </div>
              <div class="row-wrap">
                ${item.sync_status !== 'duplicate_conflict' ? `<button type="button" class="btn btn-outline btn-sm" data-retry-offline="${escapeHtml(item.client_uuid)}" ${!navigator.onLine ? 'disabled' : ''}>Retry</button>` : ''}
                <button type="button" class="btn btn-danger-outline btn-sm" data-discard-offline="${escapeHtml(item.client_uuid)}">Discard</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  };

  container.innerHTML = `
    <div class="stack-md">
      <div class="row-between">
        <div>
          <h2 style="font-size:1.15rem;font-weight:800;">Customer Leads</h2>
          <p class="muted" style="font-size:0.82rem;">
            ${pageData.total} matching lead(s) · Expected: <strong>${escapeHtml(formatCurrency(filteredTotals.expected, true))}</strong> · Actual Issued: <strong>${escapeHtml(formatCurrency(filteredTotals.actual, true))}</strong>
            ${pageData.fromCache ? ' · <span class="badge badge-warning">Offline Snapshot</span>' : ''}
          </p>
        </div>
        <div class="row-wrap">
          <button type="button" id="leads-export-csv" class="btn btn-outline btn-sm" ${pageData.total === 0 ? 'disabled' : ''}>Export CSV</button>
          <button type="button" id="leads-add-btn" class="btn btn-primary btn-sm">+ Add Lead</button>
        </div>
      </div>

      ${renderQueuePanel()}

      <form id="leads-filter-form" class="filter-bar">
        <div class="form-group">
          <label class="form-label" for="flt-search">Search</label>
          <input id="flt-search" class="input" placeholder="Name, mobile, area..." value="${escapeHtml(f.search)}" />
        </div>

        <div class="form-group">
          <label class="form-label" for="flt-stage">Stage</label>
          <select id="flt-stage" class="select">
            <option value="">All stages</option>
            ${ref.stages.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === f.stage_id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>

        ${profile.role === 'master_admin' ? `
          <div class="form-group">
            <label class="form-label" for="flt-do">DO Team</label>
            <select id="flt-do" class="select">
              <option value="">All DOs</option>
              ${dos.map((d) => `<option value="${escapeHtml(d.id)}" ${d.id === f.do_id ? 'selected' : ''}>${escapeHtml(d.full_name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}

        ${profile.role !== 'agent' ? `
          <div class="form-group">
            <label class="form-label" for="flt-agent">Agent</label>
            <select id="flt-agent" class="select">
              <option value="">All agents</option>
              ${agents.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === f.agent_id ? 'selected' : ''}>${escapeHtml(a.full_name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}

        <div class="form-group">
          <label class="form-label" for="flt-product">Product</label>
          <select id="flt-product" class="select">
            <option value="">All products</option>
            ${ref.products.map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === f.product_id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
          </select>
        </div>

        <div class="form-group">
          <label class="form-label" for="flt-source">Source</label>
          <select id="flt-source" class="select">
            <option value="">All sources</option>
            ${ref.sources.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === f.source_id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>

        <div class="form-group">
          <label class="form-label" for="flt-area">Area</label>
          <input id="flt-area" class="input" list="area-datalist" placeholder="Any area" value="${escapeHtml(f.area)}" />
          <datalist id="area-datalist">
            ${areas.map((a) => `<option value="${escapeHtml(a)}"></option>`).join('')}
          </datalist>
        </div>

        <div class="form-group">
          <label class="form-label" for="flt-from">Created From</label>
          <input id="flt-from" type="date" class="input" value="${escapeHtml(f.date_from)}" />
        </div>

        <div class="form-group">
          <label class="form-label" for="flt-to">Created To</label>
          <input id="flt-to" type="date" class="input" value="${escapeHtml(f.date_to)}" />
        </div>

        <div class="filter-actions" style="grid-column:1 / -1;justify-content:space-between;padding-top:4px;">
          <div class="row-wrap">
            <label class="row" style="font-size:0.82rem;font-weight:600;cursor:pointer;">
              <input id="flt-stale" type="checkbox" ${f.is_stale ? 'checked' : ''} /> Stale only (14d+)
            </label>
            <label class="row" style="font-size:0.82rem;font-weight:600;cursor:pointer;">
              <input id="flt-overdue" type="checkbox" ${f.is_overdue ? 'checked' : ''} /> Overdue follow-ups
            </label>
          </div>
          <div class="row-wrap">
            <button type="button" id="flt-clear" class="btn btn-ghost btn-sm">Clear Filters</button>
            <button type="submit" class="btn btn-primary btn-sm">Apply Filters</button>
          </div>
        </div>
      </form>

      ${chips.length ? `
        <div class="chip-row">
          ${chips.map((c) => `<span class="chip">${escapeHtml(c.label)} <button type="button" data-remove-chip="${c.key}" aria-label="Remove filter">&times;</button></span>`).join('')}
        </div>
      ` : ''}

      <div class="card">
        ${pageData.rows.length === 0
          ? renderEmptyState({
              title: 'No leads match your criteria',
              description: chips.length
                ? 'Try removing one or more filters to broaden the result set.'
                : 'Add your first customer lead to start tracking follow-ups and conversions.',
              actionLabel: chips.length ? 'Clear Filters' : '+ Add Lead',
              actionId: 'leads-empty-action'
            })
          : `
            <div class="table-wrap table-desktop-only">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Stage</th>
                    <th>Product / Source</th>
                    <th>Agent / DO</th>
                    <th>Expected / Actual</th>
                    <th>Follow-up</th>
                    <th class="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${pageData.rows.map((l) => `
                    <tr class="${l.is_stale ? 'row-stale' : ''} ${l.is_overdue ? 'row-overdue' : ''}">
                      <td>
                        <button type="button" class="table-primary-link" data-open-lead="${escapeHtml(l.id)}">${escapeHtml(l.customer_name)}</button>
                        <div class="table-sub mono">${escapeHtml(l.mobile)}${l.area ? ` · ${escapeHtml(l.area)}` : ''}</div>
                      </td>
                      <td>
                        <div class="stack-sm" style="gap:4px;align-items:flex-start;">
                          ${stageBadgeHtml(l.stage_name, l.stage_color)}
                          ${l.is_stale ? `<span class="badge badge-stale" style="font-size:0.68rem;">Stale ${l.days_since_activity}d</span>` : ''}
                        </div>
                      </td>
                      <td>
                        <div>${escapeHtml(l.product_name || '—')}</div>
                        <div class="table-sub">${escapeHtml(l.source_name || '—')}</div>
                      </td>
                      <td>
                        <div>${escapeHtml(l.agent_name || '—')}</div>
                        <div class="table-sub">${escapeHtml(l.do_name || '—')}</div>
                      </td>
                      <td>
                        <div style="font-weight:600;">${escapeHtml(formatCurrency(l.expected_premium))}</div>
                        ${l.actual_premium > 0 ? `<div class="table-sub text-success">Actual: ${escapeHtml(formatCurrency(l.actual_premium))}</div>` : ''}
                      </td>
                      <td>
                        ${l.next_follow_up_date
                          ? `<span class="${l.is_overdue ? 'text-danger' : ''}" style="font-weight:${l.is_overdue ? '700' : '500'};">${escapeHtml(formatDateIST(l.next_follow_up_date))}</span>${l.is_overdue ? `<div class="table-sub text-danger">Overdue</div>` : ''}`
                          : '<span class="muted">—</span>'}
                      </td>
                      <td class="text-right">
                        <button type="button" class="btn btn-outline btn-sm" data-open-lead="${escapeHtml(l.id)}">View</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <div class="mobile-cards-list">
              ${pageData.rows.map((l) => `
                <article class="mobile-lead-card ${l.is_stale ? 'is-stale' : ''}" data-open-lead="${escapeHtml(l.id)}" style="cursor:pointer;">
                  <div class="row-between">
                    <strong style="color:var(--primary);">${escapeHtml(l.customer_name)}</strong>
                    ${stageBadgeHtml(l.stage_name, l.stage_color)}
                  </div>
                  <div class="row-between" style="font-size:0.82rem;">
                    <span class="mono">${escapeHtml(l.mobile)}</span>
                    <span style="font-weight:700;">${escapeHtml(formatCurrency(l.expected_premium))}</span>
                  </div>
                  <div class="muted" style="font-size:0.78rem;">
                    ${escapeHtml(l.area || 'No area')} · ${escapeHtml(l.product_name || 'No product')}
                  </div>
                  <div class="row-between" style="font-size:0.76rem;">
                    <span class="muted">${escapeHtml(l.agent_name || '')}</span>
                    <div class="row-wrap" style="gap:4px;">
                      ${l.is_stale ? `<span class="badge badge-stale">Stale</span>` : ''}
                      ${l.is_overdue ? `<span class="badge badge-danger">Overdue</span>` : ''}
                      ${l.next_follow_up_date && !l.is_overdue ? `<span class="muted">${escapeHtml(formatDateIST(l.next_follow_up_date))}</span>` : ''}
                    </div>
                  </div>
                </article>
              `).join('')}
            </div>

            ${renderPagination(pageData)}
          `
        }
      </div>
    </div>
  `;

  // Handlers
  const reload = () => renderLeadsView(ctx);

  container.querySelector('#leads-add-btn')?.addEventListener('click', () => {
    openLeadFormModal({ profile, onSaved: () => { refreshSyncBadge(); reload(); } });
  });

  container.querySelector('#leads-empty-action')?.addEventListener('click', () => {
    if (chips.length) {
      state.leadFilters = emptyFilters();
      state.leadPage = 1;
      reload();
    } else {
      openLeadFormModal({ profile, onSaved: () => { refreshSyncBadge(); reload(); } });
    }
  });

  container.querySelector('#leads-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    state.leadFilters = {
      search: container.querySelector('#flt-search').value.trim(),
      stage_id: container.querySelector('#flt-stage').value,
      stage_slug: '',
      do_id: container.querySelector('#flt-do')?.value || '',
      agent_id: container.querySelector('#flt-agent')?.value || '',
      product_id: container.querySelector('#flt-product').value,
      source_id: container.querySelector('#flt-source').value,
      area: container.querySelector('#flt-area').value.trim(),
      date_from: container.querySelector('#flt-from').value,
      date_to: container.querySelector('#flt-to').value,
      is_stale: container.querySelector('#flt-stale').checked,
      is_overdue: container.querySelector('#flt-overdue').checked
    };
    state.leadPage = 1;
    reload();
  });

  container.querySelector('#flt-clear')?.addEventListener('click', () => {
    state.leadFilters = emptyFilters();
    state.leadPage = 1;
    reload();
  });

  container.querySelectorAll('[data-remove-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.removeChip;
      if (k === 'is_stale' || k === 'is_overdue') state.leadFilters[k] = false;
      else state.leadFilters[k] = '';
      if (k === 'stage_id') state.leadFilters.stage_slug = '';
      state.leadPage = 1;
      reload();
    });
  });

  container.querySelectorAll('[data-page-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = Number(btn.dataset.pageNav);
      if (p >= 1 && p <= pageData.totalPages) {
        state.leadPage = p;
        reload();
      }
    });
  });

  container.querySelectorAll('[data-open-lead]').forEach((el) => {
    el.addEventListener('click', () => {
      if (!navigator.onLine) {
        showToast('Lead history & editing require an active internet connection.', 'info');
        return;
      }
      openLeadDetailDrawer({
        leadId: el.dataset.openLead,
        profile,
        ref,
        profiles,
        onChanged: reload
      });
    });
  });

  // CSV Export (exports ALL matching filtered records, not just current page!)
  container.querySelector('#leads-export-csv')?.addEventListener('click', () => {
    const btn = container.querySelector('#leads-export-csv');
    withSubmitLock(btn, 'Exporting...', async () => {
      try {
        const rows = navigator.onLine ? await fetchLeadsForReport(state.leadFilters) : pageData.rows;
        if (rows.length === 0) {
          showToast('No records to export.', 'warning');
          return;
        }
        const columns = [
          { label: 'Customer Name', key: 'customer_name' },
          { label: 'Mobile', key: 'mobile' },
          { label: 'Area', key: 'area' },
          { label: 'Occupation', key: 'occupation' },
          { label: 'Stage', key: 'stage_name' },
          { label: 'Product', key: 'product_name' },
          { label: 'Lead Source', key: 'source_name' },
          { label: 'Expected Premium', key: 'expected_premium' },
          { label: 'Actual Premium', key: 'actual_premium' },
          { label: 'Next Follow-up', key: 'next_follow_up_date' },
          { label: 'Agent', key: 'agent_name' },
          { label: 'DO Team', key: 'do_name' },
          { label: 'Stale', value: (r) => (r.is_stale ? 'Yes' : 'No') },
          { label: 'Overdue', value: (r) => (r.is_overdue ? 'Yes' : 'No') },
          { label: 'Notes', key: 'notes' },
          { label: 'Created At (IST)', value: (r) => formatDateTimeIST(r.created_at) }
        ];
        downloadCsv(`leadtrack-leads-${new Date().toISOString().slice(0, 10)}.csv`, rows, columns);
        showToast(`Exported ${rows.length} lead(s) to CSV.`, 'success');
      } catch (err) {
        showToast(err?.message || 'CSV export failed.', 'error');
      }
    });
  });

  // Offline Queue Actions
  container.querySelector('#queue-sync-now')?.addEventListener('click', () => {
    const btn = container.querySelector('#queue-sync-now');
    withSubmitLock(btn, 'Syncing...', async () => {
      const res = await syncPendingLeads(profile.id);
      refreshSyncBadge();
      if (res.conflicts > 0) showToast(`Synced ${res.synced}, ${res.conflicts} duplicate conflict(s) need attention.`, 'warning');
      else if (res.synced > 0) showToast(`Synced ${res.synced} offline lead(s)!`, 'success');
      else if (res.failed > 0) showToast(`${res.failed} lead(s) failed to sync.`, 'error');
      reload();
    });
  });

  container.querySelectorAll('[data-retry-offline]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await retryOfflineLead(btn.dataset.retryOffline, profile.id);
      refreshSyncBadge();
      reload();
    });
  });

  container.querySelectorAll('[data-discard-offline]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Discard Queued Lead',
        message: 'Remove this offline lead from your local queue?',
        confirmLabel: 'Discard',
        danger: true
      });
      if (!ok) return;
      await discardOfflineLead(btn.dataset.discardOffline);
      refreshSyncBadge();
      reload();
    });
  });
}
