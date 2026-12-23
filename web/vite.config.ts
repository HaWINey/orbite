import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { checkPrecache, chunkFileName, LAZY_DIR } from './precache.ts'

const repo = fileURLToPath(new URL('..', import.meta.url))
const core = fileURLToPath(new URL('./src/core', import.meta.url))

/**
 * Après le build (et après le Service Worker, d'où order: 'post') : sw.js ne doit précharger aucun morceau
 * de Mermaid, Vega, KaTeX… Sinon le build échoue.
 */
function precacheGuard(): Plugin {
  const chunks = new Map<string, string[]>()
  let outDir = 'dist'
  return {
    name: 'orbite-precache-guard',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir.startsWith('/') ? c.build.outDir : join(c.root, c.build.outDir)
    },
    generateBundle(_o, bundle) {
      for (const [file, out] of Object.entries(bundle)) if (out.type === 'chunk') chunks.set(file, out.moduleIds)
    },
    closeBundle: {
      sequential: true,
      order: 'post',
      handler() {
        const sw = join(outDir, 'sw.js')
        if (!existsSync(sw) || !chunks.size) return
        const bad = checkPrecache(readFileSync(sw, 'utf8'), chunks)
        if (bad.length) throw new Error(`Préchargement du Service Worker :\n  ${bad.join('\n  ')}`)
      },
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      manifest: {
        name: 'Orbite',
        short_name: 'Orbite',
        description: 'Le centre de contrôle de ton serveur',
        lang: 'fr-CA',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#ffffff',
        background_color: '#f4fbfb',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff,woff2}'],
        // Mermaid, Vega, KaTeX… (bloc claude, chargés à la demande) vont dans assets/lazy/ (voir precache.ts) :
        // gros et rares, jamais préchargés. precacheGuard vérifie le résultat après le build.
        globIgnores: ['**/node_modules/**', `${LAZY_DIR}/**`],
      },
      devOptions: { enabled: false },
    }),
    precacheGuard(),
  ],
  resolve: {
    // Ruling 3 : les blocs importent le cœur par « @orbite/core ».
    alias: [{ find: /^@orbite\/core(\/.*)?$/, replacement: `${core}$1` }],
    dedupe: ['react', 'react-dom'],
  },
  server: { fs: { allow: [repo] } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { output: { chunkFileNames: chunkFileName } },
  },
})
