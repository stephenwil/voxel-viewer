/** Recognising G-code files and getting their text out. */
import { unzipSync } from 'fflate';

/** .gcode, .gco or OrcaSlicer's .gcode.3mf (any case). */
export function isGcodeName(name: string): boolean {
  return /\.(gcode|gco|gcode\.3mf)$/i.test(name);
}

/** The G-code text of a file; for a .gcode.3mf, the first Metadata/plate_N.gcode inside it. */
export function gcodeText(name: string, buffer: ArrayBuffer): string {
  if (!/\.3mf$/i.test(name)) return new TextDecoder().decode(buffer);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer), { filter: (file) => /^Metadata\/plate_\d+\.gcode$/.test(file.name) });
  } catch {
    throw new Error("This file can't be opened (damaged or encrypted).");
  }
  const plate = Object.keys(files).sort((a, b) => parseInt(a.slice(15), 10) - parseInt(b.slice(15), 10))[0];
  if (!plate) throw new Error('This file has no sliced G-code inside.');
  return new TextDecoder().decode(files[plate]);
}
