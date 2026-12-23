/**
 * Reconnaître une chanson : textes normalisés, versions (live, remix…), et le choix du bon fichier sur Soulseek.
 * Fonctions pures. Leçons du majordome (rebuild_playlists.py) : mots entiers seulement, et des numéros différents
 * veulent dire deux chansons différentes (« Pt. 3 » n'est pas « Pt. 13 »).
 */

/** La chanson voulue. Les durées sont en secondes. */
export type Cible = {
  titre: string
  artiste: string
  /** Tous les artistes crédités, l'artiste principal compris. */
  artistes?: string[]
  album?: string
  duree: number
}

/** Minuscules, sans accents ni ponctuation, espaces simples. L'apostrophe disparaît : « Don't » = « Dont ». */
export function norm(s: string | undefined): string {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/ł/g, 'l').replace(/đ/g, 'd')
    .replace(/(?<=\p{L})\$|\$(?=\p{L})/gu, 's')
    .replace(/['’‘`´ʼ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** « Elton John, Dua Lipa » → « Elton John ». Un « & » reste : « Simon & Garfunkel » est un seul nom. */
export const artistePrincipal = (a: string) => a.split(/,|;|\s+(?:feat\.?|ft\.?|featuring|with|avec|x)\s+/i)[0].trim() || a.trim()

const sansArticle = (n: string) => n.replace(/^(?:the|les|le|la|los) (?=.)/, '').replace(/ (?:and|et) /g, ' ')
const colle = (n: string) => n.replace(/ /g, '')
const echappe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `petit` apparaît dans `grand` comme suite de mots entiers. */
export const contientMots = (grand: string, petit: string) => petit !== '' && ` ${grand} `.includes(` ${petit} `)

/** Les numéros d'un titre normalisé, hors années. */
export const numeros = (n: string) => (n.match(/\d+/g) ?? []).filter((x) => !/^(?:19|20)\d\d$/.test(x))

/** Ressemblance de deux textes, de 0 à 1 (distance de Levenshtein). */
export function ressemblance(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  let avant = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const ici = [i]
    for (let j = 1; j <= b.length; j++) ici[j] = Math.min(avant[j] + 1, ici[j - 1] + 1, avant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    avant = ici
  }
  return 1 - avant[b.length] / Math.max(a.length, b.length)
}

/** L'écart de durée permis : 5 s ou 3 %. */
export const tolerance = (duree: number) => Math.max(5, duree * 0.03)
export const dureeOk = (duree: number, voulue: number) => !voulue || Math.abs(duree - voulue) <= tolerance(voulue)

/* ---------- Les versions ---------- */

const VERSIONS: [string, RegExp][] = [
  ['live', /\b(?:live|en concert|en spectacle|unplugged|bbc session|peel session)\b/],
  ['remix', /\b(?:remix|remixed|remixes|rmx|rework|bootleg|mashup|extended|club mix|dub|vip mix|megamix)\b|(?<!original |album |radio |stereo |mono |main |single )\bmix\b/],
  ['karaoke', /\b(?:karaoke|backing track|in the style of|originally performed|made famous|tribute|hommage|as made popular)\b/],
  ['instrumental', /\b(?:instrumental|instrumentals|instrumentale)\b/],
  ['cover', /\bcovers?\b/],
  ['acoustique', /\b(?:acoustic|acoustique|piano version|stripped)\b/],
  ['vitesse', /\b(?:sped up|speed up|slowed|nightcore|reverb|8d|chopped|screwed)\b/],
  ['voix', /\b(?:a cappella|acapella|acappella)\b/],
  ['demo', /\b(?:demo|demos|outtake|rough mix|alternate take|alternate version|rehearsal|drumless)\b/],
  ['reprise', /\breprise\b/],
]

/** Les genres de version nommés dans un texte normalisé. */
export const versions = (n: string) => new Set(VERSIONS.filter(([, re]) => re.test(n)).map(([v]) => v))

const SANS_IMPORTANCE = /^(?:(?:\d{4} )?(?:digital )?(?:remaster|remastered|remasterise)(?: \d{4})?(?: version)?|album version|single version|original(?: mix| version)?|radio edit|edit|explicit|clean|bonus(?: track)?|deluxe.*|mono|stereo|version|(?:from|de|tire de) .*)$/

/**
 * Sépare « Cold Heart (PNAU Remix) » en base et ajouts. Les invités (feat.) partent.
 * Une parenthèse au début fait partie du titre : « (I Can't Get No) Satisfaction ».
 */
export function decoupe(titre: string): { base: string; ajouts: string[]; versions: Set<string> } {
  const ajouts: string[] = []
  let t = titre.replace(/\s*[([](?:feat|ft|featuring|with|avec)\b\.?[^)\]]*[)\]]/gi, ' ').replace(/\s+(?:feat|ft|featuring)\b\.?\s.*$/i, '')
  t = t.replace(/(?<=\S\s*)[([]([^)\]]*)[)\]]/g, (_, x: string) => (ajouts.push(norm(x)), ' '))
  const tiret = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t)
  if (tiret) {
    const fin = norm(tiret[2])
    if (SANS_IMPORTANCE.test(fin) || versions(fin).size || /\b(?:remaster(?:ed)?|version|edit)\b/.test(fin)) {
      ajouts.push(fin)
      t = tiret[1]
    }
  }
  const base = norm(t)
  const gardes = ajouts.filter((a) => a && !SANS_IMPORTANCE.test(a))
  return { base: base || norm(titre) || titre.trim().toLowerCase(), ajouts: base ? gardes : [], versions: base ? versions(gardes.join(' ')) : new Set() }
}

