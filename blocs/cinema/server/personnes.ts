import type { Couple, Partenaires, Sexe } from './types.ts'

/** Les gens du cinéma : ce que TMDB ne dit pas (les couples) vient de Wikidata, public et sans clé. Seul le numéro de la personne y est envoyé. */
export const sexeDe = (g: unknown): Sexe | undefined => ({ 1: 'femme', 2: 'homme', 3: 'non-binaire' } as const)[g as 1 | 2 | 3]

const jourQuebec = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' })
const DATE = /^\d{4}-\d{2}-\d{2}$/
export const dateDe = (v: unknown) => (typeof v === 'string' && DATE.test(v) ? v : undefined)
/** L'âge aujourd'hui, ou au décès. */
export function age(naissance: string, fin: string | undefined, ms: number): number {
  const f = fin ?? jourQuebec.format(new Date(ms))
  return Number(f.slice(0, 4)) - Number(naissance.slice(0, 4)) - (f.slice(5) < naissance.slice(5) ? 1 : 0)
}

/** Un vrai rôle : ni « Self » dans un documentaire, ni des images d'archives. */
export const vraiRole = (x: any) => !/^(self|himself|herself|themselves)\b|archiv/i.test(String(x?.character ?? '').replace(/^\(/, ''))

const requete = (sujet: string) => `SELECT ?prop ?p ?pLabel ?debut ?fin WHERE { ${sujet} VALUES (?prop ?ps) {(p:P26 ps:P26) (p:P451 ps:P451)} ?item ?prop ?st. ?st ?ps ?p; wikibase:rank ?rang. FILTER(?rang != wikibase:DeprecatedRank) OPTIONAL{?st pq:P580 ?debut} OPTIONAL{?st pq:P582 ?fin} SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en,mul". } }`

export async function lirePartenaires(fetch: typeof globalThis.fetch, tmdb: number, imdb: unknown, decede: boolean): Promise<Partenaires> {
  const sujet = typeof imdb === 'string' && /^nm\d{5,10}$/.test(imdb) ? `?item wdt:P345 "${imdb}".` : `?item wdt:P4985 "${tmdb}".`
  const res = await fetch(`https://query.wikidata.org/sparql?${new URLSearchParams({ format: 'json', query: requete(sujet) })}`, {
    headers: { accept: 'application/sparql-results+json', 'user-agent': 'cinema-perso/1.0' }, signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  if (!res?.ok) { void res?.body?.cancel(); throw new Error('Wikidata ne répond pas.') }
  return trierCouples(((await res.json()) as any)?.results?.bindings ?? [], decede)
}

/** Wikidata oublie souvent la fin d'une relation : on n'annonce un couple actuel que si rien ne le contredit. */
export function trierCouples(lignes: any[], decede: boolean): Partenaires {
  const an = (x: any) => { const n = Number(/^(\d{4})-/.exec(x?.value ?? '')?.[1]); return n || undefined }
  const parQui = new Map<string, Couple & { fini: boolean }>()
  for (const l of lignes) {
    const nom = l.pLabel?.value
    if (!l.p?.value || !nom || /^Q\d+$/.test(nom)) continue
    const c = { nom, marie: String(l.prop?.value).endsWith('P26'), debut: an(l.debut), fin: an(l.fin), fini: !!l.fin }
    const d = parQui.get(l.p.value)
    // Une même personne notée deux fois (en couple, puis mariage) : le mariage, puis le plus récent.
    if (!d || (c.marie !== d.marie ? c.marie : (c.debut ?? 0) > (d.debut ?? 0))) parQui.set(l.p.value, c)
  }
  const tous = [...parQui.values()].sort((a, b) => (b.debut ?? 0) - (a.debut ?? 0) || Number(b.marie) - Number(a.marie))
  const cours = tous.filter((c) => !c.fini)
  const x = decede ? undefined : cours[0]
  const sur = x && (x.debut ? !tous.some((c) => c.fini && (c.debut ?? 0) > x.debut!) : x.marie && cours.length === 1)
  const net = ({ fini: _, ...c }: Couple & { fini: boolean }): Couple => c
  return { ...(sur ? { actuel: net(x) } : {}), autres: tous.filter((c) => !(sur && c === x)).slice(0, 8).map(net) }
}
