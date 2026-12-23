// =============================================================================
// LeadTrack Shared UI Helpers (Toast, Modal, Drawer, Form Lock, States)
// =============================================================================

import { escapeHtml } from './utils.js';

export function showToast(message, type = 'info', title = '', durationMs = 4200) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const heading = title || (
    type === 'success' ? 'Success' :
    type === 'error' ? 'Error' :
    type === 'warning' ? 'Warning' : 'Notice'
  );

  toast.innerHTML = `
    <div class="toast-body">
      <div class="toast-title">${escapeHtml(heading)}</div>
      <div>${escapeHtml(message)}</div>
    </div>
    <button type="button" class="toast-close" aria-label="Dismiss">&times;</button>
  `;

  const remove = () => {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  };
  toast.querySelector('.toast-close').addEventListener('click', remove);
  container.appendChild(toast);

  if (durationMs > 0) {
    setTimeout(remove, durationMs);
  }
}

export function renderLoadingState(label = 'Loading data...') {
  return `
    <div class="loading-state" role="status">
      <div class="spinner spinner-lg"></div>
      <p>${escapeHtml(label)}</p>
    </div>
  `;
}

export function renderEmptyState({ title, description, actionLabel = '', actionId = '' }) {
  return `
    <div class="empty-state">
      <div class="empty-state-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
      </div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(description)}</p>
      ${actionLabel && actionId ? `<button type="button" id="${escapeHtml(actionId)}" class="btn btn-primary btn-sm" style="margin-top:6px;">${escapeHtml(actionLabel)}</button>` : ''}
    </div>
  `;
}

export function renderErrorState(message, retryId = '') {
  return `
    <div class="card">
      <div class="card-body stack-md" style="align-items:center;text-align:center;padding:36px 20px;">
        <div class="badge badge-danger">Unable to load</div>
        <p style="max-width:480px;color:var(--text-secondary);font-size:0.9rem;">${escapeHtml(message || 'Something went wrong while fetching data.')}</p>
        ${retryId ? `<button type="button" id="${escapeHtml(retryId)}" class="btn btn-outline btn-sm">Retry</button>` : ''}
      </div>
    </div>
  `;
}

/**
 * Opens a responsive accessible modal dialog.
 * Returns { element, close } so callers can wire handlers safely.
 */
export function openModal({ title, bodyHtml, footerHtml = '', size = '', onClose = null }) {
  const root = document.getElementById('modal-root');
  if (!root) throw new Error('modal-root not found');
  root.innerHTML = '';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', title);

  backdrop.innerHTML = `
    <div class="modal ${size ? `modal-${size}` : ''}">
      <div class="modal-header">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close dialog">&times;</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof onClose === 'function') onClose();
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));
  document.addEventListener('keydown', onKey);
  root.appendChild(backdrop);

  const firstInput = backdrop.querySelector('input, select, textarea, button:not([data-modal-close])');
  if (firstInput) setTimeout(() => firstInput.focus(), 20);

  return { element: backdrop, close };
}

/**
 * Promise-based confirmation modal.
 */
export function confirmDialog({ title = 'Confirm Action', message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const modal = openModal({
      title,
      size: 'sm',
      bodyHtml: `<p style="font-size:0.9rem;color:var(--text-secondary);line-height:1.55;">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" data-confirm-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
      `,
      onClose: () => finish(false)
    });

    modal.element.querySelector('[data-confirm-cancel]').addEventListener('click', () => {
      finish(false);
      modal.close();
    });
    modal.element.querySelector('[data-confirm-ok]').addEventListener('click', () => {
      finish(true);
      modal.close();
    });
  });
}

/**
 * Opens a right-side slide-over drawer (used for Lead Details + History + Visits).
 */
export function openDrawer({ title, subtitle = '', bodyHtml, footerHtml = '', onClose = null }) {
  const root = document.getElementById('drawer-root');
  if (!root) throw new Error('drawer-root not found');
  root.innerHTML = '';

  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', title);

  backdrop.innerHTML = `
    <div class="drawer">
      <div class="modal-header">
        <div style="min-width:0;">
          <h2 class="modal-title truncate">${escapeHtml(title)}</h2>
          ${subtitle ? `<p class="muted" style="font-size:0.78rem;margin-top:2px;">${escapeHtml(subtitle)}</p>` : ''}
        </div>
        <button type="button" class="icon-btn" data-drawer-close aria-label="Close panel">&times;</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof onClose === 'function') onClose();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll('[data-drawer-close]').forEach((btn) => btn.addEventListener('click', close));
  document.addEventListener('keydown', onKey);
  root.appendChild(backdrop);

  return { element: backdrop, close };
}

/**
 * Wraps async form submit buttons to prevent double submissions & show spinner.
 */
export async function withSubmitLock(button, busyText, asyncFn) {
  if (!button || button.dataset.busy === '1') return;
  button.dataset.busy = '1';
  const originalHtml = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="spinner spinner-light" aria-hidden="true"></span><span>${escapeHtml(busyText)}</span>`;
  try {
    return await asyncFn();
  } finally {
    button.dataset.busy = '0';
    button.disabled = false;
    button.innerHTML = originalHtml;
  }
}

/**
 * Renders reusable pagination footer HTML.
 */
export function renderPagination({ page, totalPages, total, from, to }) {
  if (total === 0) return '';
  return `
    <div class="pagination">
      <span>Showing <strong>${from}–${to}</strong> of <strong>${total}</strong> record(s)</span>
      <div class="pagination-controls">
        <button type="button" class="btn btn-outline btn-sm" data-page-nav="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Prev</button>
        <span style="padding:0 6px;font-weight:600;">Page ${page} / ${totalPages}</span>
        <button type="button" class="btn btn-outline btn-sm" data-page-nav="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>Next</button>
      </div>
    </div>
  `;
}

/**
 * Returns simple inline SVG icon markup for navigation items.
 */
export function getNavIcon(id) {
  const icons = {
    dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
    leads: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    meetings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    targets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>',
    team: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    admin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
  };
  return icons[id] || icons.dashboard;
}
