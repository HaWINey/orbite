/** La page d'une playlist : la lire, et la modifier sur place (ordre, titres, nom). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmButton, Icon, navigate, useSessionTitle } from '@orbite/core'
import type { Demande, Piste, PisteCat, Recherche, Source } from '../../types.ts'
import { jouer } from '../lecteur/index.ts'
import { agir, lire, playlistsOntChange, vers } from '../api.ts'
import { Defile, ouvrirPage } from './defile.tsx'
import { BoutonTel, enRoute, useDemandes } from './demandes.tsx'
import { DansLeMemeEsprit } from './iaSuggestions.tsx'
import { Erreur, Squelette, Vide } from './etats.tsx'
import { Icone } from './icones.tsx'
import { useFaire, useMenu, type Choix } from './menu.tsx'
import { longueur, pl, simple } from './mots.ts'
import { choixOrdre, Fin, ListePistes, type Ordre, type Rangee } from './Pistes.tsx'
import { chercherMot } from './Recherche.tsx'
import { oublierPlaylist, usePlaylist } from './suivi.ts'
import { LireMelanger, Tete } from './Tete.tsx'

type Manque = { artiste: string; titre: string; cat?: number }

/** Même artiste, à l'écriture près. */
const memeArtiste = (a: string, b: string) => {
  const [x, y] = [simple(a), simple(b)]
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x))
}
/** Le catalogue a-t-il vraiment cette chanson, du même artiste ? Jamais une approximation. */
export const meilleur = (m: Manque, l: PisteCat[]): PisteCat | undefined => l.find((p) => simple(p.titre) === simple(m.titre) && memeArtiste(p.artiste, m.artiste))

/** Retrouve la demande de téléchargement d'un titre manquant : par son id, sinon par son nom. */
function useDemandeDe() {
  const { liste, par } = useDemandes()
  const noms = useMemo(() => {
    const m = new Map<string, Demande[]>()
    for (const d of par.values()) {
      const t = simple(d.cat.titre)
      m.set(t, [...(m.get(t) ?? []), d])
    }
    return m
  }, [par])
  return useCallback((m: Manque): Demande | undefined => (m.cat !== undefined && par.get(m.cat)) || (liste?.length ? noms.get(simple(m.titre))?.find((d) => memeArtiste(d.cat.artiste, m.artiste)) : undefined), [liste, par, noms])
}

export function PageDePlaylist({ id }: { id: string }) {
  const s = usePlaylist(id)
  const { vue: data, erreur, relire } = s
  const { dire, ouvrir } = useMenu()
  const faire = useFaire()
  const demandeDe = useDemandeDe()
  const [renomme, setRenomme] = useState(false)
  const nom = data?.playlist.nom
  const vraiId = data?.playlist.id ?? id
  useSessionTitle(nom)
  useEffect(() => setRenomme(false), [id])

  const source = useMemo<Source>(() => ({ type: 'playlist', id: vraiId, nom }), [vraiId, nom])
  const pistes = data?.pistes
  const rangees = data?.rangees
  const rangs = useMemo(() => {
    let i = 0
    return (rangees ?? []).map((r, n): Rangee => ('piste' in r ? { type: 'piste', p: r.piste, i: i++, no: n + 1, cle: r.cle } : { type: 'manquant', m: { ...r.manque, rang: n + 1 }, cle: r.cle }))
  }, [rangees])
  const onLire = useCallback((i: number) => pistes && jouer(pistes, { index: i, source }), [pistes, source])

  /** Un refus se dit en bas de l'écran ; la liste est déjà revenue en arrière. */
  const annuler = useCallback(() => faire(() => s.annuler(), 'C’est annulé'), [faire, s])
  const ordre = useMemo<Ordre>(
    () => ({
      total: () => s.vue?.rangees.length ?? 0,
      rang: s.rang,
      placer: (cle, rang) => {
        const p = s.placer(cle, rang)
        if (!p) return false
        // « Annuler » d'une modification plus vieille déferait celle-ci à la place.
        dire('')
        void faire(() => p)
        return true
      },
      retirer: (cle, titre) => {
        dire(`« ${titre} » retirée`, false, { nom: 'Annuler', faire: annuler })
        void faire(() => s.retirer([cle]))
      },
    }),
    [s, dire, faire, annuler],
  )

  if (!data) return <Defile id={`playlist:${id}`} pret={false}>{erreur ? <Erreur mot={erreur} relire={() => void relire()} /> : <Squelette />}</Defile>
  const p = data.playlist
  const manques = data.rangees.flatMap((r) => ('manque' in r ? [r.manque] : []))
  const route = manques.filter((m) => enRoute(demandeDe(m)?.etat ?? 'echec')).length
  const aDemander = manques.length - route

  const renommer = (v: string) => {
    setRenomme(false)
    const n = v.trim()
    if (n && n !== p.nom) (dire(''), void faire(() => s.renommer(n)))
  }
  const supprimer = () =>
    faire(async () => {
      const { corbeille } = await agir<{ corbeille: string }>('playlistSupprimer', { id: vraiId })
      oublierPlaylist(id)
      playlistsOntChange()
      ouvrirPage('playlists')
      dire(`« ${p.nom} » supprimée`, false, {
        nom: 'Annuler',
        faire: () =>
          faire(async () => {
            const r = await agir<{ id: string }>('playlistRestaurer', { corbeille })
            playlistsOntChange()
            navigate(vers(`playlist:${r.id}`))
          }, 'La revoilà'),
      })
    })
  const telecharger = () =>
    faire(async () => {
      const r = await agir<{ ajoutees: number; introuvables: number }>('playlistTelecharger', { id: vraiId })
      playlistsOntChange()
      const rates = r.introuvables ? `${pl(r.introuvables, 'introuvable')} pour l’instant` : ''
      dire(r.ajoutees ? `${pl(r.ajoutees, 'titre')} en route${rates && `, ${rates}`}` : rates || 'Tout est déjà en route')
    })
  const choix: Choix[] = [
    { nom: 'Renommer', icon: 'pen', faire: () => setRenomme(true) },
    { nom: 'Annuler la dernière modification', icon: 'undo', faire: () => (dire(''), annuler()) },
    'trait',
    { nom: 'Supprimer la playlist', icon: 'trash', faire: supprimer },
  ]
  return (
    <Defile id={`playlist:${id}`}>
      <Tete
        sorte="Playlist" nom={p.nom} image={p.image} parent="playlists"
        edition={renomme && <Renommer nom={p.nom} finir={renommer} annuler={() => setRenomme(false)} />}
        faits={
          <>
            <span>{[pl(data.pistes.length, 'titre'), data.pistes.length > 0 && longueur(somme(data.pistes)), manques.length > 0 && pl(manques.length, 'manquant'), route > 0 && `${route} en route`].filter(Boolean).join(' · ')}</span>
            {(p.sorte ?? (p.manifeste ? 'manifeste' : 'jellyfin')) === 'manifeste' && <small className="mu-finamp">À modifier ici plutôt que dans Finamp.</small>}
          </>
        }
      >
        <LireMelanger pistes={data.pistes} source={source} />
        <button type="button" className="btn mu-carre" aria-haspopup="menu" aria-label="Modifier la playlist" title="Modifier la playlist" onClick={(e) => ouvrir(e, { titre: p.nom, sous: pl(data.rangees.length, 'titre'), choix })}>
          <Icone nom="points" />
        </button>
        {aDemander > 0 && (
          <ConfirmButton
            ghost icon="down" yes="Oui, télécharger"
            confirm={`Télécharger ${aDemander > 1 ? `ces ${aDemander} titres, un à la fois` : 'ce titre'} ?`}
            onConfirm={telecharger}
          >
            {aDemander > 1 ? `Télécharger les ${aDemander} manquants` : 'Télécharger le manquant'}
          </ConfirmButton>
        )}
      </Tete>
      {erreur && <Erreur mot={erreur} relire={() => void relire()} />}
      {rangs.length ? (
        <>
          <ListePistes
            nom={`Titres de ${p.nom}`} total={rangs.length} at={(i) => rangs[i]} onLire={onLire} ordre={ordre}
            manquant={(m, cle, premier) => <LigneManquante m={m} cle={cle} premier={premier} d={demandeDe(m)} ordre={ordre} />}
          />
          <DansLeMemeEsprit key={vraiId} id={vraiId} nom={p.nom} native={p.sorte === 'jellyfin'} n={rangs.length} />
        </>
      ) : (
        <Vide dessin={p.nom} titre="Cette playlist est vide">
          <p>Dans le menu d’une chanson, choisis « Ajouter à une playlist » : elle se retrouve ici.</p>
          <a className="btn" href={vers('recherche')}>Chercher des chansons</a>
        </Vide>
      )}
    </Defile>
  )
}
const somme = (l: Piste[]) => l.reduce((t, p) => t + p.duree, 0)

/** Le titre de la page devient un champ : Entrée garde, Échap laisse comme avant, sortir du champ garde. */
function Renommer({ nom, finir, annuler }: { nom: string; finir: (v: string) => void; annuler: () => void }) {
  const [v, setV] = useState(nom)
  const ref = useRef<HTMLInputElement>(null)
  const fait = useRef(false)
  useEffect(() => ref.current?.select(), [])
  const une = (f: () => void) => {
    if (fait.current) return
    fait.current = true
    f()
  }
  return (
    <input
      ref={ref} autoFocus className="mu-renomme" aria-label="Nom de la playlist" value={v} maxLength={80} enterKeyHint="done" autoComplete="off" spellCheck={false}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => une(() => finir(v))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.preventDefault(), une(() => finir(v)))
        if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), une(annuler))
      }}
    />
  )
}

/** Ce qu'on a trouvé dans le catalogue pour un manquant : gardé, l'état du téléchargement suit la ligne. */
const trouves = new Map<string, PisteCat>()

function LigneManquante({ m, cle, premier, d, ordre }: { m: Manque & { rang: number }; cle: string; premier: boolean; d?: Demande; ordre: Ordre }) {
  const nom = `${m.artiste}|${m.titre}`
  const [p, setP] = useState(() => trouves.get(nom))
  const [cherche, setCherche] = useState(false)
  const { dire, ouvrir } = useMenu()
  const montre = d?.cat ?? p
  const telecharger = async () => {
    setCherche(true)
    try {
      let cat = m.cat
      if (cat === undefined) {
        const r = await lire<Recherche>(`chercher?q=${encodeURIComponent(`${m.artiste} ${m.titre}`)}`)
        if (!r.catalogue) throw new Error('Le catalogue ne répond pas. Réessaie dans un instant.')
        const x = meilleur(m, r.catalogue.pistes)
        if (!x) throw new Error('Pas trouvée telle quelle. Touche son nom pour chercher toi-même.')
        cat = x.cat
        trouves.set(nom, x)
        setP(x)
      }
      await agir('telecharger', { type: 'piste', cat })
    } catch (e) {
      dire((e as Error).message, true)
    } finally {
      setCherche(false)
    }
  }
  const chercher = () => chercherMot(`${m.artiste} ${m.titre}`)
  const menu = (e: React.MouseEvent) =>
    ouvrir(e, { titre: m.titre, sous: m.artiste, choix: [{ nom: 'La chercher moi-même', icon: 'search', faire: () => (chercher(), navigate(vers('recherche'))) }, ...choixOrdre(ordre, cle, m.titre)] })
  return (
    <div className="mu-ligne manquante" role="row" aria-label={`${m.titre}, ${m.artiste}, pas encore dans ta bibliothèque`} data-i={m.rang - 1} tabIndex={premier ? 0 : -1} onContextMenu={menu}>
      <span className="mu-no" role="gridcell">
        <span className="n">{m.rang}</span>
      </span>
      <span className="mu-pochette mini vide" aria-hidden="true" />
      <span className="mu-titre" role="gridcell">
        <b>
          <a href={vers('recherche')} onClick={chercher}>{m.titre}</a>
        </b>
        <span>
          <span>{m.artiste}</span>
        </span>
      </span>
      <span className="mu-manque" role="gridcell">
        {montre && (d || !cherche) ? (
          <BoutonTel p={montre} d={d} />
        ) : (
          <button type="button" className="mu-tel" disabled={cherche} aria-label={`Télécharger ${m.titre}`} onClick={() => void telecharger()}>
            <Icon name="down" />
            <span>{cherche ? 'Je cherche…' : 'Télécharger'}</span>
          </button>
        )}
      </span>
      <Fin titre={m.titre} menu={menu} />
    </div>
  )
}
