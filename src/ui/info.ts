import { countBySlot } from '../core';
import { $, escapeHtml, fmt } from '../dom';
import type { AppState } from '../state';
import { formatDuration } from '../view-state';

/** Status line and the Model info panel. */
export function renderInfo(app: AppState): void {
  const s = app.size!;
  const g = app.grid!;
  const v = g.voxelSize;
  $('model-status').textContent = `${app.name} · ${fmt(s.x, 1)} × ${fmt(s.y, 1)} × ${fmt(s.z, 2)} mm`;
  const total = Object.values(countBySlot(g)).reduce((sum, n) => sum + n, 0);
  const first = g.zBounds[1] - g.zBounds[0];
  const last = g.zBounds[g.layers] - g.zBounds[g.layers - 1];
  const notes: string[] = [];
  if (Math.abs(first - v.layerHeight) > 1e-6) notes.push(`first ${fmt(first)} mm`);
  if (g.layers > 1 && Math.abs(last - v.layerHeight) > 1e-6) notes.push(`last ${fmt(last)} mm`);
  if (app.toolpath) {
    const tp = app.toolpath;
    let printing = 0;
    for (let i = 0; i < tp.count; i++) printing += tp.printing[i];
    const gcodeRows: [string, string][] = [
      ['Model', app.name || ''],
      ['Printer', tp.settings.printerModel || '–'],
      ['Size', `${fmt(s.x, 1)} × ${fmt(s.y, 1)} × ${fmt(s.z, 2)} mm`],
      ['Layers', `${g.layers}${notes.length ? ` (${notes.join(', ')})` : ''}`],
      ['Moves', `${printing.toLocaleString('en-GB')} printing, ${(tp.count - printing).toLocaleString('en-GB')} travel`],
      ['Estimated time', tp.settings.estimatedSeconds ? formatDuration(tp.settings.estimatedSeconds) : formatDuration(tp.tEnd[tp.count - 1]) + ' (approx.)'],
      ['Voxel', `${fmt(v.width)} × ${fmt(v.width)} mm, layers as sliced`],
      ['Grid', `${g.nx} × ${g.ny}`],
      ['Voxels', total.toLocaleString('en-GB')],
      ['Voxel size', app.sizeSource],
    ];
    $('info').innerHTML = gcodeRows.map(([k, val]) => `<dt>${k}</dt><dd class="mono">${escapeHtml(String(val))}</dd>`).join('');
    return;
  }
  const rows: [string, string][] = [
    ['Model', app.name || ''],
    ['Size', `${fmt(s.x, 1)} × ${fmt(s.y, 1)} × ${fmt(s.z, 2)} mm`],
    ['Voxel', `${fmt(v.width)} × ${fmt(v.width)} × ${fmt(v.layerHeight)} mm`],
    ['Layers', `${g.layers}${notes.length ? ` (${notes.join(', ')})` : ''}`],
    ['Grid', `${g.nx} × ${g.ny}`],
    ['Voxels', total.toLocaleString('en-GB')],
    ['Voxel size', app.sizeSource],
  ];
  if (app.settings && app.settings.printerModel) rows.push(['Printer', app.settings.printerModel]);
  $('info').innerHTML = rows.map(([k, val]) => `<dt>${k}</dt><dd class="mono">${escapeHtml(String(val))}</dd>`).join('');
}
