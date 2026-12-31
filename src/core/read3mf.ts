/** 3MF reading: OrcaSlicer / Bambu Studio projects and plain 3MF. */
import type { Part, Settings } from './types';

type Attrs = Record<string, string>;
export interface Tag { attrs: Attrs; start: number; end: number; selfClosing: boolean }
type Transform = number[];

const ATTR_RE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const UNIT_SCALES: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const FALLBACK_PALETTE = ['#38BDF8', '#F59E0B', '#E11D48', '#22C55E', '#A855F7'];
const MAX_COMPONENT_DEPTH = 32;

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/**
 * Finds every <tagName ...> (with or without a namespace prefix) in xml.
 * A minimal scanner: enough for 3MF, and it needs no DOMParser.
 */
export function scanTags(xml: string, tagName: string): Tag[] {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tagName}(?=[\\s/>])([^>]*)>`, 'g');
  const tags: Tag[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const raw = match[1];
    const selfClosing = raw.endsWith('/');
    const attrs: Attrs = {};
    let attr: RegExpExecArray | null;
    ATTR_RE.lastIndex = 0;
    while ((attr = ATTR_RE.exec(raw)) !== null) {
      attrs[attr[1]] = decodeEntities(attr[2] !== undefined ? attr[2] : attr[3]);
    }
    tags.push({ attrs, start: match.index, end: re.lastIndex, selfClosing });
  }
  return tags;
}

/** The text between an opening tag and its closing tag (tags of this name don't nest in 3MF). */
function elementBody(xml: string, tag: Tag, tagName: string): string {
  if (tag.selfClosing) return '';
  const closeRe = new RegExp(`</(?:[\\w.-]+:)?${tagName}\\s*>`, 'g');
  closeRe.lastIndex = tag.end;
  const close = closeRe.exec(xml);
  return xml.slice(tag.end, close ? close.index : xml.length);
}

const IDENTITY: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parseTransform(text: string | undefined): Transform {
  if (!text) return IDENTITY;
  const values = text.trim().split(/\s+/).map(Number);
  return values.length === 12 && values.every(Number.isFinite) ? values : IDENTITY;
}

/** Row-vector affine product: apply a, then b. */
function multiplyTransforms(a: Transform, b: Transform): Transform {
  const out = new Array<number>(12);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      let sum = row === 3 ? b[9 + col] : 0;
      for (let k = 0; k < 3; k++) sum += a[row * 3 + k] * b[k * 3 + col];
      out[row * 3 + col] = sum;
    }
  }
  return out;
}

function normalizeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(value.trim());
  return match ? `#${match[1].toUpperCase()}` : null;
}

interface ModelObject {
  id: string;
  pid?: string;
  pindex?: string;
  mesh: { coords: Float64Array; indices: Uint32Array } | null;
  components: { path: string | null; objectId: string; transform: Transform }[];
}
interface ModelFile {
  unitScale: number;
  materials: Map<string, (string | null)[]>;
  objects: Map<string, ModelObject>;
  build: { objectId: string; transform: Transform }[];
}

function parseModelFile(xml: string): ModelFile {
  const modelTag = scanTags(xml, 'model')[0];
  const unit = ((modelTag && modelTag.attrs.unit) || 'millimeter').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(UNIT_SCALES, unit)) {
    throw new Error(`Unsupported 3MF unit: ${unit}`);
  }

  const materials = new Map<string, (string | null)[]>();
  for (const tag of scanTags(xml, 'basematerials')) {
    const body = elementBody(xml, tag, 'basematerials');
    materials.set(tag.attrs.id, scanTags(body, 'base').map((base) => normalizeColor(base.attrs.displaycolor)));
  }

  const objects = new Map<string, ModelObject>();
  for (const tag of scanTags(xml, 'object')) {
    const body = elementBody(xml, tag, 'object');
    const object: ModelObject = { id: tag.attrs.id, pid: tag.attrs.pid, pindex: tag.attrs.pindex, mesh: null, components: [] };
    if (/<(?:[\w.-]+:)?mesh[\s>]/.test(body)) {
      const vertices = scanTags(body, 'vertex');
      const coords = new Float64Array(vertices.length * 3);
      vertices.forEach((v, i) => {
        coords[i * 3] = Number(v.attrs.x);
        coords[i * 3 + 1] = Number(v.attrs.y);
        coords[i * 3 + 2] = Number(v.attrs.z);
      });
      const triangles = scanTags(body, 'triangle');
      const indices = new Uint32Array(triangles.length * 3);
      triangles.forEach((t, i) => {
        indices[i * 3] = Number(t.attrs.v1);
        indices[i * 3 + 1] = Number(t.attrs.v2);
        indices[i * 3 + 2] = Number(t.attrs.v3);
      });
      object.mesh = { coords, indices };
    }
    for (const component of scanTags(body, 'component')) {
      object.components.push({
        path: component.attrs['p:path'] || null,
        objectId: component.attrs.objectid,
        transform: parseTransform(component.attrs.transform),
      });
    }
    objects.set(object.id, object);
  }

  const build = scanTags(xml, 'item').map((item) => ({
    objectId: item.attrs.objectid,
    transform: parseTransform(item.attrs.transform),
  }));
  return { unitScale: UNIT_SCALES[unit], materials, objects, build };
}

interface ObjectSettings { meta: Attrs; parts: Map<string, Attrs> }

