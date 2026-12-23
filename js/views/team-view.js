// =============================================================================
// LeadTrack Team Management View
// Master Admin:
//   - Create DO & Agent accounts (via secure server-side Edge Function)
//   - Reassign agents between DOs (preserves leads & history)
//   - Deactivate/reactivate agents & DOs (DB blocks DO deactivation if active agents exist!)
// Development Officer:
//   - Create agents in own team
//   - Deactivate/reactivate agents in own team
// =============================================================================

import { fetchVisibleProfiles, invokeAdminUsersFunction, reassignAgentToDo } from '../api.js';
import { escapeHtml, isValidIndianMobile, normalizeMobile } from '../utils.js';
import {
  confirmDialog,
  openModal,
  renderEmptyState,
  renderErrorState,
  renderLoadingState,
  showToast,
  withSubmitLock
} from '../ui.js';

export async function renderTeamView(ctx) {
  const { container, profile } = ctx;

  if (profile.role === 'agent') {
    container.innerHTML = renderEmptyState({
      title: 'Access Restricted',
      description: 'Team management is available only to Development Officers and Master Administrators.'
    });
    return;
  }

  container.innerHTML = renderLoadingState('Loading team directory...');

  if (!navigator.onLine) {
    container.innerHTML = renderEmptyState({
      title: 'Team Management unavailable offline',
      description: 'Connect to the internet to manage DO and agent accounts.'
    });
    return;
  }

  let profiles;
  try {
    profiles = await fetchVisibleProfiles();
  } catch (err) {
    container.innerHTML = renderErrorState(err?.message || 'Failed to load team.', 'team-retry');
    container.querySelector('#team-retry')?.addEventListener('click', () => renderTeamView(ctx));
    return;
  }

  const isMaster = profile.role === 'master_admin';
  const dos = profiles.filter((p) => p.role === 'admin_do');
  const agents = profiles.filter((p) =>
    isMaster ? p.role === 'agent' : (p.role === 'agent' && p.do_id === profile.id)
  );
  const doNameMap = new Map(dos.map((d) => [d.id, d.full_name]));
  const activeAgentCountByDo = new Map();
  for (const a of agents) {
    if (a.is_active) activeAgentCountByDo.set(a.do_id, (activeAgentCountByDo.get(a.do_id) || 0) + 1);
  }

  container.innerHTML = `
    <div class="stack-lg">
      <div class="row-between">
        <div>
          <h2 style="font-size:1.15rem;font-weight:800;">Team Management</h2>
          <p class="muted" style="font-size:0.82rem;">Account creation &amp; session-revoking deactivation run securely through the <code>admin-users</code> Edge Function.</p>
        </div>
        <div class="row-wrap">
          ${isMaster ? `<button type="button" id="team-add-do" class="btn btn-outline btn-sm">+ Create DO</button>` : ''}
          <button type="button" id="team-add-agent" class="btn btn-primary btn-sm">+ Create Agent</button>
        </div>
      </div>

      ${isMaster ? `
        <section class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Development Officers (${dos.length})</h3>
              <p class="card-subtitle">DO deactivation is blocked by the database until all active agents under them are reassigned.</p>
            </div>
          </div>
          ${dos.length === 0
            ? renderEmptyState({ title: 'No Development Officers yet', description: 'Create your first DO account to start building teams.' })
            : `
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email / Mobile</th>
                      <th>Code</th>
                      <th>Active Agents</th>
                      <th>Status</th>
                      <th class="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${dos.map((d) => {
                      const activeCount = activeAgentCountByDo.get(d.id) || 0;
                      return `
                        <tr>
                          <td><strong>${escapeHtml(d.full_name)}</strong></td>
                          <td>
                            <div>${escapeHtml(d.email)}</div>
                            <div class="table-sub mono">${escapeHtml(d.mobile || '—')}</div>
                          </td>
                          <td class="mono">${escapeHtml(d.employee_code || '—')}</td>
                          <td><strong>${activeCount}</strong></td>
                          <td><span class="badge ${d.is_active ? 'badge-success' : 'badge-muted'}">${d.is_active ? 'Active' : 'Deactivated'}</span></td>
                          <td class="text-right">
                            <button type="button" class="btn ${d.is_active ? 'btn-danger-outline' : 'btn-secondary'} btn-sm" data-toggle-active="${escapeHtml(d.id)}" data-target-active="${!d.is_active}" data-target-name="${escapeHtml(d.full_name)}" data-target-role="DO">
                              ${d.is_active ? 'Deactivate' : 'Reactivate'}
                            </button>
                          </td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            `
          }
        </section>
      ` : ''}

      <section class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Agents (${agents.length})</h3>
            <p class="card-subtitle">Lead records and history are strictly preserved when agents are deactivated or reassigned.</p>
          </div>
        </div>
        ${agents.length === 0
          ? renderEmptyState({ title: 'No agents in directory', description: 'Create an agent account to start assigning leads and monthly targets.' })
          : `
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Email / Mobile</th>
                    <th>Assigned DO</th>
                    <th>Code</th>
                    <th>Status</th>
                    <th class="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${agents.map((a) => `
                    <tr>
                      <td><strong>${escapeHtml(a.full_name)}</strong></td>
                      <td>
                        <div>${escapeHtml(a.email)}</div>
                        <div class="table-sub mono">${escapeHtml(a.mobile || '—')}</div>
                      </td>
                      <td>${escapeHtml(doNameMap.get(a.do_id) || profile.full_name)}</td>
                      <td class="mono">${escapeHtml(a.employee_code || '—')}</td>
                      <td><span class="badge ${a.is_active ? 'badge-success' : 'badge-muted'}">${a.is_active ? 'Active' : 'Deactivated'}</span></td>
                      <td class="text-right">
                        <div class="row-wrap" style="justify-content:flex-end;gap:6px;">
                          ${isMaster && dos.filter((d) => d.is_active).length > 1 ? `<button type="button" class="btn btn-outline btn-sm" data-reassign-agent="${escapeHtml(a.id)}">Reassign DO</button>` : ''}
                          <button type="button" class="btn ${a.is_active ? 'btn-danger-outline' : 'btn-secondary'} btn-sm" data-toggle-active="${escapeHtml(a.id)}" data-target-active="${!a.is_active}" data-target-name="${escapeHtml(a.full_name)}" data-target-role="Agent">
                            ${a.is_active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `
        }
      </section>
    </div>
  `;

  const reload = () => renderTeamView(ctx);

  const openCreateUserModal = (role) => {
    const isDo = role === 'admin_do';
    const activeDos = dos.filter((d) => d.is_active);
    if (!isDo && isMaster && activeDos.length === 0) {
      showToast('Create at least one active Development Officer first.', 'warning');
      return;
    }

    const modal = openModal({
      title: isDo ? 'Create Development Officer Account' : 'Create Agent Account',
      size: 'sm',
      bodyHtml: `
        <form class="form-grid-1">
          <div class="form-group">
            <label class="form-label" for="cu-name">Full Name <span class="req">*</span></label>
            <input id="cu-name" class="input" required placeholder="e.g. Meera Joshi" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cu-email">Work Email <span class="req">*</span></label>
            <input id="cu-email" type="email" class="input" required placeholder="name@leadtrack.demo" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cu-password">Temporary Password (min 8 chars) <span class="req">*</span></label>
            <input id="cu-password" type="password" class="input" minlength="8" required placeholder="At least 8 characters" />
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="cu-mobile">Mobile</label>
              <input id="cu-mobile" class="input mono" maxlength="14" placeholder="98XXXXXXXX" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cu-code">Employee Code</label>
              <input id="cu-code" class="input mono" placeholder="${isDo ? 'DO-103' : 'AG-104'}" />
            </div>
          </div>
          ${!isDo && isMaster ? `
            <div class="form-group">
              <label class="form-label" for="cu-do">Assign to Development Officer <span class="req">*</span></label>
              <select id="cu-do" class="select" required>
                ${activeDos.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.full_name)}</option>`).join('')}
              </select>
            </div>
          ` : ''}
        </form>
        <div id="cu-error" class="banner banner-danger hidden" style="margin-top:12px;"></div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
        <button type="button" id="cu-save" class="btn btn-primary btn-sm">Create Account</button>
      `
    });

    const errBox = modal.element.querySelector('#cu-error');
    const showErr = (m) => { errBox.textContent = m; errBox.classList.toggle('hidden', !m); };

    modal.element.querySelector('#cu-save').addEventListener('click', () => {
      const btn = modal.element.querySelector('#cu-save');
      withSubmitLock(btn, 'Creating...', async () => {
        showErr('');
        const full_name = modal.element.querySelector('#cu-name').value.trim();
        const email = modal.element.querySelector('#cu-email').value.trim().toLowerCase();
        const password = modal.element.querySelector('#cu-password').value;
        const rawMobile = modal.element.querySelector('#cu-mobile').value.trim();
        const mobile = rawMobile ? normalizeMobile(rawMobile) : null;
        const employee_code = modal.element.querySelector('#cu-code').value.trim() || null;
        const do_id = isDo ? null : (isMaster ? modal.element.querySelector('#cu-do').value : profile.id);

        if (full_name.length < 2) return showErr('Full name must be at least 2 characters.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showErr('Enter a valid email address.');
        if (password.length < 8) return showErr('Password must be at least 8 characters.');
        if (mobile && !isValidIndianMobile(mobile)) return showErr('Mobile must be a valid 10-digit Indian number.');

        try {
          await invokeAdminUsersFunction({
            action: 'create_user',
            full_name,
            email,
            password,
            mobile,
            role,
            do_id,
            employee_code
          });
          showToast(`${isDo ? 'DO' : 'Agent'} account created successfully!`, 'success');
          modal.close();
          reload();
        } catch (err) {
          showErr(err?.message || 'Account creation failed. Verify Edge Function deployment.');
        }
      });
    });
  };

  container.querySelector('#team-add-do')?.addEventListener('click', () => openCreateUserModal('admin_do'));
  container.querySelector('#team-add-agent')?.addEventListener('click', () => openCreateUserModal('agent'));

  container.querySelectorAll('[data-toggle-active]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const userId = btn.dataset.toggleActive;
      const targetActive = btn.dataset.targetActive === 'true';
      const name = btn.dataset.targetName;
      const roleLbl = btn.dataset.targetRole;

      const ok = await confirmDialog({
        title: `${targetActive ? 'Reactivate' : 'Deactivate'} ${roleLbl}`,
        message: targetActive
          ? `Restore login access for ${name}?`
          : `Deactivate ${name}? Their active session will be blocked immediately and all historical leads will be preserved.`,
        confirmLabel: targetActive ? 'Reactivate' : 'Deactivate',
        danger: !targetActive
      });
      if (!ok) return;

      try {
        await invokeAdminUsersFunction({
          action: 'set_active',
          user_id: userId,
          is_active: targetActive
        });
        showToast(`${name} ${targetActive ? 'reactivated' : 'deactivated'}.`, 'success');
        reload();
      } catch (err) {
        showToast(err?.message || 'Action blocked.', 'error', 'Cannot Update Status', 6000);
      }
    });
  });

  container.querySelectorAll('[data-reassign-agent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const agent = agents.find((a) => a.id === btn.dataset.reassignAgent);
      const otherDos = dos.filter((d) => d.is_active && d.id !== agent?.do_id);
      if (!agent || otherDos.length === 0) return;

      const modal = openModal({
        title: `Reassign Agent — ${agent.full_name}`,
        size: 'sm',
        bodyHtml: `
          <div class="stack-md">
            <p class="muted" style="font-size:0.86rem;">
              Moving <strong>${escapeHtml(agent.full_name)}</strong> from <strong>${escapeHtml(doNameMap.get(agent.do_id) || 'Current DO')}</strong> will preserve all leads and append a reassignment entry in each lead's history.
            </p>
            <div class="form-group">
              <label class="form-label" for="ra-new-do">New Development Officer</label>
              <select id="ra-new-do" class="select">
                ${otherDos.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.full_name)}</option>`).join('')}
              </select>
            </div>
          </div>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
          <button type="button" id="ra-save" class="btn btn-primary btn-sm">Confirm Reassignment</button>
        `
      });

      modal.element.querySelector('#ra-save').addEventListener('click', () => {
        const sBtn = modal.element.querySelector('#ra-save');
        withSubmitLock(sBtn, 'Moving...', async () => {
          try {
            const res = await reassignAgentToDo(agent.id, modal.element.querySelector('#ra-new-do').value);
            showToast(`Agent reassigned! ${res?.moved_leads ?? 0} lead(s) moved with history preserved.`, 'success');
            modal.close();
            reload();
          } catch (err) {
            showToast(err?.message || 'Reassignment failed.', 'error', 'Reassignment Blocked', 6000);
          }
        });
      });
    });
  });
}
