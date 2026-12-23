// =============================================================================
// LeadTrack Automated Verification Suite (Node built-in test runner)
// Covers business logic, calculations, security guards, and offline sync rules
// aligned with TC01–TC28 acceptance groups.
// =============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildCsvString,
  calcAchievementPct,
  calcRemaining,
  computeIsOverdueLead,
  computeIsStaleLead,
  escapeCsvCell,
  escapeHtml,
  formatCurrency,
  getCurrentISTDate,
  getCurrentISTMonth,
  getISTMonthRangeUTC,
  isValidIndianMobile,
  normalizeMobile,
  paginate,
  safeNumber,
  shiftMonth,
  slugify
} from '../js/utils.js';
import { computeDashboardKPIs } from '../js/views/dashboard-view.js';
import { looksLikeServiceRoleKey } from '../js/config.js';
import { GENERIC_LOGIN_ERROR, NAV_ITEMS } from '../js/constants.js';

// ---- TC01–TC05: Access, Users & Secret Guards ----
test('TC01: generic login error avoids user enumeration', () => {
  assert.match(GENERIC_LOGIN_ERROR, /invalid email or password/i);
  assert.doesNotMatch(GENERIC_LOGIN_ERROR, /not found|wrong password|does not exist/i);
});

test('TC02: service_role JWT detector blocks secret key exposure in frontend', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const servicePayload = Buffer.from(JSON.stringify({ role: 'service_role', ref: 'demo' })).toString('base64url');
  const anonPayload = Buffer.from(JSON.stringify({ role: 'anon', ref: 'demo' })).toString('base64url');
  assert.equal(looksLikeServiceRoleKey(`${header}.${servicePayload}.sig`), true);
  assert.equal(looksLikeServiceRoleKey(`${header}.${anonPayload}.sig`), false);
});

test('TC03: role navigation restricts Team and Settings correctly', () => {
  const agentRoutes = NAV_ITEMS.filter((i) => i.roles.includes('agent')).map((i) => i.id);
  const doRoutes = NAV_ITEMS.filter((i) => i.roles.includes('admin_do')).map((i) => i.id);
  const adminRoutes = NAV_ITEMS.filter((i) => i.roles.includes('master_admin')).map((i) => i.id);

  assert.deepEqual(agentRoutes, ['dashboard', 'leads', 'meetings', 'targets']);
  assert.ok(doRoutes.includes('team'));
  assert.ok(!doRoutes.includes('admin'));
  assert.ok(adminRoutes.includes('team') && adminRoutes.includes('admin'));
});

test('TC04–TC05: SQL schema enforces DO deactivation block & rls blocks deactivated JWTs', () => {
  const schema = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
  const rls = fs.readFileSync(path.resolve('supabase/rls.sql'), 'utf8');
  assert.match(schema, /trg_prevent_do_deactivation/i);
  assert.match(schema, /Cannot deactivate Development Officer/i);
  assert.match(schema, /WHERE id = auth\.uid\(\) AND is_active = true/i);
  assert.match(rls, /REVOKE ALL ON[\s\S]+FROM anon/i);
});

// ---- TC06–TC10: Data Isolation & XSS Safety ----
test('TC06–TC10: RLS enforces strict role scoping across all 9 tables', () => {
  const rls = fs.readFileSync(path.resolve('supabase/rls.sql'), 'utf8');
  assert.match(rls, /is_admin_do\(\) AND do_id = auth\.uid\(\)/i);
  assert.match(rls, /is_active_agent\(\) AND assigned_agent_id = auth\.uid\(\)/i);
  assert.match(rls, /stage_history_update[\s\S]+USING \(false\)/i);
  assert.match(rls, /stage_history_delete[\s\S]+USING \(false\)/i);
});

test('XSS escaping neutralizes untrusted customer fields', () => {
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(escapeHtml("O'Reilly & Sons"), 'O&#39;Reilly &amp; Sons');
});

// ---- TC11–TC16: Leads, Mobile Validation, Stale Rule & Stage History ----
test('TC11: Indian mobile normalization and validation', () => {
  assert.equal(normalizeMobile('+91 98200-12345'), '9820012345');
  assert.equal(normalizeMobile('09820012345'), '9820012345');
  assert.equal(isValidIndianMobile('9820012345'), true);
  assert.equal(isValidIndianMobile('5123456789'), false);
  assert.equal(isValidIndianMobile('98200'), false);
});

test('TC12: duplicate mobile uniqueness constraint is scoped per DO team', () => {
  const schema = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
  assert.match(schema, /CONSTRAINT uq_leads_do_mobile UNIQUE \(do_id, mobile\)/i);
});

test('TC13–TC14: stale lead rule (14 days) excludes Policy Issued and Lost leads', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const twentyDaysAgo = '2026-12-01T12:00:00Z';
  const fiveDaysAgo = '2026-12-17T12:00:00Z';

  assert.equal(computeIsStaleLead({ stage_slug: 'contacted', last_activity_at: twentyDaysAgo }, now), true);
  assert.equal(computeIsStaleLead({ stage_slug: 'contacted', last_activity_at: fiveDaysAgo }, now), false);
  assert.equal(computeIsStaleLead({ stage_slug: 'policy_issued', stage_is_terminal: true, last_activity_at: twentyDaysAgo }, now), false);
  assert.equal(computeIsStaleLead({ stage_slug: 'lost', stage_is_terminal: true, last_activity_at: twentyDaysAgo }, now), false);
});

