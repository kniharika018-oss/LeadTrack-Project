// =============================================================================
// LeadTrack Public Frontend Configuration
// -----------------------------------------------------------------------------
// IMPORTANT:
//   - Only place your public SUPABASE_URL and SUPABASE_ANON_KEY here.
//   - NEVER put a service_role key or database passwords in frontend code.
//   - Access control is enforced strictly in PostgreSQL via Row Level Security.
// =============================================================================

export const APP_CONFIG = {
  SUPABASE_URL: 'https://uvxhbzfllkikzecnqtoa.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV2eGhiemZsbGtpa3plY25xdG9hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwMjczNTksImV4cCI6MjExMzYwMzM1OX0.lY2gu1O5o1YBr4Czm4FoA3l89B3_RKJ-141E3ZjPkSA',
  TIMEZONE: 'Asia/Kolkata',
  STALE_DAYS: 14,
  DEFAULT_PAGE_SIZE: 15,
  APP_VERSION: '1.0.0'
};

const STORAGE_KEY_URL = 'leadtrack_supabase_url';
const STORAGE_KEY_ANON = 'leadtrack_supabase_anon_key';

export function getSupabaseConfig() {
  const envUrl = String(APP_CONFIG.SUPABASE_URL || '').trim();
  const envKey = String(APP_CONFIG.SUPABASE_ANON_KEY || '').trim();

  if (envUrl && envKey && !envUrl.includes('YOUR_PROJECT') && !envKey.includes('YOUR_ANON')) {
    return { url: envUrl, anonKey: envKey, source: 'config' };
  }

  try {
    const localUrl = String(localStorage.getItem(STORAGE_KEY_URL) || '').trim();
    const localKey = String(localStorage.getItem(STORAGE_KEY_ANON) || '').trim();
    if (localUrl && localKey) {
      return { url: localUrl, anonKey: localKey, source: 'local' };
    }
  } catch {
    // Ignore storage access errors
  }

  return { url: '', anonKey: '', source: 'missing' };
}

export function isSupabaseConfigured() {
  const cfg = getSupabaseConfig();
  return Boolean(cfg.url && cfg.anonKey && /^https?:\/\//i.test(cfg.url));
}

export function looksLikeServiceRoleKey(key) {
  if (!key || typeof key !== 'string') return false;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(base64));
    return json.role === 'service_role';
  } catch {
    return false;
  }
}

export function saveRuntimeSupabaseConfig(url, anonKey) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanKey = String(anonKey || '').trim();
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    throw new Error('Please enter a valid Supabase project URL starting with https://');
  }
  if (!cleanKey || cleanKey.length < 20) {
    throw new Error('Please enter a valid public Supabase anon key.');
  }
  if (looksLikeServiceRoleKey(cleanKey)) {
    throw new Error('Blocked for security: never enter a service_role key in the browser. Use the public anon key only.');
  }
  localStorage.setItem(STORAGE_KEY_URL, cleanUrl);
  localStorage.setItem(STORAGE_KEY_ANON, cleanKey);
}

export function clearRuntimeSupabaseConfig() {
  try {
    localStorage.removeItem(STORAGE_KEY_URL);
    localStorage.removeItem(STORAGE_KEY_ANON);
  } catch {
    // Ignore
  }
}
