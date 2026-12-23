/** Une seule recherche : ce que l’utilisateur a d'abord, puis tout le reste, à télécharger. */
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Icon, navigate } from '@orbite/core'
import type { PisteCat, Recherche as TRecherche } from '../../types.ts'
import { lire, mmss, vers } from '../api.ts'
import { catAAjouter, useAjouterA } from './ajouter.tsx'
import { Effacer, useCalme, useGarde } from './Bibliotheque.tsx'
import { Defile } from './defile.tsx'
import { BoutonTel, useDemandes, useLireCat } from './demandes.tsx'
import { Erreur, Vide } from './etats.tsx'
import { Entete, Etagere, ficheAlbum, ficheAlbumCat, ficheArtiste, ficheArtisteCat } from './Grilles.tsx'
import { Icone, Lire } from './icones.tsx'
import { useMenu } from './menu.tsx'
import { Pistes } from './Pistes.tsx'
import { Pochette } from './Pochette.tsx'

/* ---------- Le mot cherché ---------- */

let voulu: string | null = null
const ecoute = new Set<() => void>()
/** Prépare la recherche avant d'ouvrir la page (ou la change si elle est ouverte). */
export function chercherMot(q: string) {
  voulu = q
  ecoute.forEach((f) => f())
}

const CLE = 'orbite:musique:recherches'
const anciennes = (): string[] => {
  try {
    const l: unknown = JSON.parse(localStorage.getItem(CLE) ?? '[]')
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string').slice(0, 8) : []
  } catch {
    return []
  }
}
function retenir(q: string) {
  try {
    localStorage.setItem(CLE, JSON.stringify([q, ...anciennes().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8)))
  } catch {
    /* stockage refusé : pas de recherches récentes, c'est tout */
  }
}

const reponses = new Map<string, TRecherche>()
export const oublierRecherche = () => (reponses.clear(), (voulu = null))

/** Les réponses en retard sont ignorées : seule la dernière question compte. */
function useRecherche(q: string) {
  const [s, setS] = useState<{ r?: TRecherche; erreur?: string; cherche: boolean }>(() => ({ r: reponses.get(q), cherche: false }))
  const [tour, setTour] = useState(0)
  useEffect(() => {
    if (q.length < 2) return setS({ cherche: false })
    const deja = reponses.get(q)
    if (deja) return setS({ r: deja, cherche: false })
    const stop = new AbortController()
    let vivant = true
    setS((x) => ({ r: x.r, cherche: true }))
    lire<TRecherche>(`chercher?q=${encodeURIComponent(q)}`, stop.signal).then(
      (r) => {
        if (!vivant) return
        // Un catalogue muet peut revenir : cette réponse-là n'est pas gardée.
        if (r.catalogue) reponses.set(q, r)
        if (reponses.size > 40) reponses.delete(reponses.keys().next().value!)
        setS({ r, cherche: false })
      },
      (e: Error) => vivant && setS((x) => ({ r: x.r, erreur: e.message, cherche: false })),
    )
    return () => {
      vivant = false
      stop.abort()
    }
  }, [q, tour])
  return { ...s, relire: () => setTour((n) => n + 1) }
}

/* ---------- La page ---------- */

const VUES = [['tout', 'Tout'], ['titres', 'Titres'], ['albums', 'Albums'], ['artistes', 'Artistes']] as const
type Vue = (typeof VUES)[number][0]