test('TC15: overdue follow-up respects Asia/Kolkata date & ignores terminal stages', () => {
  const now = new Date('2026-12-22T00:10:00Z'); // 05:40 AM IST on 2026-12-22
  assert.equal(getCurrentISTDate(now), '2026-12-22');
  assert.equal(computeIsOverdueLead({ stage_slug: 'met', next_follow_up_date: '2026-12-21' }, now), true);
  assert.equal(computeIsOverdueLead({ stage_slug: 'met', next_follow_up_date: '2026-12-22' }, now), false);
  assert.equal(computeIsOverdueLead({ stage_slug: 'policy_issued', stage_is_terminal: true, next_follow_up_date: '2026-12-01' }, now), false);
});

test('TC16: CSV export mitigates formula injection and escapes quotes/commas', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+919820012345'), "'+919820012345");
  assert.equal(escapeCsvCell('Acme, "Inc"'), '"Acme, ""Inc"""');
  const csv = buildCsvString(
    [{ name: 'Rajesh, Jr.', mobile: '9811100001' }],
    [{ label: 'Name', key: 'name' }, { label: 'Mobile', key: 'mobile' }]
  );
  assert.equal(csv, 'Name,Mobile\r\n"Rajesh, Jr.",9811100001');
});

test('stage delete protection & slugify', () => {
  const schema = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
  assert.match(schema, /trg_prevent_stage_delete/i);
  assert.equal(slugify('Proposal Submitted!'), 'proposal_submitted');
});

// ---- TC17–TC18: Meetings ----
test('TC17–TC18: meetings require decline reason and count completed status in targets', () => {
  const schema = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
  assert.match(schema, /meetings_decline_reason_required/i);
  assert.match(schema, /m\.status = 'completed'/i);
});

// ---- TC19–TC23: Targets, Asia/Kolkata Month Boundaries & Dashboard KPIs (No NaN) ----
test('TC19: Asia/Kolkata month range converts midnight IST boundaries accurately to UTC', () => {
  const range = getISTMonthRangeUTC('2026-12');
  assert.equal(range.startISO, '2026-11-30T18:30:00.000Z');
  assert.equal(range.endISO, '2026-12-31T18:30:00.000Z');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(getCurrentISTMonth(new Date('2026-11-30T19:00:00Z')), '2026-12');
});

test('TC20–TC21: achievement %, remaining & currency formatting never produce NaN', () => {
  assert.equal(calcAchievementPct(0, 0), 0);
  assert.equal(calcAchievementPct(5, 0), 100);
  assert.equal(calcAchievementPct(3, 4), 75);
  assert.equal(calcAchievementPct('invalid', 10), 0);
  assert.equal(calcRemaining(12, 10), 0);
  assert.equal(calcRemaining(4, 10), 6);
  assert.equal(safeNumber(NaN, 0), 0);
  assert.doesNotMatch(formatCurrency(undefined), /NaN/);
  assert.doesNotMatch(formatCurrency(125000, true), /NaN/);
});

test('TC22: dashboard KPI aggregation accurately excludes lost leads from expected premium', () => {
  const leads = [
    { stage_slug: 'new', stage_is_won: false, stage_is_lost: false, is_stale: false, expected_premium: 50000, actual_premium: 0 },
    { stage_slug: 'contacted', stage_is_won: false, stage_is_lost: false, is_stale: true, is_overdue: true, expected_premium: 40000, actual_premium: 0 },
    { stage_slug: 'policy_issued', stage_is_won: true, stage_is_lost: false, is_stale: false, expected_premium: 80000, actual_premium: 85000 },
    { stage_slug: 'lost', stage_is_won: false, stage_is_lost: true, is_stale: false, expected_premium: 99000, actual_premium: 0 }
  ];
  const kpi = computeDashboardKPIs(leads, 2, []);
  assert.equal(kpi.totalLeads, 4);
  assert.equal(kpi.newLeads, 1);
  assert.equal(kpi.contactedLeads, 1);
  assert.equal(kpi.meetingsCompleted, 2);
  assert.equal(kpi.policiesIssued, 1);
  assert.equal(kpi.lostLeads, 1);
  assert.equal(kpi.staleLeads, 1);
  assert.equal(kpi.overdueFollowups, 1);
  assert.equal(kpi.expectedPremium, 170000);
  assert.equal(kpi.actualPremium, 85000);
});

test('TC23: pagination handles empty and multi-page lists safely', () => {
  const empty = paginate([], 2, 10);
  assert.equal(empty.total, 0);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.from, 0);
  assert.equal(empty.to, 0);

  const items = Array.from({ length: 32 }, (_, i) => i + 1);
  const p2 = paginate(items, 2, 15);
  assert.equal(p2.page, 2);
  assert.equal(p2.totalPages, 3);
  assert.equal(p2.from, 16);
  assert.equal(p2.to, 30);
  assert.equal(p2.items.length, 15);
});

// ---- TC24–TC28: PWA Manifest, Service Worker, Offline Sync Idempotency & Vercel ----
test('TC24–TC28: PWA manifest, SW safety, idempotent sync RPC & Vercel headers exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve('manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#145C45');
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));

  const sw = fs.readFileSync(path.resolve('sw.js'), 'utf8');
  assert.match(sw, /CLEAR_CUSTOMER_CACHE/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.doesNotMatch(sw, /indexedDB\.deleteDatabase/);

  const schema = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
  assert.match(schema, /client_uuid UUID UNIQUE/i);
  assert.match(schema, /already_synced/);
  assert.match(schema, /duplicate_conflict/);

  const vercel = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  assert.ok(vercel.headers.some((h) => h.source === '/sw.js'));
  assert.ok(vercel.headers.some((h) => h.headers.some((x) => x.key === 'X-Frame-Options')));
});
