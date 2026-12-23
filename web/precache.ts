/**
 * Ce que le Service Worker précharge, et ce qu'il laisse au réseau.
 *
 * Mermaid, Vega, KaTeX, Cytoscape, d3… ne servent qu'au bloc claude, chargés à la demande par import().
 * Ils pèsent plus que toute l'appli : les précharger ferait télécharger des Mo à chaque appareil à chaque
 * mise à jour du SW. Plutôt qu'une liste de noms de fichiers à ignorer (qui rate chaque nouveau morceau de
 * Mermaid), on range dans assets/lazy/ tout morceau qui contient un module de node_modules hors de la courte
 * liste de ce qu'on veut avoir hors ligne (xterm, workbox-window), et le SW ignore assets/lazy/**.
 * Après le build, checkPrecache vérifie que sw.js ne nomme aucun morceau venu de ces bibliothèques.
 */

export const LAZY_DIR = 'assets/lazy'

/** Paquets de node_modules qu'un morceau à part peut contenir tout en restant préchargé. */
const KEEP = /[\\/]node_modules[\\/](@xterm[\\/]|workbox-window[\\/])/

/** Les bibliothèques qui ne doivent jamais être préchargées (vérification après le build). */
export const HEAVY =
  /[\\/]node_modules[\\/](mermaid|@mermaid-js|vega[^\\/]*|cytoscape[^\\/]*|katex|d3[^\\/]*|dagre[^\\/]*|@dagrejs|elkjs|khroma|langium|chevrotain[^\\/]*|roughjs|@braintree|@iconify|@upsetjs|lodash-es)[\\/]/

/** Un morceau (non-entrée) va dans assets/lazy/ s'il contient un module tiers hors de KEEP. */
export function isLazyChunk(moduleIds: readonly string[]): boolean {
  return moduleIds.some((id) => /[\\/]node_modules[\\/]/.test(id) && !KEEP.test(id))
}

/** Nom de fichier des morceaux (build.rollupOptions.output.chunkFileNames). */
export function chunkFileName(chunk: { moduleIds: readonly string[] }): string {
  return isLazyChunk(chunk.moduleIds) ? `${LAZY_DIR}/[name]-[hash].js` : 'assets/[name]-[hash].js'
}

/** Les adresses du manifeste de préchargement injecté dans sw.js. */
export function precacheUrls(sw: string): string[] {
  return [...new Set([...sw.matchAll(/"url"\s*:\s*"([^"]+)"/g)].map((m) => m[1]))]
}

/**
 * Les problèmes du préchargement : un fichier de assets/lazy/, ou un morceau dont un module vient de HEAVY.
 * `chunks` : nom de fichier → modules, tel que Rollup l'a produit.
 */
export function checkPrecache(sw: string, chunks: ReadonlyMap<string, readonly string[]>): string[] {
  const urls = precacheUrls(sw)
  const bad: string[] = []
  if (!urls.length) bad.push('sw.js : aucun manifeste de préchargement trouvé')
  for (const url of urls) {
    const file = url.replace(/^\//, '')
    if (file.startsWith(`${LAZY_DIR}/`)) {
      bad.push(`${file} : dans ${LAZY_DIR}/, ne doit pas être préchargé`)
      continue
    }
    const heavy = (chunks.get(file) ?? []).find((id) => HEAVY.test(id))
    if (heavy) bad.push(`${file} : contient ${heavy.replace(/^.*[\\/]node_modules[\\/]/, '')}`)
  }
  return bad
}