export function Recherche() {
  const [q, setQ] = useGarde<string>('recherche', '')
  const [vue, setVue] = useGarde<Vue>('recherche:vue', 'tout')
  const champ = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const f = () => {
      if (voulu === null) return
      setQ(voulu)
      setVue('tout')
      voulu = null
    }
    f()
    ecoute.add(f)
    return () => void ecoute.delete(f)
  }, [])
  useEffect(() => {
    // Sur téléphone, le clavier cacherait les recherches récentes : l’utilisateur touche le champ quand il veut.
    if (typeof matchMedia !== 'function' || !matchMedia('(pointer: coarse)').matches) champ.current?.focus()
  }, [])
  const c = useCalme(q.trim(), 280)
  const { r, erreur, cherche, relire } = useRecherche(c)
  useEffect(() => {
    if (!r || r.q !== c || c.length < 2) return
    const t = setTimeout(() => retenir(c), 1500)
    return () => clearTimeout(t)
  }, [r, c])

  const ici = r?.ici
  const cat = r?.catalogue
  const t = vue === 'tout' || vue === 'titres'
  const al = vue === 'tout' || vue === 'albums'
  const ar = vue === 'tout' || vue === 'artistes'
  const court = vue === 'tout' ? 5 : 100
  // Ce que l’utilisateur a déjà n'est pas offert une deuxième fois.
  const neuves = useMemo(() => cat?.pistes.filter((p) => !p.locale) ?? [], [cat])
  const pistesIci = useMemo(() => {
    const l = ici?.pistes ?? []
    const vus = new Set(l.map((p) => p.id))
    return [...l, ...(cat?.pistes.flatMap((p) => (p.locale && !vus.has(p.locale.id) && vus.add(p.locale.id) ? [p.locale] : [])) ?? [])]
  }, [ici, cat])
  const listeIci = useMemo(() => pistesIci.slice(0, court), [pistesIci, court])
  const aIci = (t && pistesIci.length) || (al && ici?.albums.length) || (ar && ici?.artistes.length)
  const aCat = (t && neuves.length) || (al && cat?.albums.length) || (ar && cat?.artistes.length)
  const recentes = anciennes()

  return (
    <>
      <header className="mu-haut mu-chercher">
        <label className="mu-filtre grand">
          <Icon name="search" />
          <span className="sr">Chercher une chanson, un album ou un artiste</span>
          <input ref={champ} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Une chanson, un album, un artiste" enterKeyHint="search" autoComplete="off" spellCheck={false} onKeyDown={(e) => {
            if (e.key === 'Escape' && q) (e.preventDefault(), setQ(''))
            if (e.key === 'Enter') e.currentTarget.blur()
          }} />
          <span className="mu-cherche-etat" role="status">{cherche ? 'Je cherche…' : ''}</span>
          {q && <Effacer faire={() => setQ('')} />}
        </label>
        {c.length > 1 && (
          <div className="mu-seg" role="group" aria-label="Montrer">
            {VUES.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={vue === k} onClick={() => setVue(k)}>
                {l}
              </button>
            ))}
          </div>
        )}
      </header>
      <div className="mu-corps">
        <Defile id="recherche" pret={!!r}>
          {c.length < 2 ? (
            <Vide dessin="recherche" titre="Cherche n’importe quoi">
              <p>Ta bibliothèque d’abord, puis tout le reste. Une chanson que tu n’as pas joue 30 secondes pendant qu’elle se télécharge.</p>
              {recentes.length > 0 && (
                <div className="mu-recentes" role="group" aria-label="Recherches récentes">
                  {recentes.map((x) => (
                    <button key={x} type="button" className="chip" onClick={() => setQ(x)}>
                      <Icon name="clock" />
                      {x}
                    </button>
                  ))}
                </div>
              )}
            </Vide>
          ) : erreur ? (
            <Erreur mot={erreur} relire={relire} />
          ) : !r ? (
            <AttenteRecherche />
          ) : (
            <div className={cherche ? 'mu-resultats vieux' : 'mu-resultats'} aria-busy={cherche}>
              <section className="mu-bande" aria-label="Dans ta bibliothèque">
                <h2 className="mu-bande-titre disp">Dans ta bibliothèque</h2>
                {t && listeIci.length > 0 && (
                  <section className="mu-section">
                    <Entete titre="Titres">
                      {pistesIci.length > listeIci.length && (
                        <button type="button" className="mu-lien" onClick={() => setVue('titres')}>
                          Les {pistesIci.length} titres
                        </button>
                      )}
                    </Entete>
                    <Pistes pistes={listeIci} source={{ type: 'liste', nom: `Recherche : ${c}` }} nom="Titres de ta bibliothèque" />
                  </section>
                )}
                {ar && <Etagere titre="Artistes" fiches={ici!.artistes.map(ficheArtiste)} />}
                {al && <Etagere titre="Albums" fiches={ici!.albums.map((x) => ficheAlbum(x))} />}
                {!aIci && <p className="mu-rien">Rien de « {c} » dans ta bibliothèque.</p>}
              </section>
              <section className="mu-bande cat" aria-label="À télécharger">
                <h2 className="mu-bande-titre disp">À télécharger</h2>
                {cat === null ? (
                  <Erreur mot="Le catalogue ne répond pas en ce moment. Ta bibliothèque marche quand même." relire={relire} />
                ) : (
                  <>
                    {t && neuves.length > 0 && (
                      <section className="mu-section">
                        <Entete titre="Titres">
                          {neuves.length > court && (
                            <button type="button" className="mu-lien" onClick={() => setVue('titres')}>
                              Les {neuves.length} titres
                            </button>
                          )}
                        </Entete>
                        <PistesCat pistes={neuves.slice(0, court)} />
                      </section>
                    )}
                    {ar && <Etagere titre="Artistes" fiches={cat!.artistes.map(ficheArtisteCat)} />}
                    {al && <Etagere titre="Albums" fiches={cat!.albums.map((x) => ficheAlbumCat(x))} />}
                    {!aCat && <p className="mu-rien">Rien de plus à télécharger pour « {c} ».</p>}
                  </>
                )}
              </section>
            </div>
          )}
        </Defile>
      </div>
    </>
  )
}

