<p align="center">
  <img src="public/voxel-viewer-logo.svg" width="220" alt="Voxel Viewer">
</p>

# Voxel Viewer

[![Live Demo](https://img.shields.io/badge/Live_Demo-Try_in_browser-38bdf8?style=flat-square)](https://stephenwil.github.io/voxel-viewer/?demo=gcode)
[![Listed on AlsoBuilt](https://img.shields.io/badge/AlsoBuilt-listed-6366f1?style=flat-square)](https://alsobuilt.pages.dev/browser-graphics/voxel-viewer/)

See any 3D print as voxels: each block is the smallest brick of plastic the printer lays down (width from the nozzle, height from the layer height).

Open **STL**, **OBJ**, **3MF** (including multi-colour OrcaSlicer / Bambu Studio projects), or **sliced G-code** (`.gcode`, `.gco`, `.gcode.3mf`) directly in the browser — no backend required.

**[Try the live 4-colour G-code demo →](https://stephenwil.github.io/voxel-viewer/?demo=gcode)** (or [try the 3D model demo](https://stephenwil.github.io/voxel-viewer/?demo))

<p align="center">
  <a href="assets/demo.mp4"><img src="assets/demo.gif" alt="Voxel Viewer demo: 4-colour sliced G-code cross-section, feature colouring, layer marker, exploded layers, and nozzle print-order playback" width="100%"></a>
  <br><sub>20-second demo (<a href="assets/demo.mp4">MP4</a>) showing the built-in 4-colour sample G-code (<code>?demo=gcode</code>)</sub>
</p>

## Features

- **Real print path from G-code:** Parses OrcaSlicer, Bambu Studio, and PrusaSlicer G-code off the main thread in a Web Worker, showing printed voxels in nozzle order (walls, infill, bridges, prime tower) with filament, feature, or print-order colouring.
- **Layer & nozzle playback:** Scrub by layer range or single move, isolate one layer, explode layers vertically, or play the build order with a live nozzle marker and optional dashed travel path.
- **Cross-section cuts & ghosts:** Cut vertically along X or Y with a solid gridded cut face, filter by filament slot or feature, and render hidden/unprinted voxels as faint translucent ghosts.
- **Layer marker & inspection:** Outline the top shown layer with a live height/thickness badge, flip face-down prints (`Show face up`), and click any voxel to inspect its layer, feature, move, and bed coordinates.
- **Embeddable live progress mode:** Supports `?embed=1&model=<url>&layer=N&progress=P&ghost=1&marker=1` plus `postMessage` updates for live 3D print dashboards such as [Tallyboard](https://github.com/stephenwil/tallyboard).

## Quick Start

Requires [Bun](https://bun.sh/) (or Node + Vite):

```bash
git clone https://github.com/stephenwil/voxel-viewer.git
cd voxel-viewer
bun install
bun run dev        # http://localhost:8770/
```

Build a static bundle to `dist/` (uses relative `./` asset paths, so `dist/` can be hosted at any subpath):

```bash
bun run build
bun run preview
```

## Checks

```bash
bun test           # voxel core, G-code parser, meshing, view state
bun run typecheck  # tsc --noEmit
```

## URL Options

| Parameter | Description |
| :--- | :--- |
| `?demo` | Load the built-in multi-colour 3D demo model. |
| `?demo=gcode` | Load the built-in 4-colour sliced archway G-code sample (walls, sparse infill, overhangs, bridge, prime tower). |
| `?model=<url>` | Fetch and open an `.stl`, `.obj`, `.3mf`, or `.gcode` file from a URL. |
| `&embed=1` | Hide the sidebar so the 3D canvas fills the frame (for iframes). |
| `&layer=<N>` | Show layers `1..N` (`0` shows the full model ghosted while heating). |
| `&progress=<0..1>` | Fraction completed within layer `N` (G-code only; shows partial layer + nozzle cone). |
| `&onelayer=1` | Show only layer `N` (with other layers ghosted when `&ghost=1`). |
| `&ghost=1` | Draw hidden / unprinted voxels as faint ghosts. |
| `&marker=1` | Outline the active layer and show the layer badge. |
| `&faceup=1` | Flip face-down prints so the bed side faces up. |
| `&spacing=<mm>` | Explode layers vertically by `<mm>`. |

## Live Embedding (`postMessage`)

When embedded on the same origin (for example served under Tallyboard via `TALLYBOARD_VOXEL_DIR=/path/to/voxel-viewer/dist`), the viewer posts `{ type: 'voxel-ready', layers, name }` once loaded and listens for live updates without resetting the camera:

```js
iframe.contentWindow.postMessage({
  type: 'voxel-progress',
  layer: 14,       // 1-based layer, 0 while heating, or null for all layers
  progress: 0.62,  // optional 0..1 fraction within the current layer
  oneLayer: false, // isolate only the current layer
  ghost: true,     // show unprinted voxels as a faint ghost
  marker: true,    // show yellow layer outline + badge
}, location.origin);
```

## License

[MIT](LICENSE)