const memeEnsemble = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x))

/** La même chanson, dans la même version (sans regarder la durée si l'une des deux manque). */
export function memeChanson(a: { artiste: string; titre: string; duree?: number }, b: { artiste: string; titre: string; duree?: number }): boolean {
  const x = sansArticle(norm(artistePrincipal(a.artiste))), y = sansArticle(norm(artistePrincipal(b.artiste)))
  if (x !== y && !contientMots(sansArticle(norm(a.artiste)), y) && !contientMots(sansArticle(norm(b.artiste)), x)) return false
  const s = decoupe(a.titre), t = decoupe(b.titre)
  if (colle(s.base) !== colle(t.base) || !memeEnsemble(s.versions, t.versions)) return false
  if (s.versions.has('remix') && ressemblance(s.ajouts.join(' '), t.ajouts.join(' ')) < 0.8) return false
  return !a.duree || !b.duree || Math.abs(a.duree - b.duree) <= tolerance(Math.max(a.duree, b.duree))
}

/* ---------- Les fichiers de Soulseek ---------- */

export type FichierSlskd = { filename: string; size: number; length?: number; bitRate?: number; bitDepth?: number; sampleRate?: number; isLocked?: boolean }
export type ReponseSlskd = { username: string; hasFreeUploadSlot: boolean; queueLength: number; uploadSpeed: number; files: FichierSlskd[] }
export type Format = 'flac' | 'mp3'
export type Candidat = { utilisateur: string; fichier: string; taille: number; libre: boolean; file: number; note: number }

/** Des mots qui n'annoncent pas une autre chanson. */
const BRUIT = new Set(
  'feat ft featuring with avec flac mp3 web cd cds cdq disc disque disk vinyl lp ep hq hd hires lossless explicit clean remaster remastered version album single original mix radio edit stereo mono bonus track official audio va and et the kbps khz bit prod by www com net'.split(' '),
)

const morceaux = (chemin: string) =>
  chemin.split(/[\\/]/).flatMap((p) => p.split(/\s[-–—]\s|_-_/).concat(/\s/.test(p) ? [] : p.split('-')))

function artisteDans(chemin: string, artiste: string): boolean {
  const a = sansArticle(norm(artiste))
  // Un nom fait seulement de ponctuation (« !!! ») : on compare le texte brut.
  if (!a) return artiste.trim() !== '' && chemin.toLowerCase().includes(artiste.trim().toLowerCase())
  const segments = morceaux(chemin).map((m) => sansArticle(norm(m.replace(/^[\s(\[]*\d{1,4}[\s.)\]_-]+/, ''))))
  if (segments.some((s) => colle(s) === colle(a))) return true
  // Un nom court (« Air », « M ») se trouve partout : il doit être seul dans son morceau.
  return a.length > 4 && contientMots(sansArticle(norm(chemin)).replace(/ (?:and|et) /g, ' '), a)
}

