// =============================================================================
// LeadTrack Authentication & Session Management
// Security rules:
//   - No public registration
//   - Generic login error (prevents account enumeration)
//   - Blocks deactivated users immediately (including active sessions!)
//   - Warns before logout if unsynced offline leads exist
//   - Clears cached customer data from IndexedDB & Service Worker on logout
// =============================================================================

import { getSupabaseClient } from './supabase-client.js';
import { GENERIC_LOGIN_ERROR, INACTIVE_ACCOUNT_ERROR, ROLE_LABELS } from './constants.js';
import { clearCustomerCache, getPendingOfflineCount, setCachedData, getCachedData } from './db-offline.js';
import { confirmDialog } from './ui.js';
import { isNetworkError } from './utils.js';

const PROFILE_CACHE_KEY = 'active_profile';

export async function signInWithPassword(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');

  if (!cleanEmail || !cleanPassword) {
    throw new Error(GENERIC_LOGIN_ERROR);
  }

  const supabase = await getSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password: cleanPassword
  });

  if (error || !data?.session?.user) {
    // Always return generic error for invalid credentials
    throw new Error(GENERIC_LOGIN_ERROR);
  }

  // Immediately verify active status from database profile
  const profile = await fetchActiveProfile(supabase, data.session.user.id);
  if (!profile) {
    await supabase.auth.signOut().catch(() => {});
    throw new Error(GENERIC_LOGIN_ERROR);
  }
  if (!profile.is_active) {
    await supabase.auth.signOut().catch(() => {});
    throw new Error(INACTIVE_ACCOUNT_ERROR);
  }

  await setCachedData(PROFILE_CACHE_KEY, profile);
  return { session: data.session, profile };
}

export async function fetchActiveProfile(supabase, userId = null) {
  const { data, error } = await supabase.rpc('get_my_profile');
  if (!error && Array.isArray(data) && data.length > 0) {
    return data[0];
  }
  if (userId) {
    const { data: row, error: rowErr } = await supabase
      .from('profiles')
      .select('id, full_name, email, mobile, role, do_id, employee_code, is_active')
      .eq('id', userId)
      .maybeSingle();
    if (!rowErr && row) return row;
  }
  return null;
}

/**
 * Verifies current session on dashboard load.
 * Supports graceful offline workspace resume if user already signed in previously,
 * while strictly checking active status whenever online!
 */
export async function requireAuthenticatedSession() {
  try {
    const supabase = await getSupabaseClient();
    const { data: { session }, error } = await supabase.auth.getSession();

    if (error || !session?.user) {
      // Offline check: only allow resume if a session token exists in localStorage
      if (isNetworkError(error)) {
        const cached = await getCachedData(PROFILE_CACHE_KEY);
        if (cached && cached.is_active) return { profile: cached, offline: true, supabase: null };
      }
      redirectToLogin();
      return null;
    }

    try {
      const profile = await fetchActiveProfile(supabase, session.user.id);
      if (!profile || !profile.is_active) {
        await forceClearAndSignOut(supabase);
        redirectToLogin(INACTIVE_ACCOUNT_ERROR);
        return null;
      }
      await setCachedData(PROFILE_CACHE_KEY, profile);
      return { profile, session, offline: false, supabase };
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedData(PROFILE_CACHE_KEY);
        if (cached && cached.id === session.user.id && cached.is_active) {
          return { profile: cached, session, offline: true, supabase };
        }
      }
      throw err;
    }
  } catch (err) {
    if (isNetworkError(err)) {
      const cached = await getCachedData(PROFILE_CACHE_KEY);
      if (cached && cached.is_active) {
        return { profile: cached, session: null, offline: true, supabase: null };
      }
    }
    redirectToLogin(err?.message || '');
    return null;
  }
}

export async function clearRuntimeCaches() {
  await clearCustomerCache();
  // Ask Service Worker to purge any runtime API/customer caches
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CUSTOMER_CACHE' });
  }
}

export async function forceClearAndSignOut(supabase = null) {
  try {
    const client = supabase || await getSupabaseClient();
    await client.auth.signOut();
  } catch {
    // Ignore network errors while signing out
  }
  await clearRuntimeCaches();
}

/**
 * Safe logout flow: warns user if unsynced offline leads exist!
 */
export async function handleLogout(userId, supabase = null) {
  const pendingCount = await getPendingOfflineCount(userId).catch(() => 0);

  if (pendingCount > 0) {
    const confirmed = await confirmDialog({
      title: 'Unsynced Offline Leads Pending',
      message: `You have ${pendingCount} offline lead(s) not yet synced to the server. Your unsynced queue will be preserved on this device, while cached customer records will be cleared. Sign out anyway?`,
      confirmLabel: 'Sign out anyway',
      cancelLabel: 'Stay & Sync',
      danger: true
    });
    if (!confirmed) return false;
  } else {
    const confirmed = await confirmDialog({
      title: 'Sign out of LeadTrack',
      message: 'Cached customer data will be cleared from this device for security.',
      confirmLabel: 'Sign out',
      cancelLabel: 'Cancel'
    });
    if (!confirmed) return false;
  }

  await forceClearAndSignOut(supabase);
  redirectToLogin();
  return true;
}

export function redirectToLogin(reason = '') {
  const target = reason
    ? `./index.html?msg=${encodeURIComponent(reason)}`
    : './index.html';
  window.location.replace(target);
}

export function getRoleLabel(role) {
  return ROLE_LABELS[role] || 'User';
}

export function watchAuthState(onInvalidated) {
  getSupabaseClient()
    .then((supabase) => {
      supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT' || !session) {
          onInvalidated?.();
        }
      });
    })
    .catch(() => {});
}
