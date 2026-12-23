// =============================================================================
// LeadTrack Master Admin Settings View
// Manage:
//   - Lead Stages (add, rename, reorder up/down, deactivate, prevent delete in use)
//   - Products catalog (add, edit, activate/deactivate)
//   - Lead Sources (add, edit, activate/deactivate)
// =============================================================================

import {
  deleteLeadStage,
  fetchReferenceData,
  reorderLeadStages,
  saveLeadSource,
  saveLeadStage,
  saveProduct
} from '../api.js';
import { escapeHtml, slugify } from '../utils.js';
import {
  confirmDialog,
  openModal,
  renderEmptyState,
  renderErrorState,
  renderLoadingState,
  showToast,
  withSubmitLock
} from '../ui.js';

export async function renderAdminView(ctx) {
  const { container, profile, state } = ctx;

  if (profile.role !== 'master_admin') {
    container.innerHTML = renderEmptyState({
      title: 'Master Admin Only',
      description: 'Only Master Administrators can configure lead stages, products, and lead sources.'
    });
    return;
  }

  const activeTab = state.adminTab || 'stages';
  container.innerHTML = renderLoadingState('Loading configuration...');

  if (!navigator.onLine) {
    container.innerHTML = renderEmptyState({
      title: 'Settings unavailable offline',
      description: 'Connect to the internet to update stages, products, or lead sources.'
    });
    return;
  }

  let ref;
  try {
    ref = await fetchReferenceData({ forceRefresh: true });
  } catch (err) {
    container.innerHTML = renderErrorState(err?.message || 'Could not load settings.', 'adm-retry');
    container.querySelector('#adm-retry')?.addEventListener('click', () => renderAdminView(ctx));
    return;
  }

  const { stages, products, sources } = ref;

  const renderStagesTab = () => `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Lead Pipeline Stages (${stages.length})</h3>
          <p class="card-subtitle">Add, rename, reorder, or deactivate stages. Deletion is blocked by PostgreSQL if any lead or history references a stage.</p>
        </div>
        <button type="button" id="adm-add-stage" class="btn btn-primary btn-sm">+ Add Stage</button>
      </div>
      <div class="card-body stack-sm">
        ${stages.map((s, idx) => `
          <div class="stage-row">
            <div class="row" style="min-width:180px;">
              <span class="stage-swatch" style="background:${escapeHtml(s.color)};"></span>
              <div>
                <strong>${escapeHtml(s.name)}</strong>
                <div class="muted" style="font-size:0.75rem;">
                  Order #${idx + 1} · <span class="mono">${escapeHtml(s.slug)}</span>
                  ${s.is_won ? ' · Won/Issued' : s.is_lost ? ' · Lost' : ''}
                  ${!s.is_active ? ' · <span class="text-danger">Inactive</span>' : ''}
                </div>
              </div>
            </div>
            <div class="row-wrap" style="gap:6px;">
              <button type="button" class="btn btn-outline btn-sm" data-stage-move="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} title="Move up">↑</button>
              <button type="button" class="btn btn-outline btn-sm" data-stage-move="${idx}" data-dir="1" ${idx === stages.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
              <button type="button" class="btn btn-outline btn-sm" data-stage-edit="${escapeHtml(s.id)}">Rename</button>
              <button type="button" class="btn ${s.is_active ? 'btn-secondary' : 'btn-primary'} btn-sm" data-stage-toggle="${escapeHtml(s.id)}">${s.is_active ? 'Deactivate' : 'Activate'}</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-stage-delete="${escapeHtml(s.id)}" data-stage-name="${escapeHtml(s.name)}">Delete</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  const renderProductsTab = () => `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Products Catalog (${products.length})</h3>
          <p class="card-subtitle">Manage dummy policy product options shown in lead forms and filters.</p>
        </div>
        <button type="button" id="adm-add-product" class="btn btn-primary btn-sm">+ Add Product</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Name</th><th>Category</th><th>Code</th><th>Status</th><th class="text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${products.map((p) => `
              <tr>
                <td><strong>${escapeHtml(p.name)}</strong><div class="table-sub">${escapeHtml(p.description || '')}</div></td>
                <td>${escapeHtml(p.category)}</td>
                <td class="mono">${escapeHtml(p.code || '—')}</td>
                <td><span class="badge ${p.is_active ? 'badge-success' : 'badge-muted'}">${p.is_active ? 'Active' : 'Inactive'}</span></td>
                <td class="text-right">
                  <button type="button" class="btn btn-outline btn-sm" data-product-edit="${escapeHtml(p.id)}">Edit</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-product-toggle="${escapeHtml(p.id)}">${p.is_active ? 'Deactivate' : 'Activate'}</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const renderSourcesTab = () => `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Lead Sources (${sources.length})</h3>
          <p class="card-subtitle">Track where customer inquiries originate across teams.</p>
        </div>
        <button type="button" id="adm-add-source" class="btn btn-primary btn-sm">+ Add Source</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Name</th><th>Description</th><th>Status</th><th class="text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${sources.map((src) => `
              <tr>
                <td><strong>${escapeHtml(src.name)}</strong></td>
                <td class="muted">${escapeHtml(src.description || '—')}</td>
                <td><span class="badge ${src.is_active ? 'badge-success' : 'badge-muted'}">${src.is_active ? 'Active' : 'Inactive'}</span></td>
                <td class="text-right">
                  <button type="button" class="btn btn-outline btn-sm" data-source-edit="${escapeHtml(src.id)}">Edit</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-source-toggle="${escapeHtml(src.id)}">${src.is_active ? 'Deactivate' : 'Activate'}</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.innerHTML = `
    <div class="stack-md">
      <div>
        <h2 style="font-size:1.15rem;font-weight:800;">System Settings</h2>
        <p class="muted" style="font-size:0.82rem;">Master Admin configuration for stages, products, and lead sources.</p>
      </div>

      <div class="tabs">
        <button type="button" class="tab-btn ${activeTab === 'stages' ? 'active' : ''}" data-adm-tab="stages">Lead Stages</button>
        <button type="button" class="tab-btn ${activeTab === 'products' ? 'active' : ''}" data-adm-tab="products">Products</button>
        <button type="button" class="tab-btn ${activeTab === 'sources' ? 'active' : ''}" data-adm-tab="sources">Lead Sources</button>
      </div>

      ${activeTab === 'stages' ? renderStagesTab() : activeTab === 'products' ? renderProductsTab() : renderSourcesTab()}
    </div>
  `;

  const reload = () => renderAdminView(ctx);

  container.querySelectorAll('[data-adm-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.adminTab = btn.dataset.admTab;
      reload();
    });
  });

  // ---- Stages Handlers ----
  const openStageModal = (stage = null) => {
    const m = openModal({
      title: stage ? `Edit Stage — ${stage.name}` : 'Add New Lead Stage',
      size: 'sm',
      bodyHtml: `
        <div class="stack-md">
          <div class="form-group">
            <label for="st-name" class="form-label">Stage Name <span class="req">*</span></label>
            <input id="st-name" class="input" value="${escapeHtml(stage?.name || '')}" placeholder="e.g. Medical Pending" required />
          </div>
          <div class="form-group">
            <label for="st-color" class="form-label">Badge Color</label>
            <input id="st-color" type="color" class="input" value="${escapeHtml(stage?.color || '#145C45')}" style="height:40px;padding:4px;" />
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
        <button type="button" id="st-save" class="btn btn-primary btn-sm">${stage ? 'Save Changes' : 'Create Stage'}</button>
      `
    });
    m.element.querySelector('#st-save').addEventListener('click', () => {
      const btn = m.element.querySelector('#st-save');
      withSubmitLock(btn, 'Saving...', async () => {
        const name = m.element.querySelector('#st-name').value.trim();
        const color = m.element.querySelector('#st-color').value || '#145C45';
        if (name.length < 2) return showToast('Stage name must be at least 2 characters.', 'warning');
        try {
          await saveLeadStage({
            name,
            color,
            slug: stage ? stage.slug : slugify(name),
            sort_order: stage ? stage.sort_order : (stages.length + 1) * 10,
            is_active: stage ? stage.is_active : true
          }, stage?.id || null);
          showToast(stage ? 'Stage renamed.' : 'New stage added.', 'success');
          m.close();
          reload();
        } catch (err) {
          showToast(err?.message || 'Failed to save stage.', 'error');
        }
      });
    });
  };

  container.querySelector('#adm-add-stage')?.addEventListener('click', () => openStageModal());
  container.querySelectorAll('[data-stage-edit]').forEach((btn) => {
    btn.addEventListener('click', () => openStageModal(stages.find((s) => s.id === btn.dataset.stageEdit)));
  });

  container.querySelectorAll('[data-stage-move]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.stageMove);
      const dir = Number(btn.dataset.dir);
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= stages.length) return;
      const reordered = [...stages];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(nextIdx, 0, moved);
      try {
        await reorderLeadStages(reordered.map((s) => s.id));
        showToast('Stage order updated.', 'success');
        reload();
      } catch (err) {
        showToast(err?.message || 'Failed to reorder stages.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-stage-toggle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stage = stages.find((s) => s.id === btn.dataset.stageToggle);
      if (!stage) return;
      try {
        await saveLeadStage({ ...stage, is_active: !stage.is_active }, stage.id);
        showToast(`Stage "${stage.name}" ${stage.is_active ? 'deactivated' : 'activated'}.`, 'success');
        reload();
      } catch (err) {
        showToast(err?.message || 'Failed to update stage.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-stage-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.stageName;
      const ok = await confirmDialog({
        title: `Delete Stage "${name}"`,
        message: 'Deletion is allowed only if zero leads and zero history records reference this stage. Otherwise deactivate it instead.',
        confirmLabel: 'Try Delete',
        danger: true
      });
      if (!ok) return;
      try {
        await deleteLeadStage(btn.dataset.stageDelete);
        showToast(`Stage "${name}" deleted.`, 'success');
        reload();
      } catch (err) {
        showToast(err?.message || 'Cannot delete stage currently in use.', 'error', 'Deletion Blocked', 6000);
      }
    });
  });

  // ---- Products Handlers ----
  const openProductModal = (prod = null) => {
    const m = openModal({
      title: prod ? `Edit Product — ${prod.name}` : 'Add Product',
      size: 'sm',
      bodyHtml: `
        <div class="stack-md">
          <div class="form-group">
            <label for="pr-name" class="form-label">Product Name <span class="req">*</span></label>
            <input id="pr-name" class="input" value="${escapeHtml(prod?.name || '')}" required />
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="pr-cat" class="form-label">Category</label>
              <select id="pr-cat" class="select">
                ${['Endowment', 'Term', 'Whole Life', 'Money Back', 'Pension', 'Child', 'ULIP', 'Health'].map((c) => `<option value="${c}" ${c === prod?.category ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label for="pr-code" class="form-label">Code</label>
              <input id="pr-code" class="input mono" value="${escapeHtml(prod?.code || '')}" />
            </div>
          </div>
          <div class="form-group">
            <label for="pr-desc" class="form-label">Description</label>
            <textarea id="pr-desc" class="textarea">${escapeHtml(prod?.description || '')}</textarea>
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
        <button type="button" id="pr-save" class="btn btn-primary btn-sm">Save Product</button>
      `
    });
    m.element.querySelector('#pr-save').addEventListener('click', () => {
      const btn = m.element.querySelector('#pr-save');
      withSubmitLock(btn, 'Saving...', async () => {
        const name = m.element.querySelector('#pr-name').value.trim();
        if (name.length < 2) return showToast('Product name is required.', 'warning');
        try {
          await saveProduct({
            name,
            category: m.element.querySelector('#pr-cat').value,
            code: m.element.querySelector('#pr-code').value.trim(),
            description: m.element.querySelector('#pr-desc').value.trim(),
            is_active: prod ? prod.is_active : true
          }, prod?.id || null);
          showToast('Product saved.', 'success');
          m.close();
          reload();
        } catch (err) {
          showToast(err?.message || 'Failed to save product.', 'error');
        }
      });
    });
  };

  container.querySelector('#adm-add-product')?.addEventListener('click', () => openProductModal());
  container.querySelectorAll('[data-product-edit]').forEach((b) => {
    b.addEventListener('click', () => openProductModal(products.find((p) => p.id === b.dataset.productEdit)));
  });
  container.querySelectorAll('[data-product-toggle]').forEach((b) => {
    b.addEventListener('click', async () => {
      const prod = products.find((p) => p.id === b.dataset.productToggle);
      if (!prod) return;
      await saveProduct({ ...prod, is_active: !prod.is_active }, prod.id);
      showToast(`Product ${prod.is_active ? 'deactivated' : 'activated'}.`, 'success');
      reload();
    });
  });

  // ---- Sources Handlers ----
  const openSourceModal = (src = null) => {
    const m = openModal({
      title: src ? `Edit Source — ${src.name}` : 'Add Lead Source',
      size: 'sm',
      bodyHtml: `
        <div class="stack-md">
          <div class="form-group">
            <label for="sc-name" class="form-label">Source Name <span class="req">*</span></label>
            <input id="sc-name" class="input" value="${escapeHtml(src?.name || '')}" required />
          </div>
          <div class="form-group">
            <label for="sc-desc" class="form-label">Description</label>
            <textarea id="sc-desc" class="textarea">${escapeHtml(src?.description || '')}</textarea>
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" data-modal-close>Cancel</button>
        <button type="button" id="sc-save" class="btn btn-primary btn-sm">Save Source</button>
      `
    });
    m.element.querySelector('#sc-save').addEventListener('click', () => {
      const btn = m.element.querySelector('#sc-save');
      withSubmitLock(btn, 'Saving...', async () => {
        const name = m.element.querySelector('#sc-name').value.trim();
        if (name.length < 2) return showToast('Source name is required.', 'warning');
        try {
          await saveLeadSource({
            name,
            description: m.element.querySelector('#sc-desc').value.trim(),
            is_active: src ? src.is_active : true
          }, src?.id || null);
          showToast('Lead source saved.', 'success');
          m.close();
          reload();
        } catch (err) {
          showToast(err?.message || 'Failed to save lead source.', 'error');
        }
      });
    });
  };

  container.querySelector('#adm-add-source')?.addEventListener('click', () => openSourceModal());
  container.querySelectorAll('[data-source-edit]').forEach((b) => {
    b.addEventListener('click', () => openSourceModal(sources.find((s) => s.id === b.dataset.sourceEdit)));
  });
  container.querySelectorAll('[data-source-toggle]').forEach((b) => {
    b.addEventListener('click', async () => {
      const src = sources.find((s) => s.id === b.dataset.sourceToggle);
      if (!src) return;
      await saveLeadSource({ ...src, is_active: !src.is_active }, src.id);
      showToast(`Source ${src.is_active ? 'deactivated' : 'activated'}.`, 'success');
      reload();
    });
  });
}
