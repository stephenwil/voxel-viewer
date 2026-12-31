// Record a smooth ~20s demo of Voxel Viewer (cross-section, feature view, layer marker,
// exploded layers, and nozzle print-order playback) into assets/demo.mp4 and assets/demo.gif.
//
// Usage:
//   bun run build
//   node scripts/record-demo.mjs
//
// Starts a temporary `vite preview` server, drives headless Chrome over CDP frame-by-frame
// (deterministic 20 fps so WebGL renders smoothly with zero dropped frames), and encodes
// MP4 + GIF with ffmpeg.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(REPO, 'assets');
const W = 1280;
const H = 720;
const FPS = 12;
const TOTAL_FRAMES = 228; // 19.0 s

const CHROME = process.env.CHROME
  || `${os.homedir()}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp01(t) { return Math.max(0, Math.min(1, t)); }
function smoothstep(t) { const u = clamp01(t); return u * u * (3 - 2 * u); }

async function main() {
  mkdirSync(ASSETS, { recursive: true });
  const tmpDir = join(os.tmpdir(), `vv-demo-${Date.now()}`);
  const framesDir = join(tmpDir, 'frames');
  mkdirSync(framesDir, { recursive: true });

  const vitePort = 8780 + Math.floor(Math.random() * 100);
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
    cwd: REPO,
    stdio: 'ignore',
  });

  const cdpPort = 9400 + Math.floor(Math.random() * 300);
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--ignore-gpu-blocklist',
    `--remote-debugging-port=${cdpPort}`,
    `--window-size=${W},${H}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const cleanup = () => {
    try { chrome.kill(); } catch {}
    try { preview.kill(); } catch {}
    rmSync(tmpDir, { recursive: true, force: true });
  };

  try {
    // Wait for Vite preview
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${vitePort}/`);
        if (res.ok) break;
      } catch {}
      await sleep(150);
    }

    // Connect to Chrome CDP
    let targets;
    for (let i = 0; i < 80; i++) {
      try { targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json(); break; } catch { await sleep(100); }
    }
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));

    let msgId = 0;
    const pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    const send = (method, params = {}) => new Promise((r) => {
      const id = ++msgId;
      pending.set(id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.result?.exceptionDetails) {
        throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
      }
      return res.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${vitePort}/?demo=gcode` });

    // Wait for G-code voxelization to finish
    for (let i = 0; i < 200; i++) {
      const ready = await evalJs('Boolean(window.voxelViewer && window.voxelViewer.app.grid && window.voxelViewer.app.toolpath)');
      if (ready) break;
      await sleep(200);
    }

    // Fetch model metadata & inject clean caption/endcard overlay + camera helper
    const meta = await evalJs(`(() => {
      const v = window.voxelViewer;
      v.controls.enableDamping = false;
      const g = v.app.grid;
      const tp = v.app.toolpath;

      const style = document.createElement('style');
      style.textContent = \`
        .hint { display: none !important; }
        #demo-cap {
          position: fixed; left: 354px; right: 24px; bottom: 20px; z-index: 40;
          display: flex; justify-content: center; pointer-events: none;
        }
        #demo-cap span {
          background: rgba(10, 15, 24, 0.90); color: #f1f5f9;
          border: 1px solid rgba(56, 189, 248, 0.55); border-radius: 10px;
          padding: 9px 18px; font: 600 16px/1.35 "Inter", system-ui, sans-serif;
          box-shadow: 0 8px 30px rgba(0, 0, 0, 0.55); letter-spacing: 0.01em;
        }
        #demo-cap b { color: #38bdf8; }
        #demo-end {
          position: fixed; inset: 0; z-index: 90;
          display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
          background: rgba(8, 11, 16, 0.94); color: #f8fafc;
          font: 600 20px/1.4 "Inter", system-ui, sans-serif; opacity: 0; pointer-events: none;
        }
        #demo-end h1 { font-size: 44px; margin: 0; letter-spacing: 0.02em; }
        #demo-end .sub { color: #94a3b8; font-weight: 500; font-size: 19px; }
        #demo-end code {
          font: 600 18px "JetBrains Mono", ui-monospace, monospace; color: #38bdf8;
          background: #10161f; border: 1px solid #263244; border-radius: 8px; padding: 8px 16px;
        }
      \`;
      document.head.appendChild(style);

      const cap = document.createElement('div');
      cap.id = 'demo-cap';
      cap.innerHTML = '<span></span>';
      document.body.appendChild(cap);

      const end = document.createElement('div');
      end.id = 'demo-end';
      end.innerHTML = \`
        <h1>Voxel Viewer</h1>
        <div class="sub">Browser 3D voxel &amp; sliced G-code viewer · Three.js + Web Worker</div>
        <div class="sub">No backend · drop STL, OBJ, 3MF or .gcode · embeddable live progress</div>
        <code>stephenwil.github.io/voxel-viewer/?demo=gcode</code>
      \`;
      document.body.appendChild(end);

      window.__demo = {
        setCam(azDeg, elDeg, dist, targetY = 4.8) {
          const az = azDeg * Math.PI / 180;
          const el = elDeg * Math.PI / 180;
          const r = dist * Math.cos(el);
          v.controls.target.set(0, targetY, 0);
          v.controls.object.position.set(r * Math.sin(az), targetY + dist * Math.sin(el), r * Math.cos(az));
          v.controls.update();
        },
        setCap(html) {
          const el = document.querySelector('#demo-cap span');
          el.innerHTML = html;
          document.getElementById('demo-cap').style.display = html ? 'flex' : 'none';
        },
        setEndOpacity(o) {
          document.getElementById('demo-end').style.opacity = String(o);
        },
        scrollSidebar(y) {
          document.querySelector('aside').scrollTop = y;
        },
        raf() {
          return new Promise((r) => requestAnimationFrame(r));
        },
      };

      return {
        nx: g.nx,
        ny: g.ny,
        layers: g.layers,
        count: tp.count,
        l22First: tp.layers[21].firstMove,
        l22End: tp.layers[21].endMove,
        l23End: tp.layers[22].endMove,
        l24End: tp.layers[23].endMove,
      };
    })()`);

    console.log('Loaded sample G-code:', meta);

    // Beat helper: drives exact state for frame i (0..TOTAL_FRAMES-1)
    let stateFlags = {
      cutActive: false,
      lastCutIdx: -1,
      markerOn: false,
      lastLayer: -1,
      pathOn: false,
      orderMode: false,
    };

    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const cmds = [];

      if (f < 36) {
        // Beat 1 (0.0 - 3.0s): Hero orbit of multi-colour archway + prime tower
        const t = f / 35;
        const az = lerp(34, 72, smoothstep(t));
        const el = lerp(32, 26, smoothstep(t));
        const dist = lerp(47, 43, smoothstep(t));
        if (f === 0) {
          cmds.push(`window.__demo.setCap('Open <b>STL, OBJ, 3MF or sliced G-code</b> — every block is one printed voxel')`);
          cmds.push(`window.__demo.scrollSidebar(0)`);
        }
        cmds.push(`window.__demo.setCam(${az.toFixed(2)}, ${el.toFixed(2)}, ${dist.toFixed(2)}, 4.8)`);
      } else if (f < 88) {
        // Beat 2 (3.0 - 7.3s): Cross-section along X + Feature colour + Ghost hidden voxels
        const t = (f - 36) / 51;
        if (!stateFlags.cutActive) {
          stateFlags.cutActive = true;
          cmds.push(`window.voxelViewer.setColorBy('feature')`);
          cmds.push(`window.voxelViewer.setHiddenMode('ghost')`);
          cmds.push(`window.__demo.setCap('<b>Cross-section</b> along X/Y · colour by <b>slicer feature</b> · ghost hidden voxels')`);
          cmds.push(`window.__demo.scrollSidebar(480)`);
        }
        const sweepT = smoothstep(clamp01(t / 0.58));
        const cutIdx = Math.round(lerp(Math.round(meta.nx * 0.72), Math.round(meta.nx * 0.38), sweepT));
        const az = lerp(72, 118, smoothstep(t));
        const el = lerp(26, 24, smoothstep(t));
        const dist = lerp(43, 39, smoothstep(t));
        if (cutIdx !== stateFlags.lastCutIdx) {
          stateFlags.lastCutIdx = cutIdx;
          cmds.push(`window.voxelViewer.setCut('x', ${cutIdx}, false)`);
        }
        cmds.push(`window.__demo.setCam(${az.toFixed(2)}, ${el.toFixed(2)}, ${dist.toFixed(2)}, 4.6)`);
      } else if (f < 136) {
        // Beat 3 (7.3 - 11.3s): Filament view + Layer marker + Layer scrub down to bridge + vertical explode
        const t = (f - 88) / 47;
        if (!stateFlags.markerOn) {
          stateFlags.markerOn = true;
          cmds.push(`window.voxelViewer.setCut(null)`);
          cmds.push(`window.voxelViewer.setColorBy('filament')`);
          cmds.push(`window.voxelViewer.setHiddenMode('ghost')`);
          cmds.push(`window.voxelViewer.setLayerMarker(true)`);
          cmds.push(`window.__demo.setCap('Scrub layers with a live <b>layer marker</b> &amp; <b>exploded spacing</b>')`);
          cmds.push(`window.__demo.scrollSidebar(210)`);
        }
        const layer = t < 0.5
          ? Math.round(lerp(48, 22, smoothstep(t / 0.5)))
          : 22;
        const explode = t < 0.45
          ? 0
          : t < 0.78
            ? lerp(0, 0.24, smoothstep((t - 0.45) / 0.33))
            : lerp(0.24, 0, smoothstep((t - 0.78) / 0.22));
        const az = lerp(118, 42, smoothstep(t));
        const el = lerp(24, 34, smoothstep(t));
        const dist = lerp(39, 43, smoothstep(t));
        if (layer !== stateFlags.lastLayer) {
          stateFlags.lastLayer = layer;
          cmds.push(`window.voxelViewer.setLayerRange(1, ${layer})`);
        }
        cmds.push(`window.voxelViewer.setExplode(${explode.toFixed(3)})`);
        cmds.push(`window.__demo.setCam(${az.toFixed(2)}, ${el.toFixed(2)}, ${dist.toFixed(2)}, ${(4.6 + explode * 11).toFixed(2)})`);
      } else if (f < 196) {
        // Beat 4 (11.3 - 16.3s): Nozzle print-order playback with travel path + Order colour mode
        const t = (f - 136) / 59;
        if (!stateFlags.pathOn) {
          stateFlags.pathOn = true;
          cmds.push(`window.voxelViewer.setExplode(0)`);
          cmds.push(`window.voxelViewer.setLayerRange(1, 23)`);
          cmds.push(`window.voxelViewer.setHiddenMode('ghost')`);
          cmds.push(`window.voxelViewer.setLayerMarker(true)`);
          cmds.push(`window.voxelViewer.setShowPath(true)`);
          cmds.push(`window.__demo.setCap('Play back <b>nozzle print order</b> with dashed travel paths &amp; order heatmap')`);
          cmds.push(`window.__demo.scrollSidebar(560)`);
        }
        if (t >= 0.62 && !stateFlags.orderMode) {
          stateFlags.orderMode = true;
          cmds.push(`window.voxelViewer.setColorBy('order')`);
        }
        const move = Math.round(lerp(meta.l22First + 4, meta.l23End - 4, t));
        const az = lerp(42, 68, smoothstep(t));
        const el = lerp(34, 42, smoothstep(t));
        const dist = lerp(43, 38, smoothstep(t));
        cmds.push(`window.voxelViewer.setPlayhead(${move})`);
        cmds.push(`window.__demo.setCam(${az.toFixed(2)}, ${el.toFixed(2)}, ${dist.toFixed(2)}, 4.5)`);
      } else {
        // Beat 5 (16.3 - 19.0s): Full model restore + clean end card
        const t = (f - 196) / (TOTAL_FRAMES - 197);
        if (f === 196) {
          cmds.push(`window.voxelViewer.setShowPath(false)`);
          cmds.push(`window.voxelViewer.setLayerMarker(false)`);
          cmds.push(`window.voxelViewer.setPlayhead(null)`);
          cmds.push(`window.voxelViewer.setColorBy('filament')`);
          cmds.push(`window.voxelViewer.setHiddenMode('gone')`);
          cmds.push(`window.voxelViewer.setLayerRange(1, ${meta.layers})`);
          cmds.push(`window.__demo.setCap('')`);
          cmds.push(`window.__demo.scrollSidebar(0)`);
        }
        const az = lerp(68, 44, smoothstep(clamp01(t * 2)));
        cmds.push(`window.__demo.setCam(${az.toFixed(2)}, 32, 46, 4.8)`);
        const endOpacity = t < 0.22 ? 0 : smoothstep((t - 0.22) / 0.25);
        cmds.push(`window.__demo.setEndOpacity(${endOpacity.toFixed(3)})`);
      }

      cmds.push('await window.__demo.raf()');
      await evalJs(`(async () => { ${cmds.join('; ')} })()`);

      const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      const framePath = join(framesDir, `frame_${String(f).padStart(4, '0')}.jpg`);
      writeFileSync(framePath, Buffer.from(shot.result.data, 'base64'));
      if (f % 40 === 0 || f === TOTAL_FRAMES - 1) {
        console.log(`Captured frame ${f + 1}/${TOTAL_FRAMES}`);
      }
    }

    ws.close();

    const mp4 = join(ASSETS, 'demo.mp4');
    const gif = join(ASSETS, 'demo.gif');

    execFileSync('ffmpeg', [
      '-loglevel', 'error', '-y',
      '-framerate', String(FPS),
      '-i', join(framesDir, 'frame_%04d.jpg'),
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '22',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', '-r', '24',
      mp4,
    ], { stdio: 'inherit' });

    execFileSync('ffmpeg', [
      '-loglevel', 'error', '-y',
      '-framerate', String(FPS),
      '-i', join(framesDir, 'frame_%04d.jpg'),
      '-vf', 'fps=10,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
      gif,
    ], { stdio: 'inherit' });

    console.log('Done:', mp4, gif);
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
