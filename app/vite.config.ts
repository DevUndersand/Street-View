import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { characterFoldersPlugin } from './vite-plugin-character-folders';
import { cityDataPlugin } from './vite-plugin-city-data';
import { comfyUiPlugin } from './vite-plugin-comfyui';
import { debugLogPlugin } from './vite-plugin-debug-log';
import { saveFoldersPlugin } from './vite-plugin-save-folders';

// Relative base ('./') keeps the production build runnable from any URL, a sub-path,
// file://, or a desktop shell's custom protocol (Electron / Tauri) without changes.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    characterFoldersPlugin(),
    cityDataPlugin(),
    saveFoldersPlugin(),
    debugLogPlugin(),
    comfyUiPlugin(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    watch: {
      // Character folders and the LLM debug log are runtime files, not sources -
      // don't trigger reloads or a dev-server restart while writing them.
      ignored: ['**/Data/**', '**/Saves/**', '**/debug.json'],
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    css: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 30000,
  },
});
