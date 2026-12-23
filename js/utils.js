// =============================================================================
// LeadTrack Pure Reusable Utilities (DOM-safe, NaN-safe, Asia/Kolkata aware)
// =============================================================================

import { STALE_THRESHOLD_DAYS, TIMEZONE } from './constants.js';

/**
 * Escapes HTML special characters to prevent XSS in template rendering.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Returns safe finite number (never NaN or Infinity).
 */
export function safeNumber(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Formats INR currency safely without NaN.
 */
export function formatCurrency(amount, compact = false) {
  const value = safeNumber(amount, 0);
  if (compact && Math.abs(value) >= 10000000) {
    return `₹${(value / 10000000).toFixed(2)}Cr`;
  }
  if (compact && Math.abs(value) >= 100000) {
    return `₹${(value / 100000).toFixed(2)}L`;
  }
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(value);
  } catch {
    return `₹${Math.round(value)}`;
  }
}

/**
 * Calculates target achievement percentage safely (returns 0 when target <= 0).
 */
export function calcAchievementPct(actual, target) {
  const a = safeNumber(actual, 0);
  const t = safeNumber(target, 0);
  if (t <= 0) return a > 0 ? 100 : 0;
  const pct = (a / t) * 100;
  return Number.isFinite(pct) ? Math.round(pct * 10) / 10 : 0;
}

/**
 * Remaining target value (never negative).
 */
export function calcRemaining(actual, target) {
  return Math.max(0, safeNumber(target, 0) - safeNumber(actual, 0));
}

/**
 * Normalizes Indian mobile number to 10 digits.
 */
export function normalizeMobile(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

export function isValidIndianMobile(raw) {
  return /^[6-9]\d{9}$/.test(normalizeMobile(raw));
}

/**
 * Generates RFC4122-style UUID v4 (uses crypto.randomUUID when available).
 */
export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Returns current YYYY-MM string strictly in Asia/Kolkata timezone.
 */
export function getCurrentISTMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  return `${year}-${month}`;
}

/**
 * Returns current YYYY-MM-DD date string strictly in Asia/Kolkata timezone.
 */
export function getCurrentISTDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Converts a YYYY-MM month string into exact UTC ISO start/end boundaries for IST.
 * Example: '2026-12' -> start: '2026-11-30T18:30:00.000Z', end: '2026-12-31T18:30:00.000Z'
 */
export function getISTMonthRangeUTC(monthStr) {
  const match = String(monthStr || '').match(/^(\d{4})-(\d{2})/);
  const base = match ? `${match[1]}-${match[2]}` : getCurrentISTMonth();
  const [y, m] = base.split('-').map(Number);
  const startUtc = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0) - 5.5 * 3600 * 1000);
  const endUtc = new Date(Date.UTC(y, m, 1, 0, 0, 0) - 5.5 * 3600 * 1000);
  return {
    month: base,
    monthDate: `${base}-01`,
    startISO: startUtc.toISOString(),
    endISO: endUtc.toISOString()
  };
}

/**
 * Shifts a YYYY-MM month string by offset months.
 */
export function shiftMonth(monthStr, deltaMonths) {
  const [y, m] = String(monthStr || getCurrentISTMonth()).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const yr = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${yr}-${mo}`;
}

/**
 * Formats a YYYY-MM string nicely (e.g. "Dec 2026").
 */
export function formatMonthLabel(monthStr) {
  const [y, m] = String(monthStr || '').split('-').map(Number);
  if (!y || !m) return String(monthStr || '—');
  return new Intl.DateTimeFormat('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: TIMEZONE
  }).format(new Date(Date.UTC(y, m - 1, 15)));
}

/**
 * Formats ISO timestamp in IST date/time.
 */
export function formatDateTimeIST(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(d);
}

/**
 * Formats date only in IST.
 */
export function formatDateIST(dateStr) {
  if (!dateStr) return '—';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))
    ? new Date(`${dateStr}T00:00:00+05:30`)
    : new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(d);
}

/**
 * Converts UTC/ISO timestamp to datetime-local input value in IST (YYYY-MM-DDTHH:mm).
 */
export function toISTDateTimeInputValue(iso = new Date().toISOString()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

/**
 * Parses a datetime-local value (treated as IST) to ISO UTC string.
 */
export function istInputToUTCISO(localVal) {
  if (!localVal) return null;
  const trimmed = String(localVal).trim();
  const d = trimmed.includes('+') || trimmed.endsWith('Z')
    ? new Date(trimmed)
    : new Date(`${trimmed}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Stale lead business rule:
 *   - Policy Issued and Lost leads are NEVER stale.
 *   - Otherwise stale after 14 days without stage change, note update, visit, or follow-up update.
 */
export function computeIsStaleLead(lead, now = new Date()) {
  if (!lead) return false;
  const slug = String(lead.stage_slug || lead.stage_name || '').toLowerCase().replace(/\s+/g, '_');
  if (lead.stage_is_terminal === true || slug === 'policy_issued' || slug === 'lost') {
    return false;
  }
  const refTime = new Date(lead.last_activity_at || lead.updated_at || lead.created_at);
  if (Number.isNaN(refTime.getTime())) return false;
  const diffDays = (now.getTime() - refTime.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays > STALE_THRESHOLD_DAYS;
}

/**
 * Overdue follow-up rule (non-terminal lead with next_follow_up_date strictly before today in IST).
 */
export function computeIsOverdueLead(lead, now = new Date()) {
  if (!lead || !lead.next_follow_up_date) return false;
  const slug = String(lead.stage_slug || lead.stage_name || '').toLowerCase().replace(/\s+/g, '_');
  if (lead.stage_is_terminal === true || slug === 'policy_issued' || slug === 'lost') {
    return false;
  }
  const todayIST = getCurrentISTDate(now);
  return String(lead.next_follow_up_date).slice(0, 10) < todayIST;
}

/**
 * Escapes a single CSV cell safely, mitigating spreadsheet formula injection.
 */
export function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Converts array of objects + column defs into RFC4180 CSV text.
 */
export function buildCsvString(rows, columns) {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(',');
  const lines = rows.map((row) =>
    columns.map((c) => {
      const val = typeof c.value === 'function' ? c.value(row) : row[c.key];
      return escapeCsvCell(val);
    }).join(',')
  );
  return [header, ...lines].join('\r\n');
}

/**
 * Triggers CSV file download in browser.
 */
export function downloadCsv(filename, rows, columns) {
  const csv = '\uFEFF' + buildCsvString(rows, columns);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Debounce helper for search inputs.
 */
export function debounce(fn, waitMs = 280) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
}

/**
 * Creates a slug from display label.
 */
export function slugify(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Returns 1-2 letter uppercase initials for avatar circles.
 */
export function getInitials(name) {
  const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Pagination slice helper (for client-side/offline lists & tests).
 */
export function paginate(items, page = 1, pageSize = 15) {
  const total = Array.isArray(items) ? items.length : 0;
  const safeSize = Math.max(1, safeNumber(pageSize, 15));
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(Math.max(1, Math.floor(safeNumber(page, 1))), totalPages);
  const start = (safePage - 1) * safeSize;
  return {
    items: (items || []).slice(start, start + safeSize),
    page: safePage,
    pageSize: safeSize,
    total,
    totalPages,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(total, start + safeSize)
  };
}

/**
 * Checks whether an error looks like a network/offline failure.
 */
export function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('offline')
  );
}
