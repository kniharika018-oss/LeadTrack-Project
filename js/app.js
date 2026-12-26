// =============================================================================
// LeadTrack Authenticated App Shell & Router
// - Strictly verifies session & active user status on load (and on tab resume)
// - Enforces role-based navigation and blocks unauthorized hash routes
// - Registers Service Worker with safe update handling (preserves unsynced IndexedDB!)
// - Auto-syncs offline lead queue when internet returns
// =============================================================================

import { getRoleLabel, handleLogout, requireAuthenticatedSession, watchAuthState } from './auth.js';
import { NAV_ITEMS } from './constants.js';
import { getSyncSummary, onSyncStateChange, syncPendingLeads } from './sync.js';
import { escapeHtml, getCurrentISTMonth, getInitials } from './utils.js';
import { getNavIcon, showToast } from './ui.js';
import { renderDashboardView } from './views/dashboard-view.js';
import { openLeadFormModal, renderLeadsView } from './views/leads-view.js';
import { renderMeetingsView } from './views/meetings-view.js';
import { renderTargetsView } from './views/targets-view.js';
import { renderTeamView } from './views/team-view.js';
import { renderAdminView } from './views/admin-view.js';

const VIEW_TITLES = {
  dashboard: ['Dashboard', 'Role-based KPIs & Asia/Kolkata performance'],
  leads: ['Leads', 'Customer pipeline, visits, history & CSV export'],
  meetings: ['Meetings', 'DO & Admin meeting requests and outcomes'],
  targets: ['Targets', 'Monthly target vs actual (Asia/Kolkata)'],
  team: ['Team', 'Agents, Development Officers & reassignments'],
  admin: ['Settings', 'Lead stages, products & sources configuration']
};

const state = {
  profile: null,
  supabase: null,
  currentRoute: 'dashboard',
  dashboardMonth: getCurrentISTMonth(),
  targetsMonth: getCurrentISTMonth(),
  targetsDoFilter: '',
  meetingStatusFilter: '',
  adminTab: 'stages',
  leadFilters: null,
  leadPage: 1
};

let waitingSW = null;

function allowedNavItems() {
  if (!state.profile) return [];
  return NAV_ITEMS.filter((item) => item.roles.includes(state.profile.role));
}

function resolveAllowedRoute(route) {
  const allowed = allowedNavItems().map((i) => i.id);
  const clean = String(route || 'dashboard').replace(/^#/, '').split('?')[0].toLowerCase();
  if (allowed.includes(clean)) return clean;
  return 'dashboard';
}

function closeMobileSidebar() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sidebar-backdrop')?.classList.remove('open');
}

function renderNavigation() {
  const items = allowedNavItems();
  const sidebarNav = document.getElementById('sidebar-nav');
  const bottomInner = document.getElementById('bottom-nav-inner');

  if (sidebarNav) {
    sidebarNav.innerHTML = `
      <div class="nav-section-label">Workspace</div>
      ${items.map((item) => `
        <button type="button" class="nav-item ${state.currentRoute === item.id ? 'active' : ''}" data-nav-route="${item.id}">
          ${getNavIcon(item.id)}
          <span>${escapeHtml(item.label)}</span>
        </button>
      `).join('')}
    `;
    sidebarNav.querySelectorAll('[data-nav-route]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeMobileSidebar();
        navigate(btn.dataset.navRoute);
      });
    });
  }

  if (bottomInner) {
    const mobileItems = items.filter((i) => i.mobile).slice(0, 5);
    bottomInner.innerHTML = mobileItems.map((item) => `
      <button type="button" class="bottom-nav-item ${state.currentRoute === item.id ? 'active' : ''}" data-nav-route="${item.id}">
        ${getNavIcon(item.id)}
        <span>${escapeHtml(item.label)}</span>
      </button>
    `).join('');
    bottomInner.querySelectorAll('[data-nav-route]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.dataset.navRoute));
    });
  }
}

