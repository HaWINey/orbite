import type { Rubrique } from '../types.ts'

/** Les fils de nouvelles. Ajouter une source = ajouter une ligne ; un fil muet ne bloque jamais le numéro. */
export type Source = { nom: string; rubrique: Rubrique; url: string }
const s = (rubrique: Rubrique, nom: string, url: string): Source => ({ rubrique, nom, url })
export const SOURCES: Source[] = [
  s('ia', 'The Verge', 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml'),
  s('ia', 'Wired', 'https://www.wired.com/feed/tag/ai/latest/rss'),
  s('ia', 'Ars Technica', 'https://arstechnica.com/ai/feed/'),
  s('ia', 'The Decoder', 'https://the-decoder.com/feed/'),
  s('ia', 'MIT Technology Review', 'https://www.technologyreview.com/topic/artificial-intelligence/feed'),
  s('ia', 'Radio-Canada', 'https://ici.radio-canada.ca/rss/4169'),
  s('quebec', 'Radio-Canada', 'https://ici.radio-canada.ca/rss/6104'),
  s('quebec', 'Radio-Canada', 'https://ici.radio-canada.ca/rss/4167'),
  s('quebec', 'Radio-Canada', 'https://ici.radio-canada.ca/rss/4165'),
  s('quebec', 'La Presse', 'https://www.lapresse.ca/actualites/rss'),
  s('quebec', 'Journal de Québec', 'https://www.journaldequebec.com/rss.xml'),
  s('quebec', 'Carrefour de Québec', 'https://www.carrefourdequebec.com/feed/'),
  s('metier', 'La Presse', 'https://www.lapresse.ca/affaires/pme/rss'),
  s('metier', 'La Presse', 'https://www.lapresse.ca/affaires/rss'),
  s('metier', 'Les Affaires', 'https://www.lesaffaires.com/feed/'),
  s('metier', 'La Presse', 'https://www.lapresse.ca/maison/renovation/rss'),
  s('metier', 'Les Affaires', 'https://www.lesaffaires.com/dossiers/feed/'),
  s('metier', 'Batimatech', 'https://www.batimatech.com/feed/'),
  s('metier', 'Constas', 'https://magazineconstas.com/feed/'),
  s('metier', 'Écohabitation', 'https://www.ecohabitation.com/rss'),
  s('metier', 'Portail Constructo', 'https://www.portailconstructo.com/rss.xml'),
  s('metier', 'Québec Habitation', 'https://www.quebechabitation.ca/feed/'),
  s('metier', 'Radio-Canada', 'https://ici.radio-canada.ca/rss/5717'),
  s('metier', 'Le Devoir', 'https://www.ledevoir.com/rss/section/economie.xml'),
]

export type Nouvelle = { rubrique: Rubrique; source: string; titre: string; resume: string; url: string; date: number }

const NOMS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', ndash: '–', mdash: '—', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', icirc: 'î', iuml: 'ï', ucirc: 'û', ugrave: 'ù', Eacute: 'É', Agrave: 'À', oelig: 'œ' }
export function decode(t: string): string {
  return t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (tout, d, x, n) => {
    const c = d ? Number(d) : x ? parseInt(x, 16) : 0
    if (c) return c <= 0x10ffff ? String.fromCodePoint(c) : ''
    return NOMS[n] ?? tout
  })
}
/** Du HTML à une ligne de texte. */
export const plat = (h: string) => decode(h.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

/** Une adresse publique en https : jamais une machine du réseau de l’utilisateur. */
export function adresse(u: string, base?: string): string | null {
  try {
    const x = new URL(u, base)
    if (x.protocol !== 'https:' || x.port || x.username || !/\.[a-z]{2,}$/i.test(x.hostname) || /\.(?:ts\.net|local|lan|internal|home)$/i.test(x.hostname)) return null
    return x.href
  } catch {
    return null
  }
}
const domaine = (u: string) => new URL(u).hostname.split('.').slice(-2).join('.')

/** RSS ou Atom. Un article doit venir du même domaine que son fil. */
export function lireFil(xml: string, src: Source): Nouvelle[] {
  return [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/g)].flatMap(([bloc]) => {
    const champ = (...noms: string[]) => {
      for (const n of noms) {
        const m = new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`).exec(bloc)
        if (m) return m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()
      }
      return ''
    }
    const lien = champ('link') || /<link\b[^>]*rel="alternate"[^>]*href="([^"]+)"/.exec(bloc)?.[1] || /<link\b[^>]*href="([^"]+)"/.exec(bloc)?.[1] || ''
    const url = adresse(decode(lien))
    const titre = plat(decode(champ('title')))
    const date = Date.parse(champ('pubDate', 'published', 'updated', 'dc:date'))
    if (!url || !titre || !Number.isFinite(date) || domaine(url) !== domaine(src.url)) return []
    // Les Affaires mêle les communiqués payés aux articles.
    if (/\/communiques?-de-presse\//.test(url)) return []
    const propre = new URL(url)
    propre.search = ''
    propre.hash = ''
    return [{ rubrique: src.rubrique, source: src.nom, titre: titre.slice(0, 220), resume: plat(decode(champ('description', 'summary'))).slice(0, 280), url: propre.href, date }]
  })
}
