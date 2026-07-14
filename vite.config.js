import { defineConfig } from 'vite';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

function copyStaticRuntimeAssets() {
  const staticDirs = [
    'backgrounds',
    'circuits',
    'environments',
    'models',
    'sim-results',
    'sprites',
    'textures',
  ];
  const rootFiles = [
    'background.png',
    'sky-clear.png',
    'sky-dramatic.png',
    'sky-golden-hour.png',
    'sky-overcast.png',
  ];

  return {
    name: 'copy-static-runtime-assets',
    writeBundle() {
      const outDir = 'dist';
      mkdirSync(outDir, { recursive: true });

      for (const dir of staticDirs) {
        if (!existsSync(dir)) continue;
        cpSync(dir, join(outDir, dir), { recursive: true });
      }

      for (const file of rootFiles) {
        if (!existsSync(file)) continue;
        cpSync(file, join(outDir, file));
      }
    },
  };
}

export default defineConfig({
  plugins: [copyStaticRuntimeAssets()],
  server: {
    port: 3000,
  },
  assetsInclude: ['**/*.gltf', '**/*.glb', '**/*.png', '**/*.jpg', '**/*.exr'],
});