const AttenteRecherche = () => (
  <div className="mu-squelette" aria-busy="true" aria-label="Je cherche">
    {Array.from({ length: 6 }, (_, i) => (
      <div key={i} className="mu-ligne attente">
        <span className="mu-no" />
        <span className="mu-pochette mini" />
        <span className="mu-titre">
          <i style={{ width: `${48 - ((i * 11) % 20)}%` }} />
          <i style={{ width: '22%' }} />
        </span>
      </div>
    ))}
  </div>
)

/* ---------- Les titres du catalogue ---------- */

export function PistesCat({ pistes, numeros }: { pistes: PisteCat[]; numeros?: boolean }) {
  const { par } = useDemandes()
  const lireCat = useLireCat()
  const ajouter = useAjouterA()
  const { ouvrir } = useMenu()
  return (
    <ul className={numeros ? 'mu-cat nue' : 'mu-cat'}>
      {pistes.map((p, i) => {
        const d = par.get(p.cat)
        const menu = (e: MouseEvent) =>
          ouvrir(e, {
            titre: p.titre, sous: p.artiste, image: <Pochette nom={p.album || p.titre} url={p.image} taille={96} />,
            choix: [
              { nom: 'Ajouter à une playlist', icone: 'liste', faire: () => ajouter(catAAjouter(p, d?.etat === 'prete' ? d.piste : undefined)) },
              'trait',
              ...(numeros ? [] : [{ nom: 'Aller à l’album', icone: 'disque', faire: () => navigate(vers(`cat-album:${p.albumCat}`)) }]),
              { nom: 'Aller à l’artiste', icone: 'artiste', faire: () => navigate(vers(`cat-artiste:${p.artisteCat}`)) },
            ],
          })
        return (
          <li key={p.cat} onContextMenu={menu} className={p.locale ? 'mu-ligne-cat deja' : 'mu-ligne-cat'}>
            {numeros && <span className="mu-no">{p.no ?? i + 1}</span>}
            <button type="button" className="mu-cat-lire" aria-label={`Lire ${p.titre}`} title={p.locale ? 'Lire' : p.extrait ? 'Écouter 30 s et télécharger' : 'Télécharger'} onClick={() => lireCat(p, d)}>
              {!numeros && <Pochette nom={p.album || p.titre} url={p.image} classe="mini" />}
              <Lire />
            </button>
            <span className="mu-titre">
              <b title={p.titre}>{p.titre}</b>
              <span>
                <a href={vers(`cat-artiste:${p.artisteCat}`)}>{p.artiste}</a>
              </span>
            </span>
            {!numeros && (
              <a className="mu-alb" href={vers(`cat-album:${p.albumCat}`)}>
                {p.album}
              </a>
            )}
            <BoutonTel p={p} d={d} />
            <span className="mu-duree">{mmss(p.duree)}</span>
            <button type="button" className="mu-ic mu-plus" aria-haspopup="menu" aria-label={`Plus de choix pour ${p.titre}`} onClick={menu}>
              <Icone nom="points" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export const ouvrirRecherche = (q?: string) => {
  if (q !== undefined) chercherMot(q)
  navigate(vers('recherche'))
}
