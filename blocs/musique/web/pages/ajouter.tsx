/** « Ajouter à une playlist » et « Nouvelle playlist » : les deux fenêtres, ouvertes de partout dans le bloc. */
import { useCallback, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Icon, navigate } from '@orbite/core'
import type { AlbumCat, ApercuImport, PagePlaylist, Piste, PisteCat, Playlist, Titre } from '../../types.ts'
import { agir, enCache, playlistsOntChange, poster, useLire, useTourPlaylists, vers } from '../api.ts'
import { Erreur } from './etats.tsx'
import { Fenetre } from './Fenetre.tsx'
import { Icone } from './icones.tsx'
import { useMenu } from './menu.tsx'
import { pl } from './mots.ts'
import { Pochette } from './Pochette.tsx'
import { playlistDe } from './suivi.ts'

/** Ce qu'on ajoute : un titre, un album, une chanson du catalogue. */
export type AAjouter = { nom: string; image?: ReactNode; titres: Titre[]; /** Combien ne sont pas encore dans la bibliothèque. */ aTelecharger: number }

export const pisteAAjouter = (p: Piste): AAjouter => ({ nom: p.titre, image: <Pochette nom={p.album ?? p.titre} image={p.image} taille={96} />, titres: [{ piste: p.id }], aTelecharger: 0 })
export const catAAjouter = (p: PisteCat, prete?: Piste): AAjouter => {
  const ici = p.locale ?? prete
  return ici ? pisteAAjouter(ici) : { nom: p.titre, image: <Pochette nom={p.album || p.titre} url={p.image} taille={96} />, titres: [{ cat: p.cat }], aTelecharger: 1 }
}
export const albumCatAAjouter = (a: AlbumCat, pistes: PisteCat[]): AAjouter => ({
  nom: a.titre, image: <Pochette nom={a.titre} url={a.image} taille={96} />,
  titres: pistes.map((p) => (p.locale ? { piste: p.locale.id } : { cat: p.cat })), aTelecharger: pistes.filter((p) => !p.locale).length,
})

export function useAjouterA() {
  const { montrer } = useMenu()
  return useCallback((a: AAjouter) => montrer((fermer) => <Ajouter a={a} fermer={fermer} />), [montrer])
}
export function useNouvellePlaylist() {
  const { montrer } = useMenu()
  return useCallback(() => montrer((fermer) => <Nouvelle fermer={fermer} />), [montrer])
}

/* ---------- Choisir une playlist ---------- */

const CLE = 'orbite:musique:derniere-playlist'
const derniere = () => {
  try {
    return localStorage.getItem(CLE)
  } catch {
    return null
  }
}
const retenir = (id: string) => {
  try {
    localStorage.setItem(CLE, id)
  } catch {
    /* elle ne sera pas en tête la prochaine fois, c'est tout */
  }
}

const sansAccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Vrai si une playlist déjà lue contient tout ce qu'on ajoute. Pas encore lue : le serveur le dira. */
function yEst(id: string, titres: Titre[]): boolean {
  const p = playlistDe(id).vue ?? enCache<PagePlaylist>(`playlist/${id}`)
  if (!p) return false
  const la = new Set(p.pistes.map((x) => x.id))
  return titres.length > 0 && titres.every((t) => 'piste' in t && la.has(t.piste))
}

/** Ce que le serveur a fait ; `introuvables` : ni ici ni au catalogue (il ne le dit pas toujours). */
type Ajoutes = { ajoutes: number; deja: number; introuvables?: number }
function motAjout(a: AAjouter, p: Playlist, r: Ajoutes): string {
  const seul = a.titres.length === 1
  if (!r.ajoutes && !r.deja) throw new Error(seul ? 'Introuvable : elle n’a pas été ajoutée.' : 'Aucun de ces titres n’a été trouvé.')
  if (!r.ajoutes) return seul ? `Déjà dans « ${p.nom} »` : `Tout est déjà dans « ${p.nom} »`
  if (seul) return a.aTelecharger ? (p.sorte === 'jellyfin' ? `Elle entre dans « ${p.nom} » dès qu’elle est prête` : `Ajoutée à « ${p.nom} », elle se télécharge`) : `Ajoutée à « ${p.nom} »`
  return `${pl(r.ajoutes, 'titre')} ${r.ajoutes > 1 ? 'ajoutés' : 'ajouté'} à « ${p.nom} »${r.deja ? `, ${r.deja} déjà là` : ''}${r.introuvables ? `, ${pl(r.introuvables, 'introuvable')}` : ''}`
}

const noteTelecharge = (a: AAjouter) =>
  a.titres.length === 1 ? 'Tu ne l’as pas encore : elle se télécharge en même temps.' : `${pl(a.aTelecharger, 'titre')} à télécharger : ${a.aTelecharger > 1 ? 'ils partent' : 'il part'} en même temps.`

