// =============================================================================
// LeadTrack Login Page Controller
// =============================================================================

import {
  isSupabaseConfigured,
  saveRuntimeSupabaseConfig,
  clearRuntimeSupabaseConfig,
  getSupabaseConfig
} from './config.js';
import { signInWithPassword, fetchActiveProfile } from './auth.js';
import { getSupabaseClient, resetSupabaseClient } from './supabase-client.js';
import { showToast, withSubmitLock } from './ui.js';
import { GENERIC_LOGIN_ERROR } from './constants.js';

let deferredInstallPrompt = null;

function registerSW() {
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

function setupPWAInstall() {
  const wrap = document.getElementById('install-pwa-wrap');
  const btn = document.getElementById('install-pwa-btn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    wrap?.classList.remove('hidden');
  });
  btn?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    wrap?.classList.add('hidden');
  });
}

function showAlert(message) {
  const el = document.getElementById('login-alert');
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function updateSetupBanner() {
  const banner = document.getElementById('supabase-setup-banner');
  const cfg = getSupabaseConfig();
  if (!isSupabaseConfigured()) {
    banner.classList.remove('hidden');
  } else if (cfg.source === 'local') {
    banner.classList.remove('hidden');
    banner.querySelector('strong').textContent = 'Connected via browser configuration';
    document.getElementById('cfg-url').value = cfg.url;
    document.getElementById('cfg-anon').value = cfg.anonKey;
  } else {
    banner.classList.add('hidden');
  }
}

async function redirectIfAlreadySignedIn() {
  if (!isSupabaseConfigured()) return;
  try {
    const supabase = await getSupabaseClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const profile = await fetchActiveProfile(supabase, session.user.id);
    if (profile && profile.is_active) {
      window.location.replace('./dashboard.html#dashboard');
    } else {
      await supabase.auth.signOut().catch(() => {});
    }
  } catch {
    // Stay on login page
  }
}

function init() {
  registerSW();
  setupPWAInstall();
  updateSetupBanner();

  const params = new URLSearchParams(window.location.search);
  const msg = params.get('msg');
  if (msg) showAlert(msg);

  // Password visibility toggle
  const pwdInput = document.getElementById('password');
  const toggleBtn = document.getElementById('toggle-password');
  toggleBtn?.addEventListener('click', () => {
    const isHidden = pwdInput.type === 'password';
    pwdInput.type = isHidden ? 'text' : 'password';
    toggleBtn.textContent = isHidden ? 'Hide' : 'Show';
    toggleBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
  });

  // Setup toggle
  document.getElementById('toggle-setup-form')?.addEventListener('click', () => {
    document.getElementById('runtime-config-form')?.classList.toggle('hidden');
  });

  document.getElementById('runtime-config-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      const url = document.getElementById('cfg-url').value;
      const anon = document.getElementById('cfg-anon').value;
      saveRuntimeSupabaseConfig(url, anon);
      resetSupabaseClient();
      updateSetupBanner();
      document.getElementById('runtime-config-form').classList.add('hidden');
      showToast('Supabase connection saved in this browser.', 'success');
      showAlert('');
    } catch (err) {
      showAlert(err.message);
    }
  });

  document.getElementById('clear-runtime-config')?.addEventListener('click', () => {
    clearRuntimeSupabaseConfig();
    resetSupabaseClient();
    document.getElementById('cfg-url').value = '';
    document.getElementById('cfg-anon').value = '';
    updateSetupBanner();
    showToast('Browser connection settings cleared.', 'info');
  });

  // Login submit with double-submit guard
  const form = document.getElementById('login-form');
  const submitBtn = document.getElementById('login-submit');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');

    if (!isSupabaseConfigured()) {
      showAlert('Please configure your Supabase Project URL and Anon Key first.');
      document.getElementById('runtime-config-form')?.classList.remove('hidden');
      return;
    }

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    if (!email || !password) {
      showAlert(GENERIC_LOGIN_ERROR);
      return;
    }

    await withSubmitLock(submitBtn, 'Signing in...', async () => {
      try {
        await signInWithPassword(email, password);
        window.location.replace('./dashboard.html#dashboard');
      } catch (err) {
        showAlert(err?.message || GENERIC_LOGIN_ERROR);
      }
    });
  });

  redirectIfAlreadySignedIn();
}

document.addEventListener('DOMContentLoaded', init);
