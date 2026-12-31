import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vite';

const server = {
  host: '0.0.0.0',
  port: 8770,
  strictPort: true,
  allowedHosts: true as const,
};

export default defineConfig({
  base: './',
  server: {
    ...server,
    // Dev only: lets ?model=/@fs/... open G-code sliced by scripts/slice.sh.
    fs: { allow: ['..', join(tmpdir(), 'voxel-viewer-slices')] },
  },
  preview: server,
  // three.js alone is about 600 kB; one chunk is fine for a local viewer.
  build: { chunkSizeWarningLimit: 1000 },
});
