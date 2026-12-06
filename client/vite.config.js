import { svelte } from '@sveltejs/vite-plugin-svelte'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import path from 'path'

export default defineConfig({
  plugins: [svelte({ preprocess: vitePreprocess() })],
  resolve: {
    alias: {
      $lib: path.resolve('./src/lib'),
    },
    // the tests of the page mount it in happy-dom: Svelte's browser build, not its server one
    ...(process.env.VITEST ? { conditions: ['browser'] } : {}),
  },
  base: '/',
  build: {
    outDir: 'build',
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
  test: {
    environment: 'happy-dom',
    pool: 'threads',
    maxWorkers: 4,
    include: ['src/**/*.test.{js,ts}'],
  },
})