function Ajouter({ a, fermer }: { a: AAjouter; fermer: () => void }) {
  const { data, erreur, relire } = useLire<Playlist[]>('playlists', useTourPlaylists())
  const { dire } = useMenu()
  const [q, setQ] = useState('')
  const [envoi, setEnvoi] = useState<string | null>(null)
  const [rate, setRate] = useState('')
  const [nouvelle, setNouvelle] = useState(false)
  const [tete] = useState(derniere)
  if (nouvelle) return <Nouvelle avec={a} fermer={fermer} />

  const m = sansAccent(q.trim())
  const l = data?.filter((p) => !m || sansAccent(p.nom).includes(m)).sort((x, y) => Number(y.id === tete) - Number(x.id === tete))
  const choisir = async (p: Playlist) => {
    if (envoi) return
    setEnvoi(p.id)
    setRate('')
    try {
      const r = await agir<Ajoutes>('playlistAjouter', { id: p.id, titres: a.titres, telecharger: a.aTelecharger > 0 })
      const mot = motAjout(a, p, r)
      retenir(p.id)
      playlistsOntChange()
      fermer()
      dire(mot)
    } catch (e) {
      setRate((e as Error).message)
      setEnvoi(null)
    }
  }
  return (
    <Fenetre titre="Ajouter à une playlist" sous={a.nom} image={a.image} fermer={fermer}>
      {a.aTelecharger > 0 && (
        <p className="mu-note">
          <Icon name="down" />
          {noteTelecharge(a)}
        </p>
      )}
      <div className="mu-choix-haut">
        {(data?.length ?? 0) > 6 && (
          <label className="mu-filtre">
            <Icon name="search" />
            <span className="sr">Filtrer les playlists</span>
            <input
              type="search" data-focus="" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer" enterKeyHint="go" autoComplete="off" spellCheck={false}
              onKeyDown={(e) => {
                // Entrée choisit seulement quand il ne reste qu'une réponse.
                if (e.key === 'Enter' && m && l?.length === 1) (e.preventDefault(), void choisir(l[0]))
              }}
            />
          </label>
        )}
        <button type="button" className="btn" onClick={() => setNouvelle(true)}>
          <Icon name="plus" />
          Nouvelle playlist
        </button>
      </div>
      {rate && <p className="mu-rate" role="alert">{rate}</p>}
      {erreur && !data && <Erreur mot={erreur} relire={relire} />}
      {l && !l.length && <p className="mu-rien">{m ? `Aucune playlist « ${q.trim()} ».` : 'Tu n’as pas encore de playlist.'}</p>}
      <ul className="mu-choix" aria-busy={!data && !erreur}>
        {l?.map((p) => {
          const deja = yEst(p.id, a.titres)
          return (
            <li key={p.id}>
              <button type="button" disabled={!!envoi || deja} onClick={() => void choisir(p)}>
                <Pochette nom={p.nom} image={p.image} taille={96} classe="mini" />
                <span>
                  <b>{p.nom}</b>
                  <small>{pl(p.pistes + (p.manquants ?? 0), 'titre')}</small>
                </span>
                {deja ? (
                  <em>
                    <Icon name="check" />
                    Déjà dedans
                  </em>
                ) : envoi === p.id ? (
                  <em>J’ajoute…</em>
                ) : (
                  <Icon name="plus" />
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </Fenetre>
  )
}

/* ---------- Nouvelle playlist ---------- */

const MAX_LIGNES = 500
/** Ce qui est collé : un lien, ou une chanson par ligne. */
export function lireColle(s: string): { lien: string } | { texte: string } | null {
  const t = s.trim()
  if (!t) return null
  return /^(?:https?:\/\/|spotify:)\S+$/i.test(t) ? { lien: t } : { texte: t }
}

function Nouvelle({ avec, fermer }: { avec?: AAjouter; fermer: () => void }) {
  const { dire } = useMenu()
  const [nom, setNom] = useState('')
  const [colle, setColle] = useState('')
  const [apercu, setApercu] = useState<ApercuImport | null>(null)
  const [occupe, setOccupe] = useState<'' | 'apercu' | 'creer'>('')
  const [rate, setRate] = useState('')
  const champ = useRef<HTMLInputElement>(null)
  const source = lireColle(colle)

  const ici = apercu?.titres.filter((t) => t.ici).length ?? 0
  const cat = apercu?.titres.filter((t) => !t.ici && t.cat).length ?? 0
  const introuvables = (apercu?.titres.length ?? 0) - ici - cat

  const voir = async () => {
    if (!source) return
    if ('texte' in source && source.texte.split('\n').filter((x) => x.trim()).length > MAX_LIGNES) return setRate(`${MAX_LIGNES} chansons au plus à la fois. Fais-en deux playlists.`)
    setOccupe('apercu')
    setRate('')
    try {
      const a = await poster<ApercuImport>('playlists/apercu', source)
      if (!a.titres.length) throw new Error('Je n’ai trouvé aucune chanson là-dedans.')
      setApercu(a)
      if (!nom.trim() && a.nom) setNom(a.nom)
    } catch (e) {
      setRate((e as Error).message)
    } finally {
      setOccupe('')
    }
  }
  const creer = async (telecharger: boolean) => {
    const n = nom.trim()
    if (!n) {
      setRate('Donne-lui un nom.')
      return champ.current?.focus()
    }
    const titres: Titre[] | undefined = avec?.titres ?? apercu?.titres.map((t) => (t.ici ? { piste: t.ici.id } : t.cat ? { cat: t.cat.cat } : { artiste: t.artiste, titre: t.titre }))
    setOccupe('creer')
    setRate('')
    try {
      const r = await agir<{ id: string }>('playlistCreer', { nom: n, ...(titres ? { titres, telecharger } : {}), ...(source && 'lien' in source ? { source: source.lien } : {}) })
      retenir(r.id)
      playlistsOntChange()
      fermer()
      if (!avec) navigate(vers(`playlist:${r.id}`))
      dire(avec ? `« ${n} » créée avec ${avec.nom}` : telecharger && cat ? `Playlist créée, ${pl(cat, 'titre')} en route` : 'Playlist créée')
    } catch (e) {
      setRate((e as Error).message)
      setOccupe('')
    }
  }
  const envoyer = (e: FormEvent) => {
    e.preventDefault()
    if (occupe) return
    if (avec) void creer(avec.aTelecharger > 0)
    else if (source && !apercu) void voir()
    // Avec un aperçu, Entrée ne lance jamais des téléchargements : il faut toucher le bouton qui dit combien.
    else if (!apercu || !cat) void creer(false)
  }

  const pied = apercu ? (
    <>
      <button type="button" className="btn ghost" disabled={!!occupe} onClick={() => (setApercu(null), setRate(''))}>
        Retour
      </button>
      {cat > 0 && (
        <button type="button" className="btn" disabled={!!occupe} onClick={() => void creer(false)}>
          Créer sans télécharger
        </button>
      )}
      <button type="button" className="btn mu-fort" disabled={!!occupe} onClick={() => void creer(cat > 0)}>
        {cat > 0 && <Icon name="down" />}
        {occupe === 'creer' ? 'Je crée…' : cat > 0 ? `Créer et télécharger ${pl(cat, 'titre')}` : 'Créer la playlist'}
      </button>
    </>
  ) : (
    <>
      <button type="button" className="btn ghost" onClick={fermer}>Annuler</button>
      <button type="submit" form="mu-nouvelle" className="btn mu-fort" disabled={!!occupe}>
        {occupe === 'apercu' ? 'Je regarde…' : occupe === 'creer' ? 'Je crée…' : source && !avec ? 'Voir l’aperçu' : 'Créer'}
      </button>
    </>
  )
  return (
    <Fenetre titre="Nouvelle playlist" sous={avec ? `avec ${avec.nom}` : undefined} image={avec?.image} fermer={fermer} pied={pied}>
      <form id="mu-nouvelle" className="mu-form" onSubmit={envoyer}>
        <label>
          <span>Nom</span>
          <input ref={champ} data-focus="" data-focus-tactile="" value={nom} maxLength={80} onChange={(e) => setNom(e.target.value)} placeholder="Route de nuit" enterKeyHint="done" autoComplete="off" />
        </label>
        {avec && avec.aTelecharger > 0 && (
          <p className="mu-note">
            <Icon name="down" />
            {noteTelecharge(avec)}
          </p>
        )}
        {!avec && !apercu && (
          <label>
            <span>Remplir avec une liste (si tu veux)</span>
            <textarea rows={6} value={colle} onChange={(e) => (setColle(e.target.value), setRate(''))} placeholder={'Un lien de playlist Spotify\nou une chanson par ligne :\nArtiste - Titre'} spellCheck={false} />
          </label>
        )}
        {rate && <p className="mu-rate" role="alert">{rate}</p>}
      </form>
      {apercu && (
        <section aria-label="Aperçu">
          <ul className="mu-bilan" role="status">
            <li><b>{ici}</b> déjà là</li>
            <li><b>{cat}</b> à télécharger</li>
            <li><b>{introuvables}</b> {introuvables > 1 ? 'introuvables' : 'introuvable'}</li>
          </ul>
          {apercu.tronque && <p className="mu-note"><Icon name="alert" />Spotify n’a pas tout donné : seulement les {apercu.titres.length} premiers titres.</p>}
          {introuvables > 0 && <p className="mu-note">Les introuvables gardent leur place dans la playlist, en gris.</p>}
          <ol className="mu-apercu">
            {apercu.titres.map((t, i) => (
              <li key={i} className={t.ici ? undefined : t.cat ? 'cat' : 'rien'}>
                <span>
                  <b>{t.titre}</b>
                  <small>{t.artiste}</small>
                </span>
                <em>{t.ici ? 'Déjà là' : t.cat ? 'À télécharger' : 'Introuvable'}</em>
              </li>
            ))}
          </ol>
        </section>
      )}
    </Fenetre>
  )
}

/** Le bouton « Ajouter à une playlist » d'un en-tête d'album. */
export function BoutonAjouter({ a }: { a: () => AAjouter }) {
  const ajouter = useAjouterA()
  return (
    <button type="button" className="btn ghost" onClick={() => ajouter(a())}>
      <Icone nom="liste" />
      Ajouter à une playlist
    </button>
  )
}
