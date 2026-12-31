#!/usr/bin/env bash
# Slices a .3mf project with OrcaSlicer's command line, using the settings saved in it.
# Usage: scripts/slice.sh <file.3mf> [outdir]
# Default outdir: ${TMPDIR:-/tmp}/voxel-viewer-slices/<name>/ (never inside a repo).
# Prints the path of the G-code. Reuses an earlier slice when it is newer than the .3mf.
set -euo pipefail

ORCA=${ORCA:-$HOME/tools/orca/squashfs-root/AppRun}
src=${1:?Usage: slice.sh <file.3mf> [outdir]}
[[ -f $src ]] || { echo "No such file: $src" >&2; exit 1; }
[[ -x $ORCA ]] || { echo "OrcaSlicer not found at $ORCA (set ORCA=...)" >&2; exit 2; }
name=$(basename "$src" .3mf)
out=$(realpath -m "${2:-${TMPDIR:-/tmp}/voxel-viewer-slices/$name}")
gcode=$out/plate_1.gcode
mkdir -p "$out"
if [[ ! -f $gcode || $src -nt $gcode ]]; then
  src=$(realpath "$src")
  # OrcaSlicer writes a log file into the current folder, so run it inside the output folder.
  (cd "$out" && "$ORCA" --slice 0 --export-statistics --outputdir "$out" "$src" > "$out/slice.log" 2>&1) || {
    echo "OrcaSlicer failed; see $out/slice.log" >&2; exit 3; }
fi
[[ -f $gcode ]] || { echo "OrcaSlicer wrote no G-code; see $out/slice.log" >&2; exit 3; }
echo "$gcode"
