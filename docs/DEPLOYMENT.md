# LeadTrack — Supabase & Vercel Deployment Guide

## 1. Prerequisites
- A free [Supabase](https://supabase.com/) project
- A free [Vercel](https://vercel.com/) account
- Optional: Supabase CLI (`npm i -g supabase`) to deploy the `admin-users` Edge Function

---

## 2. Database Setup (Supabase)

1. Open your Supabase project -> **SQL Editor** -> **New Query**.
2. Paste and run the full contents of [`supabase/schema.sql`](../supabase/schema.sql).
   - Creates all 9 tables: `profiles`, `leads`, `lead_stage_history`, `monthly_targets`, `meetings`, `agent_visits`, `products`, `lead_sources`, `lead_stages`.
   - Adds normalization triggers, stale/overdue `leads_enriched` view, duplicate-mobile unique index `(do_id, mobile)`, and atomic RPCs (`sync_offline_lead`, `reassign_lead`, `reassign_agent`, `get_targets_with_actuals`, etc.).
3. Paste and run the full contents of [`supabase/rls.sql`](../supabase/rls.sql).
   - Enables strict PostgreSQL Row Level Security on all 9 tables.
   - Blocks `anon` access completely.
   - Blocks deactivated users immediately even if they hold an unexpired JWT.
4. Paste and run Step 1 of [`supabase/seed.sql`](../supabase/seed.sql) to insert default stages, products, and lead sources.

---

## 3. Authentication Setup & First Master Admin

1. In Supabase Dashboard -> **Authentication** -> **Providers** -> **Email**:
   - Keep **Email** enabled.
   - Disable **Allow new users to sign up** (public registration must remain disabled).
2. In **Authentication** -> **Users** -> **Add User**:
   - Create your initial **Master Admin** (e.g., `admin@leadtrack.demo` with a strong password) and check **Auto Confirm User**.
3. Optionally create the dummy DO and Agent users listed in the header comment of `supabase/seed.sql`.
4. Re-run [`supabase/seed.sql`](../supabase/seed.sql) Step 2 in the SQL Editor to automatically insert the corresponding `profiles`, dummy leads, visits, meetings, and monthly targets.
   - Or insert just the Master Admin profile manually:
     ```sql
     INSERT INTO public.profiles (id, full_name, email, role, is_active, employee_code)
     VALUES ('<AUTH_USER_UUID>', 'Ananya Kulkarni', 'admin@leadtrack.demo', 'master_admin', true, 'MA-001');
     ```

---

## 4. Deploy the `admin-users` Edge Function (Required for Creating/Deactivating Users in UI)

> **Security:** The `SUPABASE_SERVICE_ROLE_KEY` lives **only** inside Supabase Edge Function server secrets — never in `js/config.js` or frontend code.

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy admin-users --entrypoint ./functions/admin-users/index.js
```

Supabase automatically injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions at runtime.

---

## 5. Configure Frontend (`js/config.js`)

Open `js/config.js` and fill in your **public** project values (from Supabase Dashboard -> **Settings** -> **API**):

```js
export const APP_CONFIG = {
  SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR_PUBLIC_ANON_KEY',
  TIMEZONE: 'Asia/Kolkata',
  STALE_DAYS: 14,
  DEFAULT_PAGE_SIZE: 15,
  APP_VERSION: '1.0.0'
};
```

Do **NOT** paste the `service_role` key here (`js/config.js` actively rejects JWTs with `role: "service_role"`).

---

## 6. Deploy to Vercel

1. Push the repository to GitHub/GitLab/Bitbucket (or run `npx vercel`).
2. In Vercel -> **Add New Project**:
   - **Framework Preset:** Other
   - **Build Command:** *(leave empty)*
   - **Output Directory:** `.`
3. Deploy! Vercel automatically applies security headers and `no-cache` headers on `/sw.js` from [`vercel.json`](../vercel.json).
4. In Supabase Dashboard -> **Authentication** -> **URL Configuration**:
   - Add your production Vercel URL (`https://your-app.vercel.app`) to **Site URL** and **Redirect URLs**.

---

## 7. Android PWA Installation Check
1. Open the deployed HTTPS Vercel URL in Chrome on Android.
2. Verify the install prompt or tap menu **⋮** -> **Install app** / **Add to Home screen**.
3. Open from home screen to verify standalone full-screen launch with `#145C45` theme color and LeadTrack icon.
