# LeadTrack — Test Case Verification Report (TC01–TC28)

> **Important Transparency Note:**
> The workspace (`c:\Users\kniha\OneDrive\Desktop\Bluconn`) was empty at the start of this build and did **not** contain the *Bluconn LeadTrack Round 2 PDF* file. Therefore, the 28 test cases below were mapped directly to the six test groups specified in the project requirements (`TC01–TC05`, `TC06–TC10`, `TC11–TC16`, `TC17–TC18`, `TC19–TC23`, `TC24–TC28`). If the PDF contains additional exact steps or wording, cross-check against those criteria after connecting a live Supabase project.

## Summary Status
- **Automated Static & Security Hygiene (`npm run check`):** **PASS** (24 JS files syntax-verified, 28 frontend files scanned clean, zero TypeScript/React/Vue/Angular, zero LIC logo, zero `service_role` keys exposed, 9/9 tables + RLS verified, all assets present).
- **Automated Business Logic Unit Tests (`npm test`):** **PASS** (18/18 passing via `node --test`).
- **Live End-to-End Supabase / Vercel / Android PWA Checks:** **Pending Live Credentials** (no Supabase URL/Anon key or deployed Vercel URL configured in this workspace yet). Follow [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md) to execute live database, Auth, RLS, Edge Function, and Android install verification.

---

## TC01–TC05: Access & Users
| ID | Scenario | Implementation Verified | Verification Status |
|---|---|---|---|
| TC01 | Secure login & generic invalid-login error | `js/auth.js` (`signInWithPassword`), `GENERIC_LOGIN_ERROR` avoids user enumeration; double-submit lock via `withSubmitLock` | Automated PASS (`tests/logic.test.js`) · Live E2E pending Supabase |
| TC02 | No public registration & secret key protection | No signup route/form in `index.html`; `js/config.js` blocks `service_role` JWTs; `service_role` used only in `supabase/functions/admin-users/index.js` | Automated PASS · Live Supabase Auth toggle check pending |
| TC03 | Role-based navigation & unauthorized URL blocking | `js/constants.js` (`NAV_ITEMS`) + `js/app.js` (`resolveAllowedRoute`) block agents from `#team`/`#admin` and DOs from `#admin` | Automated PASS · Live E2E pending |
| TC04 | Create/deactivate users & block deactivated active sessions | `admin-users` Edge Function bans Auth user; `schema.sql` helpers check `is_active = true` on every RLS evaluation (blocks unexpired JWTs immediately) | Code/SQL Verified · Live Edge Function test pending |
| TC05 | Prevent DO deactivation until active agents are reassigned | `trg_prevent_do_deactivation` trigger in `supabase/schema.sql` raises exception while active agents reference `do_id` | Code/SQL Verified · Live DB test pending |

## TC06–TC10: Data Isolation (PostgreSQL RLS)
| ID | Scenario | Implementation Verified | Verification Status |
|---|---|---|---|
| TC06 | Anonymous API access blocked | `supabase/rls.sql` revokes all privileges from `anon` on all 9 tables and `leads_enriched` view | Code/SQL Verified · Live API test pending |
| TC07 | Master Admin sees all authorized org data | `is_master_admin()` RLS grants across all 9 tables | Code/SQL Verified · Live E2E pending |
| TC08 | DO sees only their own team data | `is_admin_do() AND do_id = auth.uid()` policies on `profiles`, `leads`, `agent_visits`, `meetings`, `monthly_targets` | Code/SQL Verified · Live E2E pending |
| TC09 | Agent sees only their own leads & personal targets/meetings | `is_active_agent() AND assigned_agent_id = auth.uid()` / `agent_id = auth.uid()` / `requested_by = auth.uid()` | Code/SQL Verified · Live E2E pending |
| TC10 | Lead history immutable & XSS-safe rendering | `stage_history_update` / `stage_history_delete` policies return `false`; all user values pass `escapeHtml()` | Automated PASS · Live API test pending |

## TC11–TC16: Leads & Stages
| ID | Scenario | Implementation Verified | Verification Status |
|---|---|---|---|
| TC11 | Add/edit leads with validation & Indian mobile normalization | `js/views/leads-view.js` + `normalizeMobile` / `isValidIndianMobile` + SQL `CHECK (mobile ~ '^[6-9][0-9]{9}$')` | Automated PASS · Live E2E pending |
| TC12 | Duplicate mobile prevention per DO team (allowed across different DOs) | `UNIQUE (do_id, mobile)` + `check_duplicate_mobile` RPC + live form warning; verified in `seed.sql` | Code/SQL Verified · Live E2E pending |
| TC13 | Stage change audit trail & reassignment history preservation | `trg_leads_after_audit` logs `created`, `stage_change`, and `reassigned` rows with actor + timestamp | Code/SQL Verified · Live E2E pending |
| TC14 | Stale lead rule (14 days; Policy Issued & Lost excluded) | `leads_enriched.is_stale` SQL view + `computeIsStaleLead()` JS util + stale banner & filter | Automated PASS · Live E2E pending |
| TC15 | Overdue follow-up highlight in IST & visit updates activity | `leads_enriched.is_overdue` + `computeIsOverdueLead()` + `trg_agent_visits_after_insert` refreshes `last_activity_at` | Automated PASS · Live E2E pending |
| TC16 | Stage add/rename/reorder/deactivate, delete block when in use, CSV export | `js/views/admin-view.js` + `trg_prevent_stage_delete` + `escapeCsvCell` formula-injection protection | Automated PASS · Live E2E pending |

