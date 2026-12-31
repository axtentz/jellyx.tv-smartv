import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import solidPlugin from 'vite-plugin-solid';

const fromHere = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url));

function copyTizenConfigPlugin(): Plugin {
  return {
    name: 'copy-tizen-config',
    writeBundle() {
      const src = fromHere('./config.xml');
      const dest = fromHere('./dist/config.xml');
      if (existsSync(src)) {
        copyFileSync(src, dest);
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [solidPlugin(), copyTizenConfigPlugin()],
  resolve: {
    alias: {
      '@jellyx/core': fromHere('../../packages/core/src/index.ts'),
      '@jellyx/platform': fromHere('../../packages/platform/src/index.ts'),
      '@jellyx/jellyfin': fromHere('../../packages/jellyfin/src/index.ts'),
      '@jellyx/player': fromHere('../../packages/player/src/index.ts'),
      '@jellyx/ui': fromHere('../../packages/ui/src/index.ts'),
      '@jellyx/shared': fromHere('../shared/index.ts'),
      '@jellyx/spec': fromHere('../../spec'),
      spec: fromHere('../../spec'),
    },
  },
  build: {
    target: 'es2017',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/solid-js')) {
            return 'vendor-solid';
          }
          if (id.includes('node_modules/hls.js')) {
            return 'vendor-hls';
          }
          return undefined;
        },
      },
    },
  },
});
