// =============================================================================
// LeadTrack Supabase Client Wrapper
// Loads @supabase/supabase-js v2 cleanly using public anon key ONLY.
// =============================================================================

import { getSupabaseConfig, isSupabaseConfigured, looksLikeServiceRoleKey } from './config.js';

const SUPABASE_ESM_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/+esm';

let clientInstance = null;
let loadedUrl = '';
let loadedKey = '';

export function resetSupabaseClient() {
  clientInstance = null;
  loadedUrl = '';
  loadedKey = '';
}

export async function getSupabaseClient() {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js.');
  }

  const { url, anonKey } = getSupabaseConfig();
  if (looksLikeServiceRoleKey(anonKey)) {
    throw new Error('Security Error: service_role key detected in frontend configuration. Remove it immediately.');
  }

  if (clientInstance && loadedUrl === url && loadedKey === anonKey) {
    return clientInstance;
  }

  let createClient;
  try {
    const mod = await import(SUPABASE_ESM_URL);
    createClient = mod.createClient;
  } catch (err) {
    throw new Error('Unable to load Supabase SDK. Check your internet connection and reload.');
  }

  clientInstance = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'leadtrack-auth-session'
    }
  });
  loadedUrl = url;
  loadedKey = anonKey;
  return clientInstance;
}