## TC17–TC18: Meetings
| ID | Scenario | Implementation Verified | Verification Status |
|---|---|---|---|
| TC17 | Request meeting, accept, reschedule, decline (reason required), record outcome | `js/views/meetings-view.js` + `meetings_decline_reason_required` SQL constraint + status badges for agents | Code/SQL Verified · Live E2E pending |
| TC18 | Completed DO meetings count toward monthly targets | `get_targets_with_actuals` RPC counts `status = 'completed'` inside IST month bounds; `trg_meetings_after_update` refreshes lead activity | Code/SQL Verified · Live E2E pending |

## TC19–TC23: Targets & Dashboards
| ID | Scenario | Implementation Verified | Verification Status |
|---|---|---|---|
| TC19 | Asia/Kolkata monthly reporting window boundaries | `getISTMonthRangeUTC()` & SQL `AT TIME ZONE 'Asia/Kolkata'` verified at midnight boundary (`2026-11-30T18:30:00.000Z`) | Automated PASS · Live E2E pending |
| TC20 | Achievement %, progress bars & remaining target calculation | `calcAchievementPct()`, `calcRemaining()`, zero-target safe, never produces `NaN` | Automated PASS · Live E2E pending |
| TC21 | Role-based KPI cards & safe currency formatting | `computeDashboardKPIs()` excludes lost leads from expected premium; `formatCurrency()` safe | Automated PASS · Live E2E pending |
| TC22 | Clickable KPIs & donut chart open matching filtered leads | `js/views/dashboard-view.js` navigates to `#leads` with `stage_id`, `stage_slug`, `is_stale`, or `is_overdue` | Code Verified · Live E2E pending |
| TC23 | Empty states, combined multi-filters, filtered totals & pagination | `leads-view.js`, `renderEmptyState()`, `paginate()`, server-side `.range()` + CSV report export | Automated PASS · Live E2E pending |

## TC24–TC28: PWA, Offline & Deployment
| ID | Scenario | Implementation Verified | Verification Status |
|---|---|---|---|
| TC24 | Installable Android PWA (`standalone`, icons 192/512/maskable, `#145C45`) | `manifest.webmanifest`, `assets/icons/*`, `beforeinstallprompt` handler | Automated PASS · Android Chrome install test pending deployed HTTPS |
| TC25 | Responsive layout down to `360px` screens | Dedicated mobile cards, bottom navigation, slide-out drawer sidebar, stacked filters | Code Verified · Visual browser smoke test next |
| TC26 | Offline lead capture, auto-sync, idempotency & duplicate conflict alert | `js/db-offline.js` (IndexedDB), `js/sync.js`, `sync_offline_lead` RPC (`client_uuid UNIQUE` + `duplicate_conflict`) | Automated PASS · Live airplane-mode test pending |
| TC27 | Logout unsynced warning, cache wipe & SW update preserving IndexedDB | `js/auth.js` (`handleLogout`), `sw.js` (`CLEAR_CUSTOMER_CACHE`, never wipes IndexedDB), update banner in `js/app.js` | Code Verified · Live E2E pending |
| TC28 | Vercel deployment config & security headers | `vercel.json` (`X-Frame-Options: DENY`, `nosniff`, `HSTS`, `no-cache` on `/sw.js`), `docs/DEPLOYMENT.md` | Automated PASS · Live Vercel deploy pending |

---

## Live Checks Still Required Before Final Submission
1. Create a Supabase project and run `supabase/schema.sql`, `supabase/rls.sql`, and `supabase/seed.sql`.
2. Disable public email sign-up in Supabase Auth.
3. Deploy `supabase/functions/admin-users/index.js` and test creating/deactivating a DO and an Agent.
4. Enter `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `js/config.js` and deploy to Vercel.
5. Run live end-to-end checks for TC01–TC28 using Master Admin, DO 1, DO 2, and Agent accounts, including airplane-mode offline lead entry + reconnect sync + duplicate conflict.
6. Test Android Chrome installation on the HTTPS Vercel URL.
