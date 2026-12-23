import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Candidat, ReponseSlskd } from './appariement.ts'
import { dansRacine } from './range.ts'

/**
 * Le client de slskd (Soulseek). soularr utilise le même slskd : on ne touche QU'À nos recherches et nos transferts,
 * retrouvés par l'id que slskd (ou nous) leur a donné. Jamais de liste complète (l'historique pèse plus de 100 Mo).
 */

export type Dort = (ms: number, signal?: AbortSignal) => Promise<void>
/** Un service en place ne marche pas (coincé, déconnecté, éteint) : à dire à l’utilisateur. */
export class ErreurService extends Error {}
/** Ce partageur-là n'a pas livré. `file` : il nous a gardés en file d'attente. */
export class ErreurTransfert extends Error {
  constructor(message: string, readonly file = false) {
    super(message)
  }
}

type Transfert = { id: string; state: string; size: number; bytesTransferred: number; placeInQueue?: number | null }
type Avancement = { progres: number; enFile: boolean; place?: number }

export type Deps = {
  base: string
  /** slskd.yml, où vit la clé « soularr ». Lue au besoin, jamais gardée ailleurs. */
  fichierCle: string
  /** Le dossier des téléchargements, vu du conteneur et de l'hôte. */
  racineConteneur: string
  racineHote: string
  fetch: typeof fetch
  dort: Dort
  now: () => number
}

