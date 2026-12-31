/** Reading sliced G-code (OrcaSlicer first; Bambu and PrusaSlicer comments where they match) into a toolpath. */
import { featureId, PRIME_TOWER } from './features';
import type { GcodeSettings, Toolpath, ToolpathLayer } from './types';

const FILAMENT_AREA = Math.PI * (1.75 / 2) ** 2;
const ARC_PIECE_MM = 0.5;
const ARC_PIECE_RAD = (10 * Math.PI) / 180;

/** Growable struct-of-arrays for the moves. */
class Moves {
  count = 0;
  private cap = 4096;
  x0 = new Float32Array(this.cap); y0 = new Float32Array(this.cap);
  x1 = new Float32Array(this.cap); y1 = new Float32Array(this.cap);
  layer = new Int32Array(this.cap); feature = new Uint8Array(this.cap); tool = new Uint8Array(this.cap);
  printing = new Uint8Array(this.cap); width = new Float32Array(this.cap);
  t = new Float64Array(this.cap);

  push(x0: number, y0: number, x1: number, y1: number, layer: number, feature: number, tool: number, printing: boolean, width: number, t: number): void {
    if (this.count === this.cap) this.grow();
    const i = this.count++;
    this.x0[i] = x0; this.y0[i] = y0; this.x1[i] = x1; this.y1[i] = y1;
    this.layer[i] = layer; this.feature[i] = feature; this.tool[i] = tool;
    this.printing[i] = printing ? 1 : 0; this.width[i] = width; this.t[i] = t;
  }

  private grow(): void {
    this.cap *= 2;
    const keys = ['x0', 'y0', 'x1', 'y1', 'layer', 'feature', 'tool', 'printing', 'width', 't'] as const;
    for (const key of keys) {
      const old = this[key];
      const next = new (old.constructor as { new (n: number): typeof old })(this.cap);
      next.set(old as never);
      (this as Record<string, unknown>)[key] = next;
    }
  }
}

/** "0d 0h 58m 48s" or "58m 48s" to seconds. */
function durationSeconds(text: string): number | undefined {
  const units: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };
  let total = 0;
  let found = false;
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/g)) {
    total += Number(match[1]) * units[match[2]];
    found = true;
  }
  return found ? total : undefined;
}

/**
 * Parses G-code into moves in print order. Moves before the first layer
 * (the start G-code) are dropped. Throws when nothing is printed.
 */
export function parseGcode(text: string, onProgress?: (fraction: number) => void): Toolpath {
  const moves = new Moves();
  const layers: ToolpathLayer[] = [];
  const settings: GcodeSettings = {};
  let colors: string[] = [];
  const marks: { move: number; percent: number }[] = [];
  const hasLayerComments = text.includes(';LAYER_CHANGE');

  let absPos = true;
  let absE = true;
  let x = 0; let y = 0; let z = 0; let e = 0;
  let feed = 1500;
  let tool = 0;
  let feature = featureId('Other');
  let typeFeature = feature;
  let inToolchange = false;
  let widthComment: number | null = null;
  let t = 0;

  const currentLayer = () => layers.length - 1;
  const nozzle = () => settings.nozzle ?? 0.4;
  const layerHeight = () => {
    const layer = layers[layers.length - 1];
    return layer && layer.height > 0 ? layer.height : settings.layerHeight ?? 0.2;
  };

  function startLayer(layerZ: number, height: number): void {
    const last = layers[layers.length - 1];
    if (last) last.endMove = moves.count;
    layers.push({ z: layerZ, height, firstMove: moves.count, endMove: moves.count });
  }

  function beadWidth(de: number, length: number): number {
    if (widthComment !== null) return widthComment;
    const w = (de * FILAMENT_AREA) / (length * layerHeight());
    return Math.min(2 * nozzle(), Math.max(0.5 * nozzle(), w));
  }

  /** Records one straight piece from (x, y) to (nx, ny). */
  function segment(nx: number, ny: number, nz: number, de: number): void {
    const length = Math.hypot(nx - x, ny - y);
    const printing = de > 1e-9 && length > 1e-9;
    if (!hasLayerComments && printing) {
      const last = layers[layers.length - 1];
      if (!last || nz > last.z + 0.01) startLayer(nz, last ? nz - last.z : nz);
    }
    const travel = length > 1e-9 ? length : Math.max(Math.abs(nz - z), Math.abs(de));
    t += travel / (feed / 60);
    if (length > 1e-9 && layers.length) {
      moves.push(x, y, nx, ny, currentLayer(), feature, tool, printing, printing ? beadWidth(de, length) : 0, t);
    }
    x = nx; y = ny; z = nz;
  }

  function move(words: Record<string, number>, arc: 0 | 2 | 3): void {
    if (words.F !== undefined) feed = words.F;
    const nx = words.X === undefined ? x : absPos ? words.X : x + words.X;
    const ny = words.Y === undefined ? y : absPos ? words.Y : y + words.Y;
    const nz = words.Z === undefined ? z : absPos ? words.Z : z + words.Z;
    let de = 0;
    if (words.E !== undefined) {
      de = absE ? words.E - e : words.E;
      e = absE ? words.E : e + words.E;
    }
    if (arc && (words.I !== undefined || words.J !== undefined)) {
      const cx = x + (words.I ?? 0);
      const cy = y + (words.J ?? 0);
      const r = Math.hypot(x - cx, y - cy);
      const a0 = Math.atan2(y - cy, x - cx);
      let delta = Math.atan2(ny - cy, nx - cx) - a0;
      if (arc === 2 && delta >= 0) delta -= 2 * Math.PI;
      if (arc === 3 && delta <= 0) delta += 2 * Math.PI;
      const n = Math.max(1, Math.ceil((Math.abs(delta) * r) / ARC_PIECE_MM), Math.ceil(Math.abs(delta) / ARC_PIECE_RAD));
      const z0 = z;
      for (let k = 1; k <= n; k++) {
        const last = k === n;
        const a = a0 + (delta * k) / n;
        segment(last ? nx : cx + r * Math.cos(a), last ? ny : cy + r * Math.sin(a), z0 + ((nz - z0) * k) / n, de / n);
      }
      return;
    }
    segment(nx, ny, nz, de);
  }

  function comment(c: string): void {
    if (c.startsWith('LAYER_CHANGE')) {
      startLayer(NaN, NaN);
    } else if (c.startsWith('Z:')) {
      const layer = layers[layers.length - 1];
      if (layer && Number.isNaN(layer.z)) layer.z = Number(c.slice(2));
    } else if (c.startsWith('HEIGHT:')) {
      const layer = layers[layers.length - 1];
      if (layer && Number.isNaN(layer.height)) layer.height = Number(c.slice(7));
    } else if (c.startsWith('TYPE:') || c.startsWith(' FEATURE:')) {
      typeFeature = featureId(c.slice(c.indexOf(':') + 1));
      if (!inToolchange) feature = typeFeature;
      widthComment = null;
    } else if (c.startsWith('WIDTH:')) {
      widthComment = Number(c.slice(6));
    } else if (c.startsWith(' CP TOOLCHANGE START')) {
      inToolchange = true;
      feature = PRIME_TOWER;
    } else if (c.startsWith(' CP TOOLCHANGE END')) {
      inToolchange = false;
      feature = typeFeature;
    } else if (c.startsWith(' estimated printing time (normal mode) =')) {
      settings.estimatedSeconds ??= durationSeconds(c.slice(c.indexOf('=') + 1));
    } else if (c.startsWith(' ') && c.includes(' = ')) {
      const eq = c.indexOf(' = ');
      const key = c.slice(1, eq).trim();
      const value = c.slice(eq + 3).trim();
      const first = Number(value.split(/[;,]/)[0]);
      if (key === 'filament_colour' && !colors.length) colors = value.split(';').map((v) => v.trim()).filter(Boolean);
      else if (key === 'nozzle_diameter') settings.nozzle ??= first;
      else if (key === 'layer_height') settings.layerHeight ??= first;
      else if (key === 'initial_layer_print_height') settings.firstLayer ??= first;
      else if (key === 'printer_model') settings.printerModel ??= value;
    }
  }

  let pos = 0;
  let lineNo = 0;
  const words: Record<string, number> = {};
  while (pos < text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    const line = text.slice(pos, end);
    pos = end + 1;
    if (++lineNo % 20000 === 0 && onProgress) onProgress(Math.min(1, pos / text.length));

    const semi = line.indexOf(';');
    if (semi >= 0) comment(line.slice(semi + 1).replace(/\r$/, ''));
    const code = (semi >= 0 ? line.slice(0, semi) : line).trim();
    if (!code) continue;

    const tokens = code.split(/\s+/);
    const command = tokens[0].toUpperCase();
    if (command[0] === 'T' && /^T\d+$/.test(command)) {
      tool = Number(command.slice(1));
      continue;
    }
    for (const key in words) delete words[key];
    for (let k = 1; k < tokens.length; k++) {
      const token = tokens[k];
      const value = Number(token.slice(1));
      if (token.length > 1 && !Number.isNaN(value)) words[token[0].toUpperCase()] = value;
    }
    switch (command) {
      case 'G0': case 'G1': move(words, 0); break;
      case 'G2': move(words, 2); break;
      case 'G3': move(words, 3); break;
      case 'G90': absPos = true; break;
      case 'G91': absPos = false; break;
      case 'M82': absE = true; break;
      case 'M83': absE = false; break;
      case 'G92':
        if (words.X !== undefined) x = words.X;
        if (words.Y !== undefined) y = words.Y;
        if (words.Z !== undefined) z = words.Z;
        if (words.E !== undefined) e = words.E;
        break;
      case 'M73':
        if (words.P !== undefined && moves.count) marks.push({ move: moves.count - 1, percent: words.P });
        break;
      default:
        break;
    }
  }
  onProgress?.(1);

  // Drop layers with no moves (a trailing ;LAYER_CHANGE) and fill missing Z / heights.
  const last = layers[layers.length - 1];
  if (last) last.endMove = moves.count;
  const kept = layers.filter((layer) => layer.endMove > layer.firstMove);
  if (kept.length !== layers.length) {
    // Re-number the moves' layers after dropping empty ones.
    kept.forEach((layer, k) => moves.layer.fill(k, layer.firstMove, layer.endMove));
  }
  kept.forEach((layer, k) => {
    if (Number.isNaN(layer.z)) layer.z = (kept[k - 1]?.z ?? 0) + (settings.layerHeight ?? 0.2);
    if (Number.isNaN(layer.height)) layer.height = layer.z - (kept[k - 1]?.z ?? 0);
  });

  const count = moves.count;
  let anyPrinted = false;
  for (let i = 0; i < count; i++) if (moves.printing[i]) { anyPrinted = true; break; }
  if (!anyPrinted) throw new Error('No printed moves found in this file.');

  const tEnd = pinTimes(moves.t.subarray(0, count), marks, settings.estimatedSeconds);
  return {
    count,
    x0: moves.x0.slice(0, count), y0: moves.y0.slice(0, count),
    x1: moves.x1.slice(0, count), y1: moves.y1.slice(0, count),
    layer: moves.layer.slice(0, count), feature: moves.feature.slice(0, count), tool: moves.tool.slice(0, count),
    printing: moves.printing.slice(0, count), width: moves.width.slice(0, count),
    tEnd,
    layers: kept,
    colors,
    settings,
  };
}