/** Orca/Bambu Metadata/model_settings.config: names and extruders per object and part. */
function parseModelSettings(xml: string): Map<string, ObjectSettings> {
  const byObject = new Map<string, ObjectSettings>();
  const metadataOf = (body: string): Attrs => {
    const out: Attrs = {};
    for (const meta of scanTags(body, 'metadata')) {
      if (meta.attrs.key) out[meta.attrs.key] = meta.attrs.value;
    }
    return out;
  };
  for (const tag of scanTags(xml, 'object')) {
    const body = elementBody(xml, tag, 'object');
    const parts = new Map<string, Attrs>();
    let ownBody = body;
    for (const partTag of scanTags(body, 'part')) {
      const partBody = elementBody(body, partTag, 'part');
      parts.set(partTag.attrs.id, metadataOf(partBody));
      ownBody = ownBody.replace(partBody, '');
    }
    byObject.set(tag.attrs.id, { meta: metadataOf(ownBody), parts });
  }
  return byObject;
}

function parseProjectSettings(text: string): { settings: Settings; filamentColours: (string | null)[] } | null {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
  const num = (value: unknown) => {
    const parsed = parseFloat(first(value) as string);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  return {
    settings: {
      nozzle: num(json.nozzle_diameter),
      lineWidth: num(json.line_width),
      layerHeight: num(json.layer_height),
      firstLayer: num(json.initial_layer_print_height),
      printerModel: first(json.printer_model) as string | undefined,
    },
    filamentColours: Array.isArray(json.filament_colour) ? json.filament_colour.map(normalizeColor) : [],
  };
}

/**
 * Reads an unzipped 3MF (paths without a leading slash -> bytes) into parts
 * with filament slots and colours, plus the slicer's print settings if any.
 */
export function read3mf(files: Record<string, Uint8Array>): { parts: Part[]; settings: Settings | null } {
  const byPath = new Map<string, Uint8Array>();
  for (const [name, bytes] of Object.entries(files)) byPath.set(name.replace(/^\/+/, ''), bytes);
  const text = (name: string) => {
    const bytes = byPath.get(name.replace(/^\/+/, ''));
    return bytes ? new TextDecoder().decode(bytes) : null;
  };

  let rootPath: string | undefined = '3D/3dmodel.model';
  const rels = text('_rels/.rels');
  if (rels) {
    const rel = scanTags(rels, 'Relationship').find((r) => /3dmodel$/i.test(r.attrs.Type || ''));
    if (rel && rel.attrs.Target) rootPath = rel.attrs.Target.replace(/^\/+/, '');
  }
  if (!byPath.has(rootPath)) {
    rootPath = [...byPath.keys()].find((name) => /^3D\/[^/]+\.model$/i.test(name));
    if (!rootPath) throw new Error('No mesh found in this 3MF.');
  }

  const models = new Map<string, ModelFile>();
  const model = (path: string): ModelFile => {
    const key = path.replace(/^\/+/, '');
    if (!models.has(key)) {
      const xml = text(key);
      if (xml === null) throw new Error(`The 3MF refers to a missing file: ${key}`);
      models.set(key, parseModelFile(xml));
    }
    return models.get(key)!;
  };

  const root = model(rootPath);
  const settingsXml = text('Metadata/model_settings.config');
  const modelSettings = settingsXml ? parseModelSettings(settingsXml) : new Map<string, ObjectSettings>();
  const projectText = text('Metadata/project_settings.config');
  const project = projectText ? parseProjectSettings(projectText) : null;

  const leaves: { file: ModelFile; object: ModelObject; transform: Transform; topId: string }[] = [];
  const visit = (path: string, objectId: string, transform: Transform, topId: string, depth: number) => {
    if (depth > MAX_COMPONENT_DEPTH) throw new Error('The 3MF components nest too deeply.');
    const file = model(path);
    const object = file.objects.get(objectId);
    if (!object) return;
    if (object.mesh) leaves.push({ file, object, transform, topId });
    for (const component of object.components) {
      visit(component.path || path, component.objectId,
        multiplyTransforms(component.transform, transform), topId, depth + 1);
    }
  };
  for (const item of root.build) visit(rootPath, item.objectId, item.transform, item.objectId, 0);

  const parts = leaves.map((leaf, index): Part => {
    const objectSettings = modelSettings.get(leaf.topId);
    const partMeta: Attrs = (objectSettings && objectSettings.parts.get(leaf.object.id)) || {};
    const objectMeta: Attrs = (objectSettings && objectSettings.meta) || {};
    const slot = parseInt(partMeta.extruder || objectMeta.extruder || '1', 10) || 1;

    let color: string | null | undefined = project && project.filamentColours[slot - 1];
    if (!color && leaf.object.pid && leaf.file.materials.has(leaf.object.pid)) {
      color = leaf.file.materials.get(leaf.object.pid)![Number(leaf.object.pindex) || 0];
    }
    if (!color) color = FALLBACK_PALETTE[index % FALLBACK_PALETTE.length];

    const { coords, indices } = leaf.object.mesh!;
    const m = leaf.transform;
    const scale = root.unitScale;
    const triangles = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) {
      const v = indices[i] * 3;
      const x = coords[v];
      const y = coords[v + 1];
      const z = coords[v + 2];
      triangles[i * 3] = (x * m[0] + y * m[3] + z * m[6] + m[9]) * scale;
      triangles[i * 3 + 1] = (x * m[1] + y * m[4] + z * m[7] + m[10]) * scale;
      triangles[i * 3 + 2] = (x * m[2] + y * m[5] + z * m[8] + m[11]) * scale;
    }
    return { name: partMeta.name || objectMeta.name || `Part ${index + 1}`, slot, color, triangles };
  }).filter((part) => part.triangles.length > 0);

  if (parts.length === 0) throw new Error('No mesh found in this 3MF.');
  return { parts, settings: project ? project.settings : null };
}
