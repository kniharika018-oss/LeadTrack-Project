// =============================================================================
// LeadTrack Pure SVG / HTML Chart Renderers (Zero external chart library bloat!)
// Crisp HiDPI rendering, responsive scaling, empty states, NaN-safe math.
// Charts:
//   1. Lead stage distribution (Donut + legend)
//   2. Monthly policy performance (Grouped vertical bar chart)
//   3. Agent performance comparison (Horizontal bar chart)
//   4. Conversion funnel (Staged funnel bars)
// =============================================================================

import { escapeHtml, formatCurrency, formatMonthLabel, safeNumber } from './utils.js';

function chartEmpty(msg = 'No data available yet.') {
  return `<div class="muted text-center" style="padding:36px 12px;font-size:0.86rem;">${escapeHtml(msg)}</div>`;
}

/**
 * 1. Donut chart for Lead Stage Distribution
 */
export function renderDonutChart(container, items) {
  const valid = (items || []).filter((i) => safeNumber(i.count, 0) > 0);
  const total = valid.reduce((sum, i) => sum + safeNumber(i.count, 0), 0);

  if (total === 0) {
    container.innerHTML = chartEmpty('Add leads to see stage distribution.');
    return;
  }

  const size = 188;
  const cx = size / 2;
  const cy = size / 2;
  const r = 68;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const slices = valid.map((item) => {
    const count = safeNumber(item.count, 0);
    const frac = count / total;
    const dash = Math.max(0, frac * circ);
    const strokeDasharray = `${dash.toFixed(2)} ${(circ - dash).toFixed(2)}`;
    const slice = `
      <circle
        cx="${cx}" cy="${cy}" r="${r}"
        fill="none"
        stroke="${escapeHtml(item.color || '#145C45')}"
        stroke-width="26"
        stroke-dasharray="${strokeDasharray}"
        stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})"
        style="cursor:pointer;"
        data-stage-click="${escapeHtml(item.stage_id || '')}"
      >
        <title>${escapeHtml(item.name)}: ${count} (${Math.round(frac * 100)}%)</title>
      </circle>
    `;
    offset += dash;
    return slice;
  }).join('');

  const legend = valid.map((item) => {
    const count = safeNumber(item.count, 0);
    const pct = Math.round((count / total) * 100);
    return `
      <button type="button" class="legend-item" data-stage-click="${escapeHtml(item.stage_id || '')}" style="background:none;border:none;padding:2px 4px;cursor:pointer;">
        <span class="legend-swatch" style="background:${escapeHtml(item.color || '#145C45')};"></span>
        <span>${escapeHtml(item.name)} (<strong>${count}</strong> · ${pct}%)</span>
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;align-items:center;">
      <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Lead stage distribution donut chart">
        ${slices}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="24" font-weight="800" fill="#16241E">${total}</text>
        <text x="${cx}" y="${cy + 16}" text-anchor="middle" font-size="11" font-weight="600" fill="#6C7F76">Total Leads</text>
      </svg>
      <div class="chart-legend" style="justify-content:center;">${legend}</div>
    </div>
  `;
}

/**
 * 2. Monthly Policy Performance (Policies count & Actual Premium bars)
 */
export function renderMonthlyBarChart(container, series) {
  const rows = Array.isArray(series) ? series : [];
  const hasAny = rows.some((r) => safeNumber(r.policies, 0) > 0 || safeNumber(r.premium, 0) > 0);
  if (!hasAny) {
    container.innerHTML = chartEmpty('No policies issued in the last 6 months.');
    return;
  }

  const maxPremium = Math.max(1, ...rows.map((r) => safeNumber(r.premium, 0)));
  const maxPolicies = Math.max(1, ...rows.map((r) => safeNumber(r.policies, 0)));

  const width = 460;
  const height = 210;
  const padLeft = 18;
  const padRight = 18;
  const padTop = 26;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / Math.max(1, rows.length);

  const gridLines = [0, 0.5, 1].map((t) => {
    const y = padTop + plotH * (1 - t);
    return `<line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="#E5ECE8" stroke-width="1"/>`;
  }).join('');

  const bars = rows.map((row, idx) => {
    const xCenter = padLeft + idx * slotW + slotW / 2;
    const barW = Math.min(20, slotW * 0.28);
    const prem = safeNumber(row.premium, 0);
    const pol = safeNumber(row.policies, 0);
    const premH = Math.max(prem > 0 ? 4 : 0, (prem / maxPremium) * plotH);
    const polH = Math.max(pol > 0 ? 4 : 0, (pol / maxPolicies) * plotH);
    const lbl = formatMonthLabel(row.month).split(' ')[0];

    return `
      <g>
        <rect x="${xCenter - barW - 2}" y="${padTop + plotH - premH}" width="${barW}" height="${premH}" rx="4" fill="#145C45">
          <title>${escapeHtml(formatMonthLabel(row.month))} Premium: ${escapeHtml(formatCurrency(prem))}</title>
        </rect>
        <rect x="${xCenter + 2}" y="${padTop + plotH - polH}" width="${barW}" height="${polH}" rx="4" fill="#5FA88E">
          <title>${escapeHtml(formatMonthLabel(row.month))} Policies: ${pol}</title>
        </rect>
        ${pol > 0 ? `<text x="${xCenter + 2 + barW / 2}" y="${padTop + plotH - polH - 5}" text-anchor="middle" font-size="10" font-weight="700" fill="#145C45">${pol}</text>` : ''}
        <text x="${xCenter}" y="${height - 14}" text-anchor="middle" font-size="11" font-weight="600" fill="#485B52">${escapeHtml(lbl)}</text>
      </g>
    `;
  }).join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Monthly policy performance bar chart">
      ${gridLines}
      ${bars}
    </svg>
    <div class="chart-legend" style="justify-content:center;">
      <span class="legend-item"><span class="legend-swatch" style="background:#145C45;"></span>Actual Premium (peak ${escapeHtml(formatCurrency(maxPremium, true))})</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#5FA88E;"></span>Policies Issued (count)</span>
    </div>
  `;
}

/**
 * 3. Agent Performance Comparison (horizontal bars)
 */
export function renderAgentComparisonChart(container, rows) {
  const sorted = [...(rows || [])]
    .sort((a, b) => safeNumber(b.premium, 0) - safeNumber(a.premium, 0) || safeNumber(b.leads, 0) - safeNumber(a.leads, 0))
    .slice(0, 8);

  if (sorted.length === 0) {
    container.innerHTML = chartEmpty('No agent performance data yet.');
    return;
  }

  const maxPrem = Math.max(1, ...sorted.map((r) => safeNumber(r.premium, 0)));
  const maxLeads = Math.max(1, ...sorted.map((r) => safeNumber(r.leads, 0)));
  const usePremium = sorted.some((r) => safeNumber(r.premium, 0) > 0);

  container.innerHTML = `
    <div class="funnel-list">
      ${sorted.map((r) => {
        const val = usePremium ? safeNumber(r.premium, 0) : safeNumber(r.leads, 0);
        const pct = Math.min(100, (val / (usePremium ? maxPrem : maxLeads)) * 100);
        const rightLabel = usePremium
          ? formatCurrency(val, true)
          : `${val} lead${val === 1 ? '' : 's'}`;
        return `
          <div class="funnel-row" style="grid-template-columns:130px minmax(0,1fr) 82px;">
            <span class="truncate" title="${escapeHtml(r.name)}" style="font-weight:600;">${escapeHtml(r.name)}</span>
            <div class="funnel-track">
              <div class="funnel-fill" style="width:${pct.toFixed(1)}%;background:#145C45;"></div>
            </div>
            <span class="funnel-count" style="font-size:0.78rem;">${escapeHtml(rightLabel)}</span>
          </div>
        `;
      }).join('')}
    </div>
    <div class="form-hint" style="margin-top:10px;">
      Ranked by ${usePremium ? 'actual issued annual premium' : 'total leads'} (showing up to top 8).
    </div>
  `;
}

/**
 * 4. Conversion Funnel (ordered active pipeline stages)
 */
export function renderFunnelChart(container, funnelSteps) {
  const steps = Array.isArray(funnelSteps) ? funnelSteps : [];
  const total = Math.max(0, ...steps.map((s) => safeNumber(s.count, 0)));

  if (steps.length === 0 || total === 0) {
    container.innerHTML = chartEmpty('No pipeline leads to plot conversion funnel.');
    return;
  }

  container.innerHTML = `
    <div class="funnel-list">
      ${steps.map((step) => {
        const count = safeNumber(step.count, 0);
        const pct = total > 0 ? (count / total) * 100 : 0;
        return `
          <div class="funnel-row">
            <span class="truncate" style="font-weight:600;" title="${escapeHtml(step.name)}">${escapeHtml(step.name)}</span>
            <div class="funnel-track">
              <div class="funnel-fill" style="width:${Math.max(count > 0 ? 4 : 0, pct).toFixed(1)}%;background:${escapeHtml(step.color || '#145C45')};"></div>
            </div>
            <span class="funnel-count" style="font-size:0.78rem;">${count} <span class="muted" style="font-weight:500;">(${Math.round(pct)}%)</span></span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}
