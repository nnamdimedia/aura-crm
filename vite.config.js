import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    react(),
  ],
  base: '/aura-crm/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        release: resolve(__dirname, 'AuraRelease_v2.html'),
      },
    },
  },
});
