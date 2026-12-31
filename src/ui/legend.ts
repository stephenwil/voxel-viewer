import { countBySlot, type Grid } from '../core';
import { $ } from '../dom';

/** Filament slots with their colours and voxel counts; the tick boxes filter by colour. */
export function renderLegend(grid: Grid): void {
  const counts = countBySlot(grid);
  $('legend').innerHTML = Object.keys(counts).map(Number).sort((a, b) => a - b).map((slot) => `
    <label class="legend-row">
      <input type="checkbox" data-slot="${slot}" checked aria-label="Show slot ${slot}">
      <span class="swatch" style="background:${grid.colors[slot] || '#888888'}"></span>
      <span class="grow">Slot ${slot}</span>
      <span class="mono">${counts[slot].toLocaleString('en-GB')}</span>
    </label>`).join('');
}
