/** Ce que l'assistant peut faire avec la musique. */
import { navigate, surMicro, trouver, type Assistant } from '@orbite/core'
import type { Album, Artiste, Page, PagePlaylist, Piste, Playlist } from '../types.ts'
import { agir, estAimee, lire, lireCache, playlistsOntChange, vers } from './api.ts'
import { aimer, bascule, jouer, melanger, precedent, radio, suivant } from './lecteur/index.ts'
import { lireEtat, preparerSon } from './lecteur/moteur.ts'
import { demanderPlaylist, poserDemande } from './pages/ia.tsx'

const cherche = <T,>(quoi: string, q: string) => lire<Page<T>>(`${quoi}?n=20&q=${encodeURIComponent(q)}`).then((p) => p.items)
const oui = (s?: string) => /^(oui|vrai|true|1)$/i.test(s ?? '')

async function laPlaylist(nom: string): Promise<Playlist> {
  const p = trouver(await lireCache<Playlist[]>('playlists'), (x) => x.nom, nom)
  if (!p) throw new Error(`Je ne trouve pas de playlist « ${nom} ».`)
  return p
}

async function joue(quoi: string, nom: string, hasard: boolean, artiste?: string): Promise<string> {
  if (quoi === 'tout') return await melanger({ type: 'tout' }), 'Je mélange toute ta musique.'
  if (quoi === 'aimees') return await melanger({ type: 'aimes' }), 'Je mélange tes chansons aimées.'
  if (!nom) throw new Error('Dis-moi quoi jouer.')
  if (quoi === 'playlist') {
    const p = await laPlaylist(nom)
    const source = { type: 'playlist', id: p.id, nom: p.nom } as const
    if (hasard) await melanger(source)
    else {
      const { pistes } = await lire<PagePlaylist>(`playlist/${encodeURIComponent(p.id)}`)
      if (!pistes.length) throw new Error(`La playlist « ${p.nom} » n’a encore aucune chanson prête.`)
      jouer(pistes, { source })
    }
    return `Je joue la playlist « ${p.nom} »${hasard ? ', mélangée' : ''}.`
  }
  if (quoi === 'album') {
    const l = await cherche<Album>('albums', nom)
    const a = trouver(l, (x) => x.titre, nom) ?? l[0]
    if (!a) throw new Error(`Je ne trouve pas l’album « ${nom} » dans ta musique.`)
    const source = { type: 'album', id: a.id, nom: a.titre } as const
    if (hasard) await melanger(source)
    else jouer((await lire<{ pistes: Piste[] }>(`album/${a.id}`)).pistes, { source })
    return `Je joue « ${a.titre} », de ${a.artiste}.`
  }
  if (quoi === 'artiste') {
    const l = await cherche<Artiste>('artistes', nom)
    const a = trouver(l, (x) => x.nom, nom) ?? l[0]
    if (!a) throw new Error(`Je ne trouve pas ${nom} dans ta musique.`)
    await melanger({ type: 'artiste', id: a.id, nom: a.nom })
    return `Je joue ${a.nom}.`
  }
  let l = await cherche<Piste>('titres', [nom, artiste].filter(Boolean).join(' '))
  if (!l.length && artiste) l = await cherche<Piste>('titres', nom)
  const deLui = artiste ? l.filter((x) => trouver([x], (y) => y.artiste, artiste)) : []
  const p = trouver(deLui.length ? deLui : l, (x) => x.titre, nom) ?? deLui[0] ?? l[0]
  if (!p) throw new Error(`Je ne trouve pas « ${nom} » dans ta musique.`)
  radio(p)
  return `Je joue « ${p.titre} », de ${p.artiste}, puis des chansons proches.`
}

const COMMANDES: Record<string, () => string | Promise<string>> = {
  pause: () => (lireEtat().enLecture && bascule(), 'Musique en pause.'),
  lecture: () => {
    const e = lireEtat()
    if (!e.piste && !e.extrait) throw new Error('Aucune chanson n’est prête. Dis-moi quoi jouer.')
    if (!e.enLecture) bascule()
    return 'La musique repart.'
  },
  suivante: () => (suivant(), 'Chanson suivante.'),
  precedente: () => (precedent(), 'Chanson précédente.'),
  aimer: async () => {
    const p = lireEtat().piste
    if (!p) throw new Error('Rien ne joue en ce moment.')
    if (!estAimee(p)) await aimer()
    return `« ${p.titre} » est dans tes chansons aimées.`
  },
}

// Le micro n'entendrait que la chanson : elle s'arrête pendant que l’utilisateur parle, puis reprend.
let arretee = false
surMicro((on) => {
  if (on && lireEtat().enLecture) {
    arretee = true
    bascule()
  } else if (!on && arretee) {
    arretee = false
    if (!lireEtat().enLecture) bascule()
  }
})

export const assistant: Assistant = {
  geste: preparerSon,
  mots: async () => (await lireCache<Playlist[]>('playlists')).map((p) => p.nom),
  contexte: async () => {
    const e = lireEtat()
    return {
      playlists: (await lireCache<Playlist[]>('playlists')).map((p) => p.nom),
      joue: e.piste && { titre: e.piste.titre, artiste: e.piste.artiste, album: e.piste.album, enLecture: e.enLecture },
    }
  },
  ordres: [
    {
      nom: 'musique_jouer',
      quoi: 'Jouer de la musique qu’il possède déjà.',
      champs: { quoi: 'playlist, album, artiste, chanson, aimees (ses chansons aimées) ou tout (toute sa musique)', nom: 'le nom dit par l’utilisateur (rien pour aimees et tout)', artiste: 'pour une chanson, l’artiste s’il est dit', melange: '« oui » s’il veut que ce soit mélangé' },
      faire: (c) => joue(c.quoi ?? 'chanson', c.nom ?? '', oui(c.melange), c.artiste),
    },
    {
      nom: 'musique_commande',
      quoi: 'Contrôler ce qui joue.',
      champs: { action: Object.keys(COMMANDES).join(', ') },
      faire: ({ action }) => {
        const f = COMMANDES[action]
        if (!f) throw new Error('Je ne connais pas cette commande de musique.')
        return f()
      },
    },
    {
      nom: 'musique_mettre_dans_playlist',
      quoi: 'Ajouter la chanson qui joue en ce moment à une playlist qui existe.',
      champs: { playlist: 'le nom de la playlist' },
      faire: async ({ playlist }) => {
        const piste = lireEtat().piste
        if (!piste) throw new Error('Rien ne joue en ce moment.')
        const p = await laPlaylist(playlist ?? '')
        await agir('playlistAjouter', { id: p.id, titres: [{ piste: piste.id }] })
        playlistsOntChange()
        return `« ${piste.titre} » est dans « ${p.nom} ».`
      },
    },
    {
      nom: 'musique_inventer_playlist',
      quoi: 'Préparer une nouvelle playlist selon une humeur, un style ou un moment. Rien n’est créé avant que l’utilisateur accepte.',
      champs: { demande: 'ce qu’il a envie d’entendre, dans ses mots' },
      ouvre: true,
      faire: ({ demande }) => {
        if (!demande) throw new Error('Dis-moi ce que tu veux entendre.')
        poserDemande({ texte: demande.slice(0, 300) })
        void demanderPlaylist()
        navigate(vers('demande'))
        return 'Je te prépare ça dans Musique.'
      },
    },
  ],
}
