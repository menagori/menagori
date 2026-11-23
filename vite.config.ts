import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Two apps from one code base: Velori (/) makes assets and animated SVGs,
// FoxPack (/foxpack/) builds scenes from them and renders video.
export default defineConfig({
  plugins: [react()],
  server: { open: true },
  build: {
    rollupOptions: {
      input: {
        velori: resolve(__dirname, 'index.html'),
        foxpack: resolve(__dirname, 'foxpack/index.html'),
        'foxpack-parity': resolve(__dirname, 'foxpack/parity.html'),
      },
    },
  },
});
