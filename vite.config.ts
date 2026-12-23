import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

function computeModelAssetHashes(): Record<string, string> {
  const modelsRoot = path.resolve(__dirname, 'public', 'models');
  const relPaths = [
    'happy-christmas.glb',
    'happy-christmas-text.glb',
    'arch-bear.glb',
    'arch-bear-blender.glb',
    'giant-bear.glb',
    'mobile/happy-christmas.glb',
    'mobile/arch-bear.glb',
    'mobile/arch-bear-blender.glb',
    'mobile/giant-bear.glb',
  ];
  const hashes: Record<string, string> = {};
  for (const rel of relPaths) {
    const abs = path.join(modelsRoot, rel);
    if (fs.existsSync(abs)) {
      const hash = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex').slice(0, 8);
      hashes[rel] = hash;
    }
  }
  return hashes;
}

export default defineConfig(() => ({
  base: './',
  define: {
    __MODEL_ASSET_HASHES__: JSON.stringify(computeModelAssetHashes()),
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three-vendor';
          }
          return undefined;
        },
      },
    },
  },
}));