/**
 * Raw times rescaled piecewise-linearly so the move at each M73 P<n> mark ends
 * at n% of the slicer's estimated total. Without marks or a total, raw times.
 */
function pinTimes(raw: Float64Array, marks: { move: number; percent: number }[], total: number | undefined): Float32Array {
  const out = Float32Array.from(raw);
  if (!total || !marks.length || !raw.length) return out;
  const anchors: { move: number; raw: number; target: number }[] = [{ move: -1, raw: 0, target: 0 }];
  for (const mark of marks) {
    const prev = anchors[anchors.length - 1];
    const target = (mark.percent / 100) * total;
    if (mark.move > prev.move && raw[mark.move] > prev.raw && target >= prev.target) {
      anchors.push({ move: mark.move, raw: raw[mark.move], target });
    }
  }
  const lastMove = raw.length - 1;
  const tail = anchors[anchors.length - 1];
  if (tail.move < lastMove && raw[lastMove] > tail.raw) anchors.push({ move: lastMove, raw: raw[lastMove], target: Math.max(total, tail.target) });
  let a = 0;
  for (let i = 0; i < raw.length; i++) {
    while (a < anchors.length - 2 && i > anchors[a + 1].move) a++;
    const from = anchors[a];
    const to = anchors[Math.min(a + 1, anchors.length - 1)];
    const span = to.raw - from.raw;
    out[i] = span > 0 ? from.target + ((raw[i] - from.raw) * (to.target - from.target)) / span : from.target;
  }
  return out;
}