async function refreshSyncBadge() {
  const pill = document.getElementById('sync-status-btn');
  const txt = document.getElementById('sync-status-text');
  const banners = document.getElementById('status-banners');
  if (!pill || !txt || !state.profile) return;

  const summary = await getSyncSummary(state.profile.id).catch(() => ({ pending: 0, conflicts: 0, errors: 0, total: 0 }));
  pill.classList.remove('offline', 'pending', 'conflict');

  if (!navigator.onLine) {
    pill.classList.add('offline');
    txt.textContent = summary.pending > 0 ? `Offline (${summary.pending})` : 'Offline';
  } else if (summary.conflicts > 0) {
    pill.classList.add('conflict');
    txt.textContent = `${summary.conflicts} Conflict${summary.conflicts === 1 ? '' : 's'}`;
  } else if (summary.pending > 0) {
    pill.classList.add('pending');
    txt.textContent = `${summary.pending} Pending`;
  } else {
    txt.textContent = 'Online';
  }

  // Update banners
  const bannerParts = [];
  if (!navigator.onLine) {
    bannerParts.push(`
      <div class="banner banner-offline" role="status">
        <span><strong>You're offline.</strong> New leads will be saved safely on this device and synced once internet returns.</span>
      </div>
    `);
  }
  if (summary.conflicts > 0) {
    bannerParts.push(`
      <div class="banner banner-danger" role="alert">
        <span><strong>${summary.conflicts} offline lead duplicate conflict(s)</strong> need your review.</span>
        <button type="button" class="btn btn-danger-outline btn-sm" id="banner-open-conflicts">Review</button>
      </div>
    `);
  }
  if (waitingSW) {
    bannerParts.push(`
      <div class="banner banner-info" role="status">
        <span><strong>App update available.</strong> Updating preserves all unsynced offline leads.</span>
        <button type="button" class="btn btn-primary btn-sm" id="banner-apply-update">Update Now</button>
      </div>
    `);
  }

  if (banners) {
    banners.innerHTML = bannerParts.join('');
    banners.querySelector('#banner-open-conflicts')?.addEventListener('click', () => navigate('leads'));
    banners.querySelector('#banner-apply-update')?.addEventListener('click', () => {
      waitingSW?.postMessage({ type: 'SKIP_WAITING' });
    });
  }
}

function getContext() {
  return {
    container: document.getElementById('view-container'),
    profile: state.profile,
    state,
    navigate,
    refreshSyncBadge,
    openAddLeadModal: () => {
      openLeadFormModal({
        profile: state.profile,
        onSaved: () => {
          refreshSyncBadge();
          renderCurrentRoute();
        }
      });
    }
  };
}

function renderCurrentRoute(routeParams = {}) {
  const route = resolveAllowedRoute(state.currentRoute);
  state.currentRoute = route;

  const [title, subtitle] = VIEW_TITLES[route] || VIEW_TITLES.dashboard;
  const titleEl = document.getElementById('page-title');
  const subEl = document.getElementById('page-subtitle');
  if (titleEl) titleEl.textContent = title;
  if (subEl) subEl.textContent = subtitle;
  document.title = `${title} — LeadTrack`;

  renderNavigation();

  const ctx = getContext();
  if (route === 'leads') renderLeadsView(ctx, routeParams);
  else if (route === 'meetings') renderMeetingsView(ctx, routeParams);
  else if (route === 'targets') renderTargetsView(ctx, routeParams);
  else if (route === 'team') renderTeamView(ctx);
  else if (route === 'admin') renderAdminView(ctx);
  else renderDashboardView(ctx);
}

function navigate(route, routeParams = {}) {
  const target = resolveAllowedRoute(route);
  state.currentRoute = target;
  if (window.location.hash !== `#${target}`) {
    history.pushState({ route: target }, '', `#${target}`);
  }
  renderCurrentRoute(routeParams);
}

function setupServiceWorkerUpdates() {
  if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js', { scope: './' })
    .then((reg) => {
      if (reg.waiting) {
        waitingSW = reg.waiting;
        refreshSyncBadge();
      }
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            waitingSW = nw;
            refreshSyncBadge();
          }
        });
      });
    })
    .catch(() => {});

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}