const oteTout = (s: string, mots: string[]) =>
  mots.filter(Boolean).reduce((r, m) => r.replace(new RegExp(`(?<= )${echappe(m)}(?= )`, 'g'), ' '), ` ${s} `).replace(/ +/g, ' ').trim()

/**
 * Note un fichier proposé sur Soulseek. `refus` : ce n'est pas la bonne chanson, ou pas le bon format.
 * La durée et le contenu réels sont revérifiés après le téléchargement (range.ts).
 */
export function noteFichier(c: Cible, f: FichierSlskd, r: Omit<ReponseSlskd, 'files'>, format: Format): { note: number } | { refus: string } {
  const chemin = f.filename
  const nomFichier = chemin.split(/[\\/]/).at(-1) ?? ''
  if (!new RegExp(`\\.${format}$`, 'i').test(nomFichier)) return { refus: 'format' }
  if (f.isLocked) return { refus: 'verrouillé' }

  const duree = f.length || c.duree
  if (f.length && !dureeOk(f.length, c.duree)) return { refus: 'durée' }
  const debit = duree ? (f.size * 8) / duree / 1000 : 0
  if (f.size < 300_000) return { refus: 'taille' }
  if (format === 'flac' && debit && (debit < 180 || debit > 12_000)) return { refus: 'taille' }
  if (format === 'mp3' && ((f.bitRate && f.bitRate < 256) || (debit && (debit < 235 || debit > 420)))) return { refus: 'débit' }

  const voulu = decoupe(c.titre)
  const brut = nomFichier.replace(/\.[^.]+$/, '')
  const nom = norm(brut)
  const dossiers = norm(chemin.slice(0, chemin.length - nomFichier.length))
  let avant = '', apres = '', approche = false
  const ou = ` ${nom} `.lastIndexOf(` ${voulu.base} `)
  if (ou >= 0) {
    avant = nom.slice(0, ou).trim()
    apres = nom.slice(ou + voulu.base.length).trim()
  } else {
    // Orthographe proche ou mots collés : on compare le dernier morceau du nom, avec les mêmes numéros.
    const fin = norm(decoupe(brut.split(/\s[-–—]\s|_-_/).at(-1)!.replace(/^\s*\d{1,3}[\s._-]+/, '')).base)
    const pareil = colle(fin) === colle(voulu.base)
    if (!pareil && (ressemblance(fin, voulu.base) < 0.87 || numeros(fin).join() !== numeros(voulu.base).join())) return { refus: 'titre' }
    approche = !pareil
    apres = norm(decoupe(brut).ajouts.join(' '))
  }

  const artistes = [artistePrincipal(c.artiste), c.artiste, ...(c.artistes ?? [])]
  const principal = artisteDans(chemin, artistes[0]) || artisteDans(chemin, c.artiste)
  if (!principal && !artistes.some((a) => artisteDans(chemin, a))) return { refus: 'artiste' }

  // Ce que le nom dit de plus que l'artiste, l'album et le titre.
  const album = c.album ? decoupe(c.album).base : ''
  const connus = [...artistes.flatMap((a) => [norm(a), sansArticle(norm(a))]), norm(c.album), album].filter(Boolean).sort((a, b) => b.length - a.length)
  avant = oteTout(avant, connus)
  apres = oteTout(apres, connus)
  const permises = new Set([...voulu.versions, ...versions(norm(c.album)), ...versions(norm(c.artiste))])
  for (const v of versions(`${avant} | ${apres}`)) if (!permises.has(v)) return { refus: `version ${v}` }
  const albumDossier = versions(oteTout(dossiers, connus))
  for (const v of ['live', 'karaoke']) if (albumDossier.has(v) && !permises.has(v)) return { refus: `version ${v}` }
  const partout = versions(`${dossiers} | ${avant} | ${apres}`)
  for (const v of voulu.versions) if (!partout.has(v)) return { refus: `pas la version ${v}` }
  if (voulu.versions.has('remix')) {
    const qui = voulu.ajouts.join(' ').split(' ').filter((m) => !BRUIT.has(m) && !versions(m).size)
    if (qui.length && !qui.some((m) => contientMots(nom, m))) return { refus: 'autre remix' }
  }

  const ajouts = new Set(voulu.ajouts.join(' ').split(' '))
  const enTrop = (s: string) => s.split(' ').filter((m) => m && !BRUIT.has(m) && !ajouts.has(m))
  const devant = enTrop(avant).filter((m) => !/^(?:\d+|[a-h]\d{1,2}|cd\d+|disc\d+)$/.test(m))
  const derriere = enTrop(apres)
  if (devant.length && (voulu.base.length < 6 || !f.length || Math.abs(f.length - c.duree) > 2)) return { refus: 'titre' }
  if (derriere.some((m) => /^\d{1,3}$/.test(m) && !/^(?:16|24|32|44|48|88|96|128|192|256|320)$/.test(m))) return { refus: 'numéro' }

  let note = 100
  if (approche) note -= 12
  if (!principal) note -= 15
  note -= Math.min(30, devant.length * 12) + Math.min(24, derriere.filter((m) => !/^\d+$/.test(m)).length * 6)
  if (album && contientMots(`${dossiers} ${nom}`, album)) note += 10
  note += f.length ? 10 - Math.abs(f.length - c.duree) * 2 : -10
  note += r.hasFreeUploadSlot ? 25 : 0
  note -= Math.min(45, r.queueLength / 4)
  note += Math.max(-5, Math.min(15, Math.log2(Math.max(1, r.uploadSpeed) / 100_000) * 3))
  if (format === 'mp3' && (f.bitRate ?? debit) >= 315) note += 10
  if (f.size > 250e6) note -= 15
  return { note: Math.round(note * 10) / 10 }
}