/** La clé de slskd.yml : celle de « soularr », dans la partie non commentée. */
export function cleSlskd(yml: string): string | null {
  const actif = yml.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
  return /^\s+soularr:\s*\n(?:\s+(?!key:)\w+:.*\n)*\s+key:\s*["']?([^\s"'#]+)/m.exec(actif)?.[1] ?? null
}

const REPOS = 7_000 // entre deux recherches : le serveur Soulseek bannit ceux qui cherchent trop vite

export function makeSoulseek(d: Deps) {
  let cle: string | null = null
  let derniere = 0

  async function appel(methode: string, chemin: string, o: { corps?: unknown; signal?: AbortSignal; delai?: number } = {}) {
    cle ??= cleSlskd(await readFile(d.fichierCle, 'utf8').catch(() => ''))
    if (!cle) throw new ErreurService('Je ne trouve pas la clé de slskd (Soulseek) sur le serveur.')
    const limite = AbortSignal.timeout(o.delai ?? 20_000)
    let res: Response
    try {
      res = await d.fetch(`${d.base}/api/v0${chemin}`, {
        method: methode,
        headers: { 'x-api-key': cle, ...(o.corps === undefined ? {} : { 'content-type': 'application/json' }) },
        body: o.corps === undefined ? undefined : JSON.stringify(o.corps),
        signal: o.signal ? AbortSignal.any([o.signal, limite]) : limite,
      })
    } catch (e) {
      o.signal?.throwIfAborted()
      throw new ErreurService(limite.aborted ? 'slskd (Soulseek) ne répond pas à temps.' : 'slskd (Soulseek) ne répond pas.')
    }
    if (res.status === 401 || res.status === 403) {
      cle = null
      void res.body?.cancel()
      throw new ErreurService('slskd (Soulseek) refuse la clé.')
    }
    return res
  }
  const lis = async <T>(chemin: string, signal?: AbortSignal): Promise<T | null> => {
    const r = await appel('GET', chemin, { signal })
    if (!r.ok) return void r.body?.cancel(), null
    return (await r.json()) as T
  }

  /** Lance une erreur claire si Soulseek n'est pas prêt. */
  async function verifie(signal?: AbortSignal) {
    const a = await lis<{ server?: { isLoggedIn?: boolean } }>('/application', signal)
    if (!a) throw new ErreurService('slskd (Soulseek) répond mal.')
    if (!a.server?.isLoggedIn) throw new ErreurService('slskd n’est pas connecté au réseau Soulseek.')
  }

  async function cherche(texte: string, signal?: AbortSignal): Promise<ReponseSlskd[]> {
    const attente = derniere + REPOS - d.now()
    if (attente > 0) await d.dort(attente, signal)
    const id = randomUUID()
    try {
      for (let essai = 0; ; essai++) {
        derniere = d.now()
        const r = await appel('POST', '/searches', { signal, corps: { id, searchText: texte, searchTimeout: 8_000, responseLimit: 300, filterResponses: true } })
        void r.body?.cancel()
        if (r.ok) break
        if (r.status === 409) throw new ErreurService('slskd est coincé : il refuse les recherches (409). Il faut redémarrer son conteneur.')
        if (r.status !== 429 || essai >= 4) throw new ErreurService(`slskd refuse la recherche (${r.status}).`)
        await d.dort(2_000, signal) // soularr cherche au même moment
      }
      let s: { isComplete?: boolean; state?: string; responseCount?: number } | null = null
      const debut = d.now()
      while (d.now() - debut < 45_000) {
        await d.dort(1_000, signal)
        s = await lis(`/searches/${id}`, signal)
        if (s?.isComplete) break
      }
      if (!s?.isComplete) throw new ErreurService('slskd est coincé : la recherche ne finit jamais. Il faut redémarrer son conteneur.')
      let reponses = (await lis<ReponseSlskd[]>(`/searches/${id}/responses`, signal)) ?? []
      if (!reponses.length && s.responseCount) {
        await d.dort(1_500, signal)
        reponses = (await lis<ReponseSlskd[]>(`/searches/${id}/responses`, signal)) ?? []
      }
      return reponses
    } finally {
      await appel('DELETE', `/searches/${id}`, { delai: 5_000 }).then((r) => r.body?.cancel(), () => {})
    }
  }

  const route = (u: string, id: string) => `/transfers/downloads/${encodeURIComponent(u)}/${encodeURIComponent(id)}`
  /** Annule un transfert à nous (par son id). */
  const annule = (u: string, id: string) => appel('DELETE', `${route(u, id)}?remove=true`, { delai: 8_000 }).then((r) => void r.body?.cancel(), () => {})

  /** Le fichier sur l'hôte : slskd dit exactement où il l'a mis, dans ses événements. */
  async function localise(c: Candidat, id: string, signal?: AbortSignal): Promise<string> {
    const verifieChemin = async (p: string) => {
      const vrai = await dansRacine(d.racineHote, p)
      return vrai && (await stat(vrai)).size === c.taille ? vrai : null
    }
    for (let i = 0; i < 5; i++) {
      for (const e of (await lis<{ type: string; data: string }[]>('/events?limit=50', signal)) ?? []) {
        if (e.type !== 'DownloadFileComplete' || !e.data.includes(id)) continue
        const x = JSON.parse(e.data) as { localFilename: string; transfer: { id: string } }
        if (x.transfer?.id !== id || !x.localFilename.startsWith(`${d.racineConteneur}/`)) continue
        const p = await verifieChemin(d.racineHote + x.localFilename.slice(d.racineConteneur.length))
        if (p) return p
      }
      await d.dort(1_000, signal)
    }
    // Repli : le dernier dossier du partageur, comme le fait slskd par défaut.
    const [nom, dossier = ''] = c.fichier.split('\\').reverse()
    const p = await verifieChemin(`${d.racineHote}/${basename(dossier)}/${basename(nom)}`)
    if (p) return p
    throw new ErreurTransfert('Le fichier est arrivé, mais je ne le retrouve pas sur le disque.')
  }

  /** Télécharge un fichier et rend son chemin sur l'hôte. Lance ErreurTransfert s'il traîne ou échoue. */
  async function telecharge(
    c: Candidat,
    o: { signal: AbortSignal; /** attente permise dans la file du partageur (ms) */ patience: number; commence?: (id: string) => void; avance?: (a: Avancement) => void },
  ): Promise<string> {
    let r: Response
    for (let essai = 0; ; essai++) {
      r = await appel('POST', `/transfers/downloads/${encodeURIComponent(c.utilisateur)}`, { signal: o.signal, corps: [{ filename: c.fichier, size: c.taille }], delai: 60_000 })
      if (r.status !== 429 || essai >= 4) break
      void r.body?.cancel()
      await d.dort(2_000, o.signal)
    }
    if (!r.ok) {
      void r.body?.cancel()
      throw new ErreurTransfert(r.status === 500 ? 'Ce partageur n’est plus en ligne.' : `slskd refuse le téléchargement (${r.status}).`)
    }
    const rep = (await r.json()) as { enqueued?: Transfert[] }
    const id = rep.enqueued?.[0]?.id
    // Rien de neuf en file : soularr télécharge peut-être déjà ce fichier. On n'y touche pas.
    if (!id) throw new ErreurTransfert('Ce fichier est déjà en route pour quelqu’un d’autre.')
    o.commence?.(id)

    let fini = false
    try {
      const debut = d.now()
      let octets = 0, bouge = debut, parti = 0, manques = 0
      for (;;) {
        await d.dort(parti ? 1_000 : 2_000, o.signal)
        const t = await lis<Transfert>(route(c.utilisateur, id), o.signal)
        const ici = d.now()
        if (!t) {
          if (++manques > 5) throw new ErreurTransfert('slskd a perdu ce téléchargement.')
          continue
        }
        manques = 0
        if (t.state.startsWith('Completed')) {
          fini = true
          if (!t.state.includes('Succeeded')) throw new ErreurTransfert('Le partageur a coupé ou refusé.')
          o.avance?.({ progres: 1, enFile: false })
          return await localise(c, id, o.signal)
        }
        if (t.bytesTransferred > octets) {
          octets = t.bytesTransferred
          bouge = ici
          parti ||= ici
        }
        o.avance?.({ progres: c.taille ? Math.min(1, octets / c.taille) : 0, enFile: !parti, ...(t.placeInQueue ? { place: t.placeInQueue } : {}) })
        if (!parti && ici - debut > o.patience) throw new ErreurTransfert('Trop d’attente chez ce partageur.', true)
        if (parti && ici - bouge > 45_000) throw new ErreurTransfert('Le téléchargement ne bouge plus.')
        // Moins de 25 ko/s après une minute : une chanson prendrait plus de 20 minutes.
        if (parti && ici - parti > 60_000 && octets / ((ici - parti) / 1000) < 25_000) throw new ErreurTransfert('Ce partageur est trop lent.')
      }
    } finally {
      if (!fini) await annule(c.utilisateur, id)
    }
  }

  return { verifie, cherche, telecharge, annule }
}
export type Soulseek = ReturnType<typeof makeSoulseek>
