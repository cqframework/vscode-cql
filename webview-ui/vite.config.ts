import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'strip-crossorigin',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(html: string) {
          return html.replace(/\bcrossorigin\b\s*/g, '');
        },
      },
    },
    {
      // Classic <script> in <head> runs before <body> parses, so #root
      // wouldn't exist yet. Swap type="module" for defer so execution is
      // delayed until the DOM is ready.
      name: 'module-to-defer',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(html: string) {
          return html.replace(/\btype="module"/g, 'defer');
        },
      },
    },
  ],
  base: './',
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../src/shared/planEditor'),
    },
  },
  build: {
    outDir: '../dist/webview',
    emptyOutDir: true,
    minify: true,
    sourcemap: false,
    target: 'es2015',
    modulePreload: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/[name].[hash].js',
      },
    },
  },
});
