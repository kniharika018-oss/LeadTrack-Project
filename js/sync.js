// =============================================================================
// LeadTrack Offline Lead Synchronization Engine
// Features:
//   - Saves new leads locally in IndexedDB when offline or network fails
//   - Synchronizes automatically when connectivity returns
//   - Idempotent via client_uuid (prevents duplicate sync!)
//   - Surfaces duplicate mobile conflicts clearly to the agent
// =============================================================================

import {
  enqueueOfflineLead,
  getOfflineLeads,
  updateOfflineLeadStatus,
  removeOfflineLead
} from './db-offline.js';
import { syncOfflineLeadRPC } from './api.js';
import { generateUUID, normalizeMobile, isNetworkError } from './utils.js';

let syncInProgress = false;
const listeners = new Set();

export function onSyncStateChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyListeners(payload) {
  listeners.forEach((fn) => {
    try { fn(payload); } catch { /* ignore */ }
  });
}

export async function queueOfflineLead(leadPayload, profile) {
  const clientUuid = leadPayload.client_uuid || generateUUID();
  const record = {
    client_uuid: clientUuid,
    owner_id: profile.id,
    assigned_agent_id: leadPayload.assigned_agent_id || profile.id,
    do_id: leadPayload.do_id || (profile.role === 'admin_do' ? profile.id : profile.do_id),
    customer_name: String(leadPayload.customer_name || '').trim(),
    mobile: normalizeMobile(leadPayload.mobile),
    area: leadPayload.area?.trim() || '',
    occupation: leadPayload.occupation?.trim() || '',
    source_id: leadPayload.source_id || null,
    product_id: leadPayload.product_id || null,
    stage_id: leadPayload.stage_id || null,
    expected_premium: Number(leadPayload.expected_premium) || 0,
    actual_premium: Number(leadPayload.actual_premium) || 0,
    notes: leadPayload.notes?.trim() || '',
    next_follow_up_date: leadPayload.next_follow_up_date || null,
    created_at: new Date().toISOString(),
    sync_status: 'pending',
    error_message: '',
    conflict_info: null,
    attempts: 0
  };

  // Check duplicate mobile inside local offline queue too
  const existing = await getOfflineLeads(profile.id);
  const dupLocal = existing.find(
    (item) => item.mobile === record.mobile && item.sync_status !== 'synced' && item.client_uuid !== clientUuid
  );
  if (dupLocal) {
    throw new Error(`Mobile ${record.mobile} is already queued offline for "${dupLocal.customer_name}".`);
  }

  await enqueueOfflineLead(record);
  notifyListeners({ type: 'queued', record });
  return record;
}

export async function getSyncSummary(ownerId) {
  const all = await getOfflineLeads(ownerId);
  return {
    total: all.length,
    pending: all.filter((i) => i.sync_status === 'pending').length,
    conflicts: all.filter((i) => i.sync_status === 'duplicate_conflict').length,
    errors: all.filter((i) => i.sync_status === 'error').length,
    items: all
  };
}

export async function discardOfflineLead(clientUuid) {
  await removeOfflineLead(clientUuid);
  notifyListeners({ type: 'removed', clientUuid });
}

export async function retryOfflineLead(clientUuid, ownerId) {
  await updateOfflineLeadStatus(clientUuid, { sync_status: 'pending', error_message: '' });
  return syncPendingLeads(ownerId);
}

/**
 * Syncs all pending offline leads one-by-one using idempotent server RPC.
 */
export async function syncPendingLeads(ownerId) {
  if (syncInProgress) return { skipped: true, synced: 0, conflicts: 0, failed: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { offline: true, synced: 0, conflicts: 0, failed: 0 };
  }

  syncInProgress = true;
  notifyListeners({ type: 'sync_start' });

  let synced = 0;
  let conflicts = 0;
  let failed = 0;

  try {
    const items = await getOfflineLeads(ownerId);
    const pending = items.filter((item) => item.sync_status === 'pending');

    for (const item of pending) {
      try {
        const res = await syncOfflineLeadRPC({
          client_uuid: item.client_uuid,
          customer_name: item.customer_name,
          mobile: item.mobile,
          area: item.area,
          occupation: item.occupation,
          source_id: item.source_id,
          product_id: item.product_id,
          stage_id: item.stage_id,
          expected_premium: item.expected_premium,
          actual_premium: item.actual_premium,
          notes: item.notes,
          next_follow_up_date: item.next_follow_up_date,
          assigned_agent_id: item.assigned_agent_id,
          do_id: item.do_id,
          created_at: item.created_at
        });

        if (res?.status === 'synced' || res?.status === 'already_synced') {
          await removeOfflineLead(item.client_uuid);
          synced++;
        } else if (res?.status === 'duplicate_conflict') {
          await updateOfflineLeadStatus(item.client_uuid, {
            sync_status: 'duplicate_conflict',
            error_message: res.message || 'Duplicate mobile number exists in your DO team.',
            conflict_info: {
              existing_lead_id: res.existing_lead_id || null,
              existing_customer: res.existing_customer || '',
              existing_agent: res.existing_agent || '',
              existing_stage: res.existing_stage || ''
            },
            attempts: (item.attempts || 0) + 1
          });
          conflicts++;
        } else {
          await updateOfflineLeadStatus(item.client_uuid, {
            sync_status: 'error',
            error_message: res?.message || 'Could not sync this lead.',
            attempts: (item.attempts || 0) + 1
          });
          failed++;
        }
      } catch (err) {
        if (isNetworkError(err)) {
          // Stop loop early if connection dropped again
          break;
        }
        await updateOfflineLeadStatus(item.client_uuid, {
          sync_status: 'error',
          error_message: err?.message || 'Unexpected sync error.',
          attempts: (item.attempts || 0) + 1
        });
        failed++;
      }
    }

    const summary = { synced, conflicts, failed, offline: false };
    notifyListeners({ type: 'sync_done', ...summary });
    return summary;
  } finally {
    syncInProgress = false;
  }
}
