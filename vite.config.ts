import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// menagori (/) makes assets and animated SVGs. FoxPack (/foxpack/: scenes from them, video) is
// behind a feature flag and not shipped: its pages are only built with VITE_FOXPACK=1
// (npm run build:foxpack). See src/features.ts.
export default defineConfig(({ mode }) => {
  const foxpack = loadEnv(mode, process.cwd(), '').VITE_FOXPACK === '1';
  return {
    // Where the site is served from: / in dev and locally, /menagori/ on GitHub Pages (set by
    // .github/workflows/pages.yml). Runtime URLs to public/ files use import.meta.env.BASE_URL.
    base: process.env.PAGES_BASE ?? '/',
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
