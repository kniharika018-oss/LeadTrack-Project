# LeadTrack — Insurance Lead Management & Performance Tracking PWA

LeadTrack is a responsive, installable Progressive Web Application built with **pure HTML5, CSS3, and Vanilla JavaScript (ES Modules)** backed by **Supabase (PostgreSQL, Auth, Row Level Security, and Edge Functions)**. It enables **Agents**, **Development Officers (DOs)**, and **Master Administrators** to track customer leads, stage history, visits, joint meetings, stale leads, monthly targets (`Asia/Kolkata`), and offline lead entry.

> **No LIC logo used.** LeadTrack uses its own geometric emerald brand mark (`assets/icons/icon.svg`). All seed records use dummy customer data only.

---

## Tech Stack
- **Frontend:** HTML5, CSS3, Vanilla JavaScript (zero React, Vue, Angular, or TypeScript)
- **Backend & Database:** Supabase (PostgreSQL + Auth + Row Level Security + RPCs + Deno JS Edge Function)
- **Charts:** Lightweight zero-dependency SVG charts
- **Offline Storage:** IndexedDB (`leadtrack_offline_db`) + Service Worker (`sw.js`)
- **Hosting:** Vercel (with security headers in `vercel.json`)

---

## Folder Structure
```text
├── index.html                  # Login page (no public registration)
├── dashboard.html              # Role-aware authenticated SPA shell
├── offline.html                # Offline fallback page
├── manifest.webmanifest        # PWA manifest (standalone, #145C45)
├── sw.js                       # Service worker (safe updates, logout cache wipe)
├── vercel.json                 # Vercel headers & deployment config
├── assets/icons/               # LeadTrack SVG + generated PNG icons (192, 512, maskable)
├── css/                        # Modular design system (variables, base, auth, layout, components)
├── js/
│   ├── config.js               # Public SUPABASE_URL & SUPABASE_ANON_KEY only
│   ├── constants.js            # Roles, status badges, defaults
│   ├── utils.js                # IST dates, INR formatting, CSV escaping, stale calc, XSS escape
│   ├── db-offline.js           # IndexedDB offline lead queue & cache snapshots
│   ├── supabase-client.js      # Supabase v2 client loader
│   ├── auth.js                 # Session guard, active check, generic errors, safe logout
│   ├── api.js                  # Reusable RLS-backed Supabase queries & RPCs
│   ├── sync.js                 # Idempotent offline sync engine & conflict detection
│   ├── charts.js               # Donut, monthly bar, agent comparison & funnel SVG charts
│   ├── ui.js                   # Toasts, modals, drawers, pagination, submit locks
│   ├── app.js                  # SPA router, nav visibility, SW update prompt
│   └── views/                  # dashboard, leads, meetings, targets, team, admin views
├── supabase/
│   ├── schema.sql              # All 9 tables, constraints, triggers, view & RPCs
│   ├── rls.sql                 # Strict PostgreSQL Row Level Security policies
│   ├── seed.sql                # Dummy reference data + optional demo records
│   └── functions/admin-users/  # Secure server-side user creation & session revocation
├── scripts/                    # Icon generator & static hygiene/syntax checker
├── tests/logic.test.js         # Automated unit tests (Node built-in test runner)
└── docs/
    ├── DEPLOYMENT.md           # Step-by-step Supabase & Vercel setup guide
    └── TEST_REPORT.md          # TC01–TC28 acceptance verification matrix
```

---

## Key Features Implemented

### 1. Security & Access Control
- No public signup; accounts provisioned only by Master Admin / DO via `admin-users` Edge Function.
- Generic invalid login error to prevent account enumeration.
- **Database-enforced Row Level Security** on all 9 tables (`profiles`, `leads`, `lead_stage_history`, `monthly_targets`, `meetings`, `agent_visits`, `products`, `lead_sources`, `lead_stages`).
- Deactivated users are blocked immediately in both `auth.js` and PostgreSQL helper functions (even with an existing unexpired JWT) plus Auth ban via Edge Function.
- Frontend rejects any accidentally pasted `service_role` JWT.
- XSS-safe HTML escaping, double-submission button locks, and CSV formula-injection escaping.

### 2. Roles
- **Master Admin:** Organization-wide visibility, create/manage DOs & agents, reassign agents across DOs, manage products/sources/stages, configure targets, handle meetings, reassign leads.
- **Development Officer (`admin_do`):** Strictly own team data, create/deactivate team agents, set monthly targets, accept/reschedule/decline/complete meetings, reassign leads within own team.
- **Agent:** Strictly own leads, update stage, record visits, schedule follow-ups, request DO/Admin meetings, view personal targets and performance, offline lead capture.

### 3. Lead Management, Stages & Stale Rules
- Default 8 stages (`New`, `Contacted`, `Met`, `Canvassing`, `DO Meeting`, `Proposal Submitted`, `Policy Issued`, `Lost`).
- Full audit trail in `lead_stage_history` for creation, stage changes, and reassignments.
- Duplicate mobile number prevention **per DO team** (`UNIQUE (do_id, mobile)`).
- Automatic **14-day stale lead rule** (Policy Issued & Lost excluded) + overdue follow-up highlighting in IST.
- Master Admin can add, rename, reorder, and deactivate stages; PostgreSQL blocks deleting any stage currently referenced by leads or history.
- Policy Issued leads can never be deleted.

### 4. Meetings & Monthly Targets (`Asia/Kolkata`)
- Joint meeting request workflow with accept, reschedule, decline (reason required), and completion outcome.
- Completed DO meetings automatically count toward monthly agent targets.
- Targets cover **Leads added**, **Meetings held**, **Policies issued**, and **Actual annual premium**, with achievement %, progress bars, remaining amounts, and zero `NaN` values.

### 5. PWA & Offline Synchronization
- Installable Android PWA (`manifest.webmanifest`, 192/512/maskable icons, `standalone` mode).
- Responsive layout down to `360px` screens with dedicated mobile lead cards & bottom navigation bar.
- Offline new lead capture queued in IndexedDB with idempotent `client_uuid` sync.
- Duplicate mobile conflicts are surfaced clearly for agent review.
- Unsynced lead warning before logout; cached customer data cleared on logout; unsynced IndexedDB queue preserved across Service Worker updates.

---

## Local Verification Commands
```bash
npm run icons   # Regenerate PNG icons (assets/icons/)
npm run check   # Syntax-check all JS, scan security rules, verify SQL tables & assets
npm test        # Run automated business-logic test suite (node --test)
```

For full setup & Vercel deployment instructions, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
For the 28-case test verification matrix, see [docs/TEST_REPORT.md](docs/TEST_REPORT.md).
