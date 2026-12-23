import { describe, expect, it } from 'vitest'
import { checkPrecache, chunkFileName, isLazyChunk, precacheUrls } from '../precache.ts'

const NM = '/home/alex/orbite/node_modules'

describe('morceaux chargés à la demande', () => {
  it('tout morceau de Mermaid, Vega, d3, Cytoscape… va dans assets/lazy/, même sous un nom inconnu', () => {
    for (const id of [
      `${NM}/mermaid/dist/chunks/mermaid.core/chunk-XXDRQBXY.mjs`,
      `${NM}/mermaid/dist/chunks/mermaid.core/cynefin-OW5HDTMX.mjs`,
      `${NM}/@mermaid-js/layout-elk/dist/index.mjs`,
      `${NM}/cytoscape-cose-bilkent/cose-bilkent.js`,
      `${NM}/d3-scale/src/linear.js`,
      `${NM}/vega-embed/build/embed.js`,
      `${NM}/katex/dist/katex.mjs`,
      `${NM}/lodash-es/_baseUniq.js`,
      `${NM}/un-paquet-de-demain/index.js`,
    ]) {
      expect(isLazyChunk([id]), id).toBe(true)
      expect(chunkFileName({ moduleIds: [id] })).toBe('assets/lazy/[name]-[hash].js')
    }
  })

  it('xterm, workbox-window et le code d’Orbite restent préchargés', () => {
    for (const ids of [
      [`${NM}/@xterm/addon-webgl/lib/addon-webgl.mjs`],
      [`${NM}/workbox-window/build/workbox-window.prod.es5.mjs`],
      ['\0virtual:pwa-register'],
      ['/home/alex/orbite/blocs/terminal/web/KeyBar.tsx'],
    ]) {
      expect(isLazyChunk(ids), ids[0]).toBe(false)
      expect(chunkFileName({ moduleIds: ids })).toBe('assets/[name]-[hash].js')
    }
  })
})

describe('vérification de sw.js après le build', () => {
  const sw = (urls: string[]) =>
    `self.skipWaiting();ce([${urls.map((u) => `{"revision":null,"url":"${u}"}`).join(',')}]);const x={url:t}`

  it('lit les adresses du manifeste', () => {
    expect(precacheUrls(sw(['index.html', 'assets/index-a.js', 'index.html']))).toEqual(['index.html', 'assets/index-a.js'])
  })

  it('accepte un préchargement sans bibliothèque lourde', () => {
    const chunks = new Map([
      ['assets/index-a.js', ['/x/web/src/main.tsx', `${NM}/react/index.js`]],
      ['assets/addon-webgl-b.js', [`${NM}/@xterm/addon-webgl/lib/addon-webgl.mjs`]],
    ])
    expect(checkPrecache(sw(['index.html', 'assets/index-a.js', 'assets/addon-webgl-b.js', 'icon-192.png']), chunks)).toEqual([])
  })

  it('refuse un fichier de assets/lazy/ ou un morceau qui contient Mermaid ou Vega', () => {
    const chunks = new Map([
      ['assets/cynefin-c.js', [`${NM}/mermaid/dist/chunks/mermaid.core/cynefin-OW5HDTMX.mjs`]],
      ['assets/embed-d.js', [`${NM}/vega-embed/build/embed.js`]],
    ])
    expect(checkPrecache(sw(['assets/lazy/x.js', 'assets/cynefin-c.js', 'assets/embed-d.js']), chunks)).toEqual([
      'assets/lazy/x.js : dans assets/lazy/, ne doit pas être préchargé',
      'assets/cynefin-c.js : contient mermaid/dist/chunks/mermaid.core/cynefin-OW5HDTMX.mjs',
      'assets/embed-d.js : contient vega-embed/build/embed.js',
    ])
  })

  it('sans manifeste, c’est une erreur', () => {
    expect(checkPrecache('self.skipWaiting()', new Map())).toEqual(['sw.js : aucun manifeste de préchargement trouvé'])
  })
})