function wireShellControls() {
  document.getElementById('menu-btn')?.addEventListener('click', () => {
    document.getElementById('sidebar')?.classList.add('open');
    document.getElementById('sidebar-backdrop')?.classList.add('open');
  });
  document.getElementById('sidebar-close')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);

  document.getElementById('logout-btn')?.addEventListener('click', () => {
    handleLogout(state.profile?.id, state.supabase);
  });

  document.getElementById('quick-add-lead-btn')?.addEventListener('click', () => {
    openLeadFormModal({
      profile: state.profile,
      onSaved: () => {
        refreshSyncBadge();
        renderCurrentRoute();
      }
    });
  });

  document.getElementById('sync-status-btn')?.addEventListener('click', async () => {
    if (!navigator.onLine) {
      navigate('leads');
      return;
    }
    const summary = await getSyncSummary(state.profile.id);
    if (summary.pending > 0) {
      const res = await syncPendingLeads(state.profile.id);
      if (res.synced > 0) showToast(`Synced ${res.synced} offline lead(s).`, 'success');
      if (res.conflicts > 0) showToast(`${res.conflicts} duplicate conflict(s) require review.`, 'warning');
      refreshSyncBadge();
      if (state.currentRoute === 'leads') renderCurrentRoute();
    } else if (summary.conflicts > 0) {
      navigate('leads');
    } else {
      showToast('All data is synced with Supabase.', 'success');
    }
  });

  window.addEventListener('hashchange', () => {
    const requested = window.location.hash.replace(/^#/, '');
    const allowed = resolveAllowedRoute(requested);
    if (requested && allowed !== requested) {
      showToast('You do not have permission to access that section.', 'warning');
    }
    state.currentRoute = allowed;
    renderCurrentRoute();
  });

  window.addEventListener('online', async () => {
    showToast('Back online — checking offline lead queue...', 'info');
    refreshSyncBadge();
    if (state.profile?.id) {
      const res = await syncPendingLeads(state.profile.id);
      if (res.synced > 0) showToast(`Automatically synced ${res.synced} offline lead(s)!`, 'success');
      if (res.conflicts > 0) showToast(`${res.conflicts} duplicate conflict(s) detected during sync.`, 'warning');
      refreshSyncBadge();
      renderCurrentRoute();
    }
  });

  window.addEventListener('offline', () => {
    showToast('You are now offline. New leads will queue locally.', 'warning');
    refreshSyncBadge();
  });

  onSyncStateChange(() => {
    refreshSyncBadge();
  });
}

async function bootstrap() {
  const sessionInfo = await requireAuthenticatedSession();
  if (!sessionInfo) return;

  state.profile = sessionInfo.profile;
  state.supabase = sessionInfo.supabase;

  // Populate sidebar user badge
  document.getElementById('sidebar-avatar').textContent = getInitials(state.profile.full_name);
  document.getElementById('sidebar-user-name').textContent = state.profile.full_name;
  document.getElementById('sidebar-user-role').textContent = getRoleLabel(state.profile.role);

  document.getElementById('boot-loader')?.classList.add('hidden');
  document.getElementById('app-shell')?.classList.remove('hidden');

  wireShellControls();
  setupServiceWorkerUpdates();

  // Watch for sign-out / revocation in other tabs
  watchAuthState(() => {
    window.location.replace('./index.html');
  });

  // Initial route
  const initialHash = window.location.hash.replace(/^#/, '');
  state.currentRoute = resolveAllowedRoute(initialHash || 'dashboard');
  if (initialHash && initialHash !== state.currentRoute) {
    showToast('Redirected: unauthorized route.', 'warning');
    history.replaceState(null, '', `#${state.currentRoute}`);
  }

  await refreshSyncBadge();
  renderCurrentRoute();

  // Trigger background sync on load if online and pending items exist
  if (navigator.onLine) {
    const res = await syncPendingLeads(state.profile.id).catch(() => null);
    if (res?.synced > 0) {
      showToast(`Synced ${res.synced} pending offline lead(s).`, 'success');
      refreshSyncBadge();
      if (state.currentRoute === 'leads') renderCurrentRoute();
    }
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);
