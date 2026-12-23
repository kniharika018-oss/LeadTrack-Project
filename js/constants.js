// =============================================================================
// LeadTrack Shared Constants & Role Metadata
// =============================================================================

export const ROLES = Object.freeze({
  MASTER_ADMIN: 'master_admin',
  ADMIN_DO: 'admin_do',
  AGENT: 'agent'
});

export const ROLE_LABELS = Object.freeze({
  master_admin: 'Master Admin',
  admin_do: 'Development Officer',
  agent: 'Agent'
});

export const TIMEZONE = 'Asia/Kolkata';
export const STALE_THRESHOLD_DAYS = 14;
export const DEFAULT_PAGE_SIZE = 15;

export const DEFAULT_STAGE_SLUGS = Object.freeze([
  'new',
  'contacted',
  'met',
  'canvassing',
  'do_meeting',
  'proposal_submitted',
  'policy_issued',
  'lost'
]);

export const MEETING_STATUS = Object.freeze({
  pending: { label: 'Pending', badge: 'badge-warning' },
  accepted: { label: 'Accepted', badge: 'badge-info' },
  rescheduled: { label: 'Rescheduled', badge: 'badge-info' },
  declined: { label: 'Declined', badge: 'badge-danger' },
  completed: { label: 'Completed', badge: 'badge-success' },
  cancelled: { label: 'Cancelled', badge: 'badge-muted' }
});

export const VISIT_TYPES = Object.freeze([
  { value: 'in_person', label: 'In-Person Meeting' },
  { value: 'home_visit', label: 'Home Visit' },
  { value: 'office_visit', label: 'Office Visit' },
  { value: 'phone_call', label: 'Phone Call' },
  { value: 'video_call', label: 'Video Call' }
]);

export const CACHE_PREFIX = 'leadtrack-';
export const GENERIC_LOGIN_ERROR = 'Invalid email or password. Please check your credentials and try again.';
export const INACTIVE_ACCOUNT_ERROR = 'Your account has been deactivated. Please contact your administrator.';

export const NAV_ITEMS = Object.freeze([
  { id: 'dashboard', label: 'Dashboard', roles: ['master_admin', 'admin_do', 'agent'], mobile: true },
  { id: 'leads', label: 'Leads', roles: ['master_admin', 'admin_do', 'agent'], mobile: true },
  { id: 'meetings', label: 'Meetings', roles: ['master_admin', 'admin_do', 'agent'], mobile: true },
  { id: 'targets', label: 'Targets', roles: ['master_admin', 'admin_do', 'agent'], mobile: true },
  { id: 'team', label: 'Team', roles: ['master_admin', 'admin_do'], mobile: true },
  { id: 'admin', label: 'Settings', roles: ['master_admin'], mobile: false }
]);
