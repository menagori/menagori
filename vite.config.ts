import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// menagori (/) makes assets and animated SVGs. FoxPack (/foxpack/: scenes from them, video) is
// behind a feature flag and not shipped: its pages are only built with VITE_FOXPACK=1
// (npm run build:foxpack). See src/features.ts.
export default defineConfig(({ mode }) => {
  const foxpack = loadEnv(mode, process.cwd(), '').VITE_FOXPACK === '1';
  return {
    plugins: [react()],
    server: { open: true },
    build: {
      rollupOptions: {
        input: {
          menagori: resolve(__dirname, 'index.html'),
          ...(foxpack ? {
            foxpack: resolve(__dirname, 'foxpack/index.html'),
            'foxpack-parity': resolve(__dirname, 'foxpack/parity.html'),
          } : {}),
        },
      },
    },
  };
});
