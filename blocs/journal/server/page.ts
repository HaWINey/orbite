import { adresse, decode, plat } from './sources.ts'

export type Page = { texte: string; image: string | null; description: string; credit: string; genre: 'Photo' | 'Image' }

function metas(html: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const [balise] of html.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const attr = (n: string) => {
      const x = new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(balise)
      return x ? decode(x[1] ?? x[2] ?? x[3] ?? '') : ''
    }
    const k = attr('property') || attr('name')
    if (k && !m.has(k)) m.set(k, attr('content'))
  }
  return m
}

/** Le premier crédit crédible : « Photo : Radio-Canada / Nom », « PHOTO NOM, LA PRESSE », « Image: The Verge ». */
export function lireCredit(html: string): { credit: string; genre: 'Photo' | 'Image' } | null {
  const legendes = [...html.matchAll(/<figcaption\b[\s\S]*?<\/figcaption>/gi)].map((x) => plat(x[0]))
  const corps = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
  const blocs = [...legendes, ...[...corps.matchAll(/>([^<>]{0,300}(?:photo|image|illustration)s?\b[^<>]{3,200})</gi)].map((x) => plat(x[1]))]
  for (const t of blocs) {
    const m = /\b(Photo|PHOTO|Image|Illustration)s?(?:\s*:\s*|\s+by\s+|\s+(?=[A-ZÉÈ]{2}))([^()|{}=]{3,90})/.exec(t)
    if (!m) continue
    // « PHOTO NOM, LA PRESSE Le ministre… » : le crédit est en majuscules, la légende le suit.
    const majuscules = /^[A-ZÀ-Ý][A-ZÀ-Ý'’.,\-/ ]{4,}(?=\s+[A-ZÀ-Ý]?[a-zà-ÿ’'])/.exec(m[2])?.[0]
    // « Adil Boukind Le Devoir Une station-service… » : rien ne sépare le média de la légende.
    const credit = (majuscules ?? m[2].replace(/(\b(?:Le Devoir|La Presse canadienne|La Presse|Agence France-Presse|Associated Press))\s+(?=[A-ZÀ-Ý][a-zà-ÿ’']).*$/, '$1')).replace(/^\s*(?:Photo|Image)\s*:\s*/i, '').replace(/[\s.,;]+$/, '').trim()
    if (credit.length >= 3) return { credit, genre: /^photo/i.test(m[1]) ? 'Photo' : 'Image' }
  }
  return null
}

const BRUIT = /^(?:vous souhaitez|vous voulez|vous aimeriez|sign in|subscribe|abonnez|inscrivez|a free daily|more in:|lire aussi|à lire aussi|publicité|advertisement|copyright|©|tous droits)/i

export function lirePage(html: string, url: string): Page {
  const m = metas(html)
  const corps = html.replace(/<(script|style|svg|nav|footer|header|aside|form|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
  const vus = new Set<string>()
  for (const [, , p] of corps.matchAll(/<(p|h2|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = plat(p)
    if (t.length > 45 && !BRUIT.test(t)) vus.add(t)
  }
  const image = adresse(m.get('og:image') || m.get('twitter:image') || '', url)
  const c = lireCredit(html)
  return {
    texte: [...vus].join('\n').slice(0, 7500),
    image: image && !/default|placeholder|fallback/i.test(image) ? image : null,
    description: (m.get('og:image:alt') || m.get('twitter:image:alt') || '').slice(0, 300),
    credit: c?.credit ?? '',
    genre: c?.genre ?? 'Photo',
  }
}
