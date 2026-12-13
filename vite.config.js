/**
 * @purpose Vite ESM build configuration for AuraCRM (GitHub Pages /aura-crm/).
 * @invariants Preserves dual HTML entry points (index.html + AuraRelease_v2.html) and splits vendor SDKs below 500 kB.
 * @touches dist/, index.html, AuraRelease_v2.html, package.json
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: '/aura-crm/',
  build: {
    rollupOptions: {
      input: {
        main: `${rootDir}index.html`,
        release: `${rootDir}AuraRelease_v2.html`,
      },
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-supabase': ['@supabase/supabase-js'],
        },
      },
    },
  },
});