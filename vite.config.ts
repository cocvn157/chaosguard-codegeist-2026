import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname, 'static'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@engine': path.resolve(__dirname, 'src/engine'),
      '@mcp': path.resolve(__dirname, 'src/mcpHandler.ts')
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'static/dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2020'
  }
});
