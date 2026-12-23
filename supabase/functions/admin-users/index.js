// =============================================================================
// Supabase Edge Function: admin-users
// -----------------------------------------------------------------------------
// Purpose: Secure server-side user provisioning & session-revoking deactivation.
// IMPORTANT: The Supabase SERVICE_ROLE key lives ONLY in Supabase server env
//            secrets and is NEVER shipped to frontend HTML/CSS/JS files.
//
// Supported actions (POST JSON body):
//   1. { action: "create_user", full_name, email, password, mobile, role, do_id, employee_code }
//   2. { action: "set_active", user_id, is_active }
//   3. { action: "reset_password", user_id, new_password }
//
// Authorization enforced strictly using caller's verified JWT + profiles table:
//   - master_admin: may create admin_do/agent, activate/deactivate users (DO check enforced by DB trigger!)
//   - admin_do:     may ONLY create/deactivate/reactivate agents in their own team!
//   - agent:        forbidden (403)
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse({ error: 'Edge Function environment secrets are not configured.' }, 500);
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization header.' }, 401);
    }

    // Verify caller identity via user-scoped client
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: { user: caller }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !caller) {
      return jsonResponse({ error: 'Invalid or expired session.' }, 401);
    }

    // Privileged admin client (server-side only)
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    const { data: callerProfile, error: profErr } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', caller.id)
      .single();

    if (profErr || !callerProfile || !callerProfile.is_active) {
      return jsonResponse({ error: 'Your account is inactive or unauthorized.' }, 403);
    }
    if (!['master_admin', 'admin_do'].includes(callerProfile.role)) {
      return jsonResponse({ error: 'Insufficient permissions.' }, 403);
    }

    const payload = await req.json();
    const action = String(payload.action || '');

    // -------------------------------------------------------------------------
    // Action 1: create_user
    // -------------------------------------------------------------------------
    if (action === 'create_user') {
      const fullName = String(payload.full_name || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const password = String(payload.password || '');
      const mobile = String(payload.mobile || '').replace(/\D/g, '').slice(-10) || null;
      const role = String(payload.role || 'agent');
      const employeeCode = String(payload.employee_code || '').trim() || null;
      let doId = payload.do_id || null;

      if (fullName.length < 2) return jsonResponse({ error: 'Full name must be at least 2 characters.' }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse({ error: 'Enter a valid email address.' }, 400);
      if (password.length < 8) return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400);
      if (!['admin_do', 'agent'].includes(role)) return jsonResponse({ error: 'Only DO or Agent accounts can be created here.' }, 400);

      if (callerProfile.role === 'admin_do') {
        if (role !== 'agent') return jsonResponse({ error: 'Development Officers can only create Agent accounts.' }, 403);
        doId = callerProfile.id;
      } else if (role === 'agent') {
        if (!doId) return jsonResponse({ error: 'Please select a Development Officer for the new agent.' }, 400);
      } else {
        doId = null;
      }

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, role }
      });

      if (createErr || !created.user) {
        return jsonResponse({ error: createErr?.message || 'Failed to create auth user.' }, 400);
      }

      const { data: newProfile, error: insertErr } = await adminClient
        .from('profiles')
        .insert({
          id: created.user.id,
          full_name: fullName,
          email,
          mobile,
          role,
          do_id: doId,
          employee_code: employeeCode,
          is_active: true,
          created_by: callerProfile.id
        })
        .select('*')
        .single();

      if (insertErr) {
        // Roll back orphaned auth user cleanly
        await adminClient.auth.admin.deleteUser(created.user.id);
        return jsonResponse({ error: insertErr.message || 'Failed to create profile.' }, 400);
      }

      return jsonResponse({ profile: newProfile }, 201);
    }

    // -------------------------------------------------------------------------
    // Action 2: set_active (activates or deactivates & revokes Auth sessions)
    // -------------------------------------------------------------------------
    if (action === 'set_active') {
      const userId = String(payload.user_id || '');
      const isActive = Boolean(payload.is_active);
      if (!userId) return jsonResponse({ error: 'user_id is required.' }, 400);
      if (userId === callerProfile.id) return jsonResponse({ error: 'You cannot deactivate your own account.' }, 400);

      const { data: target, error: targetErr } = await adminClient
        .from('profiles')
        .select('id, role, do_id, is_active')
        .eq('id', userId)
        .single();

      if (targetErr || !target) return jsonResponse({ error: 'Target user not found.' }, 404);

      if (callerProfile.role === 'admin_do') {
        if (target.role !== 'agent' || target.do_id !== callerProfile.id) {
          return jsonResponse({ error: 'You can only manage agents in your own team.' }, 403);
        }
      }
      if (target.role === 'master_admin') {
        return jsonResponse({ error: 'Master Admin accounts cannot be deactivated here.' }, 403);
      }

      // DB trigger blocks DO deactivation while active agents are still assigned!
      const { data: updated, error: updateErr } = await adminClient
        .from('profiles')
        .update({ is_active: isActive })
        .eq('id', userId)
        .select('*')
        .single();

      if (updateErr) {
        return jsonResponse({ error: updateErr.message }, 400);
      }

      // Also ban/unban at Supabase Auth level to block token refreshes immediately
      await adminClient.auth.admin.updateUserById(userId, {
        ban_duration: isActive ? 'none' : '876000h'
      });

      return jsonResponse({ profile: updated });
    }

    // -------------------------------------------------------------------------
    // Action 3: reset_password
    // -------------------------------------------------------------------------
    if (action === 'reset_password') {
      const userId = String(payload.user_id || '');
      const newPassword = String(payload.new_password || '');
      if (!userId || newPassword.length < 8) {
        return jsonResponse({ error: 'Valid user_id and password (min 8 chars) required.' }, 400);
      }
      const { data: target } = await adminClient
        .from('profiles')
        .select('id, role, do_id')
        .eq('id', userId)
        .single();
      if (!target) return jsonResponse({ error: 'User not found.' }, 404);
      if (callerProfile.role === 'admin_do' && (target.role !== 'agent' || target.do_id !== callerProfile.id)) {
        return jsonResponse({ error: 'Forbidden.' }, 403);
      }
      if (target.role === 'master_admin' && callerProfile.id !== target.id) {
        return jsonResponse({ error: 'Forbidden.' }, 403);
      }
      const { error: resetErr } = await adminClient.auth.admin.updateUserById(userId, {
        password: newPassword
      });
      if (resetErr) return jsonResponse({ error: resetErr.message }, 400);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: 'Unsupported action.' }, 400);
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Unexpected server error.' }, 500);
  }
});
