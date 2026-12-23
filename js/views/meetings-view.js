// =============================================================================
// LeadTrack Meetings View
// - Agents request meetings with their DO or Master Admin
// - DO / Master Admin accept, reschedule, decline (with reason), mark completed + outcome
// - Agents see live status, reschedule notes, decline reasons, and outcomes
// - Completed DO meetings automatically count toward monthly targets!
// =============================================================================

import {
  createMeetingRequest,
  fetchLeadsForReport,
  fetchMeetings,
  fetchVisibleProfiles,
  updateMeeting
} from '../api.js';
import { MEETING_STATUS } from '../constants.js';
import {
  escapeHtml,
  formatDateTimeIST,
  istInputToUTCISO,
  toISTDateTimeInputValue
} from '../utils.js';
import {
  confirmDialog,
  openModal,
  renderEmptyState,
  renderErrorState,
  renderLoadingState,
  showToast,
  withSubmitLock
} from '../ui.js';

export async function renderMeetingsView(ctx, routeParams = {}) {
  const { container, profile, state } = ctx;
  if (routeParams.status !== undefined) state.meetingStatusFilter = routeParams.status;
  const statusFilter = state.meetingStatusFilter || '';

  container.innerHTML = renderLoadingState('Loading meetings...');

  if (!navigator.onLine) {
    container.innerHTML = renderEmptyState({
      title: 'Meetings unavailable offline',
      description: 'Connect to the internet to request, accept, reschedule, or review meetings.'
    });
    return;
  }

  let meetings, leads, profiles;
  try {
    [meetings, leads, profiles] = await Promise.all([
      fetchMeetings({
        status: statusFilter,
        do_id: profile.role === 'admin_do' ? profile.id : '',
        agent_id: profile.role === 'agent' ? profile.id : ''
      }),
      fetchLeadsForReport({}),
      fetchVisibleProfiles()
    ]);
  } catch (err) {
    container.innerHTML = renderErrorState(err?.message || 'Failed to load meetings.', 'mtg-retry');
    container.querySelector('#mtg-retry')?.addEventListener('click', () => renderMeetingsView(ctx));
    return;
  }

  const hosts = profiles.filter((p) => {
    if (!p.is_active) return false;
    if (profile.role === 'master_admin') return p.role === 'master_admin' || p.role === 'admin_do';
    if (profile.role === 'admin_do') return p.id === profile.id || p.role === 'master_admin';
    return p.id === profile.do_id || p.role === 'master_admin';
  });

  const canManageHostActions = (m) =>
    profile.role === 'master_admin' || (profile.role === 'admin_do' && (m.do_id === profile.id || m.host_id === profile.id));

  const tabs = [
    { key: '', label: 'All' },
    { key: 'pending', label: 'Pending' },
    { key: 'accepted', label: 'Accepted' },
    { key: 'rescheduled', label: 'Rescheduled' },
    { key: 'completed', label: 'Completed' },
    { key: 'declined', label: 'Declined' }
  ];

  container.innerHTML = `
    <div class="stack-md">
      <div class="row-between">
        <div>
          <h2 style="font-size:1.15rem;font-weight:800;">DO &amp; Admin Meetings</h2>
          <p class="muted" style="font-size:0.82rem;">Completed meetings count automatically toward monthly agent targets (Asia/Kolkata).</p>
        </div>
        <button type="button" id="mtg-new-btn" class="btn btn-primary btn-sm" ${leads.length === 0 ? 'disabled' : ''}>+ Request Meeting</button>
      </div>

      <div class="tabs" role="tablist">
        ${tabs.map((t) => `<button type="button" role="tab" class="tab-btn ${t.key === statusFilter ? 'active' : ''}" data-mtg-tab="${t.key}">${escapeHtml(t.label)}</button>`).join('')}
      </div>

      <div class="card">
        ${meetings.length === 0
          ? renderEmptyState({
              title: statusFilter ? `No ${statusFilter} meetings` : 'No meetings scheduled yet',
              description: leads.length === 0
                ? 'Add a customer lead first before requesting a joint meeting.'
                : 'Request a meeting with your Development Officer or Master Admin to collaborate on closing a lead.',
              actionLabel: leads.length > 0 ? '+ Request Meeting' : '',
              actionId: 'mtg-empty-new'
            })
          : `
            <div class="table-wrap table-desktop-only">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Meeting &amp; Lead</th>
                    <th>Requested By / Host</th>
                    <th>Scheduled (IST)</th>
                    <th>Status</th>
                    <th>Notes / Outcome</th>
                    <th class="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${meetings.map((m) => {
                    const meta = MEETING_STATUS[m.status] || { label: m.status, badge: 'badge-muted' };
                    const isMgr = canManageHostActions(m);
                    return `
                      <tr>
                        <td>
                          <strong>${escapeHtml(m.title)}</strong>
                          <div class="table-sub">${escapeHtml(m.lead?.customer_name || '—')} · ${escapeHtml(m.location_or_mode || 'In-Person')}</div>
                        </td>
                        <td>
                          <div>${escapeHtml(m.requester?.full_name || '—')}</div>
                          <div class="table-sub">Host: ${escapeHtml(m.host?.full_name || '—')}</div>
                        </td>
                        <td>${escapeHtml(formatDateTimeIST(m.scheduled_for))}</td>
                        <td><span class="badge ${meta.badge}">${escapeHtml(meta.label)}</span></td>
                        <td style="max-width:260px;">
                          ${m.outcome ? `<div style="font-size:0.82rem;"><strong>Outcome:</strong> ${escapeHtml(m.outcome)}</div>` : ''}
                          ${m.decline_reason ? `<div class="text-danger" style="font-size:0.82rem;"><strong>Reason:</strong> ${escapeHtml(m.decline_reason)}</div>` : ''}
                          ${m.reschedule_note ? `<div class="text-secondary" style="font-size:0.8rem;"><strong>Note:</strong> ${escapeHtml(m.reschedule_note)}</div>` : ''}
                          ${!m.outcome && !m.decline_reason && !m.reschedule_note && m.agenda ? `<div class="muted" style="font-size:0.8rem;">${escapeHtml(m.agenda)}</div>` : ''}
                        </td>
                        <td class="text-right">
                          <div class="row-wrap" style="justify-content:flex-end;gap:6px;">
                            ${isMgr && ['pending', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-primary btn-sm" data-mtg-accept="${escapeHtml(m.id)}">Accept</button>` : ''}
                            ${isMgr && ['pending', 'accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-outline btn-sm" data-mtg-reschedule="${escapeHtml(m.id)}">Reschedule</button>` : ''}
                            ${isMgr && ['pending', 'accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-danger-outline btn-sm" data-mtg-decline="${escapeHtml(m.id)}">Decline</button>` : ''}
                            ${isMgr && ['accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-secondary btn-sm" data-mtg-complete="${escapeHtml(m.id)}">Complete</button>` : ''}
                            ${!isMgr && m.requested_by === profile.id && ['pending', 'accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-danger-outline btn-sm" data-mtg-cancel="${escapeHtml(m.id)}">Cancel</button>` : ''}
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>

            <div class="mobile-cards-list">
              ${meetings.map((m) => {
                const meta = MEETING_STATUS[m.status] || { label: m.status, badge: 'badge-muted' };
                const isMgr = canManageHostActions(m);
                return `
                  <article class="mobile-lead-card">
                    <div class="row-between">
                      <strong>${escapeHtml(m.title)}</strong>
                      <span class="badge ${meta.badge}">${escapeHtml(meta.label)}</span>
                    </div>
                    <div class="muted" style="font-size:0.8rem;">${escapeHtml(m.lead?.customer_name || '—')} · ${escapeHtml(formatDateTimeIST(m.scheduled_for))}</div>
                    <div class="muted" style="font-size:0.78rem;">By ${escapeHtml(m.requester?.full_name || '—')} · Host: ${escapeHtml(m.host?.full_name || '—')}</div>
                    ${m.outcome ? `<div style="font-size:0.82rem;"><strong>Outcome:</strong> ${escapeHtml(m.outcome)}</div>` : ''}
                    ${m.decline_reason ? `<div class="text-danger" style="font-size:0.82rem;"><strong>Declined:</strong> ${escapeHtml(m.decline_reason)}</div>` : ''}
                    <div class="row-wrap" style="gap:6px;">
                      ${isMgr && ['pending', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-primary btn-sm" data-mtg-accept="${escapeHtml(m.id)}">Accept</button>` : ''}
                      ${isMgr && ['pending', 'accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-outline btn-sm" data-mtg-reschedule="${escapeHtml(m.id)}">Reschedule</button>` : ''}
                      ${isMgr && ['pending', 'accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-danger-outline btn-sm" data-mtg-decline="${escapeHtml(m.id)}">Decline</button>` : ''}
                      ${isMgr && ['accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-secondary btn-sm" data-mtg-complete="${escapeHtml(m.id)}">Complete</button>` : ''}
                      ${!isMgr && m.requested_by === profile.id && ['pending', 'accepted', 'rescheduled'].includes(m.status) ? `<button type="button" class="btn btn-danger-outline btn-sm" data-mtg-cancel="${escapeHtml(m.id)}">Cancel</button>` : ''}
                    </div>
                  </article>
                `;
              }).join('')}
            </div>
          `
        }
      </div>
    </div>
  `;

  const reload = () => renderMeetingsView(ctx);

  container.querySelectorAll('[data-mtg-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.meetingStatusFilter = btn.dataset.mtgTab;
      reload();
    });
  });

  const openNewMeetingModal = () => {
    const modal = openModal({
      title: 'Request Meeting with DO / Admin',
      bodyHtml: `
        <form id="mtg-form" class="form-grid-1">
          <div class="form-group">
            <label for="mf-lead" class="form-label">Customer Lead <span class="req">*</span></label>
            <select id="mf-lead" class="select" required>
              ${leads.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.customer_name)} (${escapeHtml(l.mobile)}) — ${escapeHtml(l.stage_name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="mf-host" class="form-label">Host (DO / Master Admin) <span class="req">*</span></label>
            <select id="mf-host" class="select" required>
              ${hosts.map((h) => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.full_name)} (${h.role === 'master_admin' ? 'Master Admin' : 'DO'})</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="mf-title" class="form-label">Meeting Title <span class="req">*</span></label>
            <input id="mf-title" class="input" required placeholder="e.g. Retirement Plan Closing Discussion" />
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="mf-when" class="form-label">Date &amp; Time (IST) <span class="req">*</span></label>
              <input id="mf-when" type="datetime-local" class="input" required value="${escapeHtml(toISTDateTimeInputValue(new Date(Date.now() + 86400000).toISOString()))}" />
            </div>
            <div class="form-group">
              <label for="mf-mode" class="form-label">Mode / Location</label>
              <select id="mf-mode" class="select">
                <option value="In-Person">In-Person</option>
                <option value="Video Call">Video Call</option>
                <option value="Phone Call">Phone Call</option>
                <option value="Branch Office">Branch Office</option>
                <option value="Customer Residence">Customer Residence</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label for="mf-agenda" class="form-label">Agenda / Notes</label>
            <textarea id="mf-agenda" class="textarea" placeholder="What support do you need from the DO/Admin?"></textarea>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
        <button type="button" id="mf-save" class="btn btn-primary btn-sm">Send Request</button>
      `
    });

    modal.element.querySelector('#mf-save').addEventListener('click', () => {
      const btn = modal.element.querySelector('#mf-save');
      withSubmitLock(btn, 'Sending...', async () => {
        const title = modal.element.querySelector('#mf-title').value.trim();
        const scheduled_for = istInputToUTCISO(modal.element.querySelector('#mf-when').value);
        if (title.length < 2 || !scheduled_for) {
          showToast('Please enter a meeting title and valid date/time.', 'warning');
          return;
        }
        try {
          await createMeetingRequest({
            lead_id: modal.element.querySelector('#mf-lead').value,
            host_id: modal.element.querySelector('#mf-host').value,
            title,
            scheduled_for,
            location_or_mode: modal.element.querySelector('#mf-mode').value,
            agenda: modal.element.querySelector('#mf-agenda').value.trim()
          });
          showToast('Meeting request submitted.', 'success');
          modal.close();
          reload();
        } catch (err) {
          showToast(err?.message || 'Could not request meeting.', 'error');
        }
      });
    });
  };

  container.querySelector('#mtg-new-btn')?.addEventListener('click', openNewMeetingModal);
  container.querySelector('#mtg-empty-new')?.addEventListener('click', openNewMeetingModal);

  container.querySelectorAll('[data-mtg-accept]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await updateMeeting(btn.dataset.mtgAccept, { status: 'accepted' });
        showToast('Meeting accepted.', 'success');
        reload();
      } catch (err) {
        showToast(err?.message || 'Failed to accept meeting.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-mtg-reschedule]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const meeting = meetings.find((x) => x.id === btn.dataset.mtgReschedule);
      const m = openModal({
        title: 'Reschedule Meeting',
        size: 'sm',
        bodyHtml: `
          <div class="stack-md">
            <div class="form-group">
              <label class="form-label" for="rs-when">New Date &amp; Time (IST) <span class="req">*</span></label>
              <input id="rs-when" type="datetime-local" class="input" value="${escapeHtml(toISTDateTimeInputValue(meeting?.scheduled_for))}" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="rs-note">Reschedule Note</label>
              <textarea id="rs-note" class="textarea" placeholder="Reason for new time...">${escapeHtml(meeting?.reschedule_note || '')}</textarea>
            </div>
          </div>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
          <button type="button" id="rs-save" class="btn btn-primary btn-sm">Confirm Reschedule</button>
        `
      });
      m.element.querySelector('#rs-save').addEventListener('click', () => {
        const sBtn = m.element.querySelector('#rs-save');
        withSubmitLock(sBtn, 'Saving...', async () => {
          const scheduled_for = istInputToUTCISO(m.element.querySelector('#rs-when').value);
          if (!scheduled_for) return showToast('Enter a valid date and time.', 'warning');
          try {
            await updateMeeting(meeting.id, {
              status: 'rescheduled',
              scheduled_for,
              reschedule_note: m.element.querySelector('#rs-note').value.trim() || null
            });
            showToast('Meeting rescheduled.', 'success');
            m.close();
            reload();
          } catch (err) {
            showToast(err?.message || 'Failed to reschedule.', 'error');
          }
        });
      });
    });
  });

  container.querySelectorAll('[data-mtg-decline]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = openModal({
        title: 'Decline Meeting Request',
        size: 'sm',
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="dec-reason">Decline Reason <span class="req">*</span></label>
            <textarea id="dec-reason" class="textarea" required placeholder="Explain why this meeting is declined (min 3 characters)..."></textarea>
          </div>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
          <button type="button" id="dec-save" class="btn btn-danger btn-sm">Decline Meeting</button>
        `
      });
      m.element.querySelector('#dec-save').addEventListener('click', () => {
        const sBtn = m.element.querySelector('#dec-save');
        withSubmitLock(sBtn, 'Declining...', async () => {
          const reason = m.element.querySelector('#dec-reason').value.trim();
          if (reason.length < 3) return showToast('Please provide a decline reason (at least 3 characters).', 'warning');
          try {
            await updateMeeting(btn.dataset.mtgDecline, { status: 'declined', decline_reason: reason });
            showToast('Meeting declined with reason.', 'info');
            m.close();
            reload();
          } catch (err) {
            showToast(err?.message || 'Failed to decline meeting.', 'error');
          }
        });
      });
    });
  });

  container.querySelectorAll('[data-mtg-complete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = openModal({
        title: 'Mark Meeting Completed',
        size: 'sm',
        bodyHtml: `
          <div class="stack-sm">
            <p class="muted" style="font-size:0.84rem;">Completed DO meetings automatically count toward the requesting agent's monthly target.</p>
            <div class="form-group">
              <label class="form-label" for="cmp-outcome">Meeting Outcome <span class="req">*</span></label>
              <textarea id="cmp-outcome" class="textarea" required placeholder="e.g. Proposal signed, follow-up for medicals next Tuesday..."></textarea>
            </div>
          </div>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
          <button type="button" id="cmp-save" class="btn btn-primary btn-sm">Mark Completed</button>
        `
      });
      m.element.querySelector('#cmp-save').addEventListener('click', () => {
        const sBtn = m.element.querySelector('#cmp-save');
        withSubmitLock(sBtn, 'Saving...', async () => {
          const outcome = m.element.querySelector('#cmp-outcome').value.trim();
          if (outcome.length < 2) return showToast('Please record the meeting outcome.', 'warning');
          try {
            await updateMeeting(btn.dataset.mtgComplete, {
              status: 'completed',
              outcome,
              completed_at: new Date().toISOString()
            });
            showToast('Meeting completed & counted toward targets!', 'success');
            m.close();
            reload();
          } catch (err) {
            showToast(err?.message || 'Failed to complete meeting.', 'error');
          }
        });
      });
    });
  });

  container.querySelectorAll('[data-mtg-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Cancel Meeting Request',
        message: 'Cancel this meeting request?',
        confirmLabel: 'Cancel Meeting',
        danger: true
      });
      if (!ok) return;
      try {
        await updateMeeting(btn.dataset.mtgCancel, { status: 'cancelled' });
        showToast('Meeting cancelled.', 'info');
        reload();
      } catch (err) {
        showToast(err?.message || 'Could not cancel meeting.', 'error');
      }
    });
  });
}