/** Ce qui identifie un fichier refusé : ce partageur-là, et la même copie (même taille) chez un autre. */
export const clesDe = (c: { utilisateur: string; fichier: string; taille: number }) => [`slsk:${c.utilisateur}:${c.fichier}`, `taille:${c.taille}`]

/** Les meilleurs fichiers d'abord, un par partageur (puis ses autres), sans ceux déjà refusés. */
export function choisit(c: Cible, reponses: ReponseSlskd[], format: Format, o: { refus?: Iterable<string>; prefere?: string; max?: number } = {}): Candidat[] {
  const refus = new Set(o.refus ?? [])
  const tous: Candidat[] = []
  const vus = new Set<string>()
  for (const r of reponses) {
    for (const f of r.files ?? []) {
      const n = noteFichier(c, f, r, format)
      if ('refus' in n) continue
      const k: Candidat = { utilisateur: r.username, fichier: f.filename, taille: f.size, libre: r.hasFreeUploadSlot, file: r.queueLength, note: n.note + (o.prefere === r.username ? 12 : 0) }
      const cles = clesDe(k)
      if (vus.has(cles[0]) || cles.some((x) => refus.has(x))) continue
      vus.add(cles[0])
      tous.push(k)
    }
  }
  tous.sort((a, b) => b.note - a.note)
  const premiers: Candidat[] = [], autres: Candidat[] = []
  const gens = new Set<string>()
  for (const k of tous) (gens.has(k.utilisateur) ? autres : premiers).push((gens.add(k.utilisateur), k))
  return [...premiers, ...autres].slice(0, o.max ?? 6)
}

/** Les recherches à essayer, de la plus précise à la plus large. Soulseek veut TOUS les mots dans le chemin. */
export function requetes(c: Cible): string[] {
  const mots = (s: string) => {
    const l = s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}$]+/gu, ' ').trim().split(/\s+/)
    const longs = l.filter((m) => m.length > 1 || /\d/.test(m))
    return (longs.length ? longs : l).join(' ')
  }
  const sansAccents = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '')
  const nettoie = (s: string) => s.replace(/(?<=\S\s*)[([][^)\]]*[)\]]/g, ' ').replace(/\s+(?:feat|ft|featuring)\b.*$/i, '')
  const v = decoupe(c.titre)
  const plus = v.versions.size ? ` ${v.ajouts.join(' ')}` : ''
  const titre = mots(nettoie(c.titre).replace(/\s[-–—]\s.*(?:remaster|version|edit|live|remix|mix).*$/i, '')) + plus
  const a = mots(artistePrincipal(c.artiste))
  const album = c.album ? mots(nettoie(c.album)) : ''
  const l = [`${a} ${titre}`, sansAccents(`${a} ${titre}`)]
  if (album && album !== mots(nettoie(c.titre))) l.push(sansAccents(`${titre} ${album}`))
  else l.push(sansAccents(titre))
  return [...new Set(l.map((x) => x.trim()).filter((x) => x.length > 2))]
}
