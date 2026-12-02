import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { fraySchema } from './vite.schema';

export default defineConfig({
  root: fileURLToPath(new URL('./renderer', import.meta.url)),
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./renderer/index.html', import.meta.url)),
        loading: fileURLToPath(new URL('./renderer/loading.html', import.meta.url)),
      },
    },
  },
  // Declared up front so Vite does not discover them mid-load and reload the page after startup.
  optimizeDeps: {
    include: ['react', 'react-dom/client', 'react/jsx-dev-runtime', 'postcss'],
    esbuildOptions: { plugins: [{
      name: 'postcss-browser-modules',
      /** Applies PostCSS's browser-disabled module mappings. @param build Dependency optimizer. */
      setup(build) {
        build.onResolve({ filter: /^(fs|path|url|source-map-js)$/ }, (args) => {
          if (!/[/\\]node_modules[/\\]postcss[/\\]/.test(args.importer)) return;
          return { path: args.path, namespace: 'postcss-browser-empty' };
        });
        build.onLoad({ filter: /.*/, namespace: 'postcss-browser-empty' }, () => ({
          contents: 'module.exports = {}',
          loader: 'js',
        }));
      },
    }] },
  },
  server: {
    port: 5173,
  },
  worker: {
    plugins: () => [fraySchema()],
  },
  plugins: [react(), fraySchema()],
});