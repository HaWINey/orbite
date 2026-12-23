import { useEffect, useRef, useState } from 'react'
import { Btn, EmptyState, Icon, navigate, useAct, useTopic } from '@orbite/core'
import type { Accueil, Filtre, PageCategorie, Suivi, Titre, Verification } from '../server/types.ts'
import { Affiche, Rangee } from './Affiche.tsx'
import { Fiche } from './Fiche.tsx'
import { FichePersonne } from './Personne.tsx'
import { EnCours } from './Tele.tsx'
import { lire } from './lire.ts'
import { endroit, versCinema, versTitre } from './outils.ts'

const FILTRES: Array<[Filtre, string]> = [['tout', 'Tout'], ['film', 'Films'], ['serie', 'Séries']]
const dire = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function Pleine({ id }: { id: string }) {
  const act = useAct()
  const ici = endroit(id)
  // La fiche s'ouvre par-dessus la page d'où l'on vient.
  const dessus = ici.vue === 'titre' || ici.vue === 'personne'
  const [fond, setFond] = useState(dessus ? 'accueil' : id)
  useEffect(() => { if (!dessus) setFond(id) }, [id, dessus])
  const page = endroit(dessus ? fond : id)
  // Film, acteur, autre film… : le chemin parcouru, pour le bouton « Retour ».
  const [pile, setPile] = useState<string[]>([])
  useEffect(() => { setPile((p) => (!dessus ? [] : p.at(-1) === id ? p : p.at(-2) === id ? p.slice(0, -1) : [...p, id])) }, [id, dessus])
  const avant = pile.at(-1) === id ? pile.at(-2) : undefined
  const fermer = () => { setSurprise(null); navigate(versCinema(fond || 'accueil')) }
  const retour = avant ? () => navigate(versCinema(avant)) : undefined
  const [filtre, setFiltre] = useState<Filtre>('tout')
  const [q, setQ] = useState('')
  const [surprise, setSurprise] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [occupe, setOccupe] = useState(false)
  const a = useTopic<Accueil>(`cinema:accueil:${filtre}`)

  const surprends = async (sauf?: string) => {
    setErr('')
    try {
      const t = await act<Titre>('cinema', 'surprise', { filtre, sauf })
      setSurprise(t.cle)
      navigate(versTitre(t))
    } catch (e) { setErr(dire(e)) }
  }
  const rebrasser = async () => {
    setErr(''); setOccupe(true)
    try { await act('cinema', 'rebrasser') } catch (e) { setErr(dire(e)) } finally { setOccupe(false) }
  }
  const categories = a?.etat === 'ok' ? a.categories : []

  return (
    <div className="cine">
      <div className="cine-outils">
        <label className="cine-cherche"><Icon name="search" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Un film, une série…" aria-label="Chercher un film ou une série" /></label>
        <div className="cine-seg" role="group" aria-label="Montrer">
          {FILTRES.map(([f, nom]) => <button key={f} type="button" aria-pressed={filtre === f} onClick={() => setFiltre(f)}>{nom}</button>)}
        </div>
        <Btn icon="star" onClick={() => void surprends()}>Surprends-moi</Btn>
        <Btn icon="restart" disabled={occupe} onClick={rebrasser}>Rebrasser</Btn>
      </div>
      {err && <p className="cine-mot acterr" role="alert">{err}</p>}
      {categories.length > 0 && !q.trim() && (
        <nav className="cine-cats" aria-label="Catégories">
          {page.vue === 'cat' && <button type="button" onClick={() => navigate(versCinema())}><Icon name="back" /> Suggestions</button>}
          {categories.map((c) => <button key={c.id} type="button" aria-current={page.vue === 'cat' && page.id === c.id ? 'page' : undefined} onClick={() => navigate(versCinema(`cat/${c.id}`))}>{c.nom} <small>{c.nb}</small></button>)}
        </nav>
      )}
      <EnCours />
      <Demandes />
      {q.trim() ? <Recherche q={q} filtre={filtre} /> : page.vue === 'cat' ? <Categorie id={page.id} filtre={filtre} tirage={a?.etat === 'ok' ? a.tirage : 0} /> : <Suggestions a={a} />}
      {ici.vue === 'titre' && (
        <Fiche cle={ici.cle} onFermer={fermer} onRetour={retour} onAutre={surprise === ici.cle ? () => void surprends(ici.cle) : undefined} />
      )}
      {ici.vue === 'personne' && <FichePersonne id={ici.id} onFermer={fermer} onRetour={retour} />}
    </div>
  )
}

function Suggestions({ a }: { a?: Accueil }) {
  if (!a) return <EmptyState icon="film">Je fouille dans tes films…</EmptyState>
  if (a.etat === 'sans-cle') return <EmptyState icon="alert">Il manque les clés de Plex et de Seerr dans la configuration d’Orbite.</EmptyState>
  if (a.etat === 'erreur') return <EmptyState icon="alert">{a.message}</EmptyState>
  return (
    <>
      {a.note && <p className="cine-mot">{a.note}</p>}
      {a.reprendre.length > 0 && <Rangee nom="Continuer" titres={a.reprendre} />}
      {a.rayons.map((r) => (
        <Rangee
          key={`${a.tirage}-${r.id}`} nom={r.nom} titres={r.titres}
          raison={r.ou === 'decouvrir' ? ['à découvrir', r.raison].filter(Boolean).join(' · ') : r.raison}
          onTout={r.theme ? () => navigate(versCinema(`cat/${r.theme}`)) : undefined}
        />
      ))}
      {a.cherche && <p className="cine-mot" role="status">Je cherche des nouveautés à découvrir…</p>}
    </>
  )
}

function Categorie({ id, filtre, tirage }: { id: string; filtre: Filtre; tirage: number }) {
  const [p, setP] = useState<PageCategorie | null>(null)
  const [err, setErr] = useState('')
  const [tour, setTour] = useState(0)
  const [montre, setMontre] = useState(48)
  useEffect(() => {
    let la = true
    setErr(''); setMontre(48)
    setP((x) => (x?.id === id ? x : null))
    lire<PageCategorie>('categorie', { id, filtre, tour }).then((x) => la && setP(x), (e) => la && setErr(dire(e)))
    return () => { la = false }
  }, [id, filtre, tour, tirage])
  if (err) return <EmptyState icon="alert">{err}</EmptyState>
  if (!p) return <EmptyState icon="film">Je remplis la tablette…</EmptyState>
  return (
    <>
      <div className="cine-titre"><h3>{p.nom}</h3><Btn ghost icon="restart" onClick={() => setTour(tour + 1)}>D’autres idées</Btn></div>
      {p.decouvrir.length > 0 && <Rangee nom="À télécharger" titres={p.decouvrir} />}
      <section className="cine-rangee" aria-label="Chez toi">
        <header><h4>Chez toi</h4><span>{p.chezToi.length}</span></header>
        {p.chezToi.length ? <div className="cine-grille">{p.chezToi.slice(0, montre).map((t) => <Affiche key={t.cle} t={t} />)}</div> : <p className="cine-mot">Rien dans Plex pour cette catégorie.</p>}
        {p.chezToi.length > montre && <Btn onClick={() => setMontre(montre + 48)}>En voir plus</Btn>}
      </section>
    </>
  )
}

function Recherche({ q, filtre }: { q: string; filtre: Filtre }) {
  const [l, setL] = useState<Titre[] | null>(null)
  const [err, setErr] = useState('')
  const no = useRef(0)
  useEffect(() => {
    const moi = ++no.current
    const t = setTimeout(() => {
      lire<Titre[]>('chercher', { q }).then((x) => { if (moi === no.current) { setErr(''); setL(x) } }, (e) => moi === no.current && setErr(dire(e)))
    }, 300)
    return () => clearTimeout(t)
  }, [q])
  const bons = (l ?? []).filter((t) => filtre === 'tout' || t.sorte === filtre)
  if (err) return <EmptyState icon="alert">{err}</EmptyState>
  if (!l) return <EmptyState icon="search">Je cherche…</EmptyState>
  if (!bons.length) return <EmptyState icon="search">Rien trouvé pour « {q.trim()} ».</EmptyState>
  return (
    <>
      {[true, false].map((la) => {
        const x = bons.filter((t) => t.chezToi === la)
        return x.length > 0 && (
          <section key={String(la)} className="cine-rangee" aria-label={la ? 'Chez toi' : 'À télécharger'}>
            <header><h4>{la ? 'Chez toi' : 'À télécharger'}</h4></header>
            <div className="cine-grille">{x.map((t) => <Affiche key={t.cle} t={t} />)}</div>
          </section>
        )
      })}
    </>
  )
}

const MOTS: Record<Suivi['etat'], string> = { cherche: 'je cherche', 'pas-sorti': 'pas encore sorti', telecharge: 'en téléchargement', bloque: 'bloqué', pret: 'prêt à regarder' }

const n = (x: number, un: string, des: string) => (x ? `${x} ${x > 1 ? des : un}` : '')
export function bilan(v: Verification): string {
  const fait = [n(v.importes, 'fichier rangé dans Plex', 'fichiers rangés dans Plex'), n(v.remplaces, 'mauvais fichier jeté, je cherche une autre version', 'mauvais fichiers jetés, je cherche d’autres versions'), n(v.relances, 'autre version cherchée de nouveau', 'autres versions cherchées de nouveau'), n(v.pasSortis, 'faux jeté, l’épisode ou le film n’est pas encore sorti', 'faux jetés, ces titres ne sont pas encore sortis'), n(v.retires, 'fichier inutile retiré', 'fichiers inutiles retirés')].filter(Boolean)
  if (!fait.length && !v.restes.length) return 'Rien à régler : tout avance.'
  return [fait.length ? `Fait : ${fait.join(' ; ')}.` : '', v.remplaces + v.relances ? 'Ça prend quelques minutes, tu peux fermer la page.' : '', ...v.restes.slice(0, 3).map((r) => `À voir : ${r.titre} (${r.raison})`), v.restes.length > 3 ? `Et ${v.restes.length - 3} autres à voir.` : ''].filter(Boolean).join(' ')
}

function Demandes() {
  const act = useAct()
  const l = useTopic<Suivi[]>('cinema:suivi') ?? []
  const [tout, setTout] = useState(false)
  const [occupe, setOccupe] = useState<string | null>(null)
  const [mot, setMot] = useState<{ texte: string; rate?: boolean } | null>(null)
  const verifier = async (cle?: string) => {
    setOccupe(cle ?? 'tout'); setMot(null)
    try {
      setMot({ texte: bilan(await act<Verification>('cinema', 'verifier', cle ? { cle } : {})) })
    } catch (e) { setMot({ texte: dire(e), rate: true }) } finally { setOccupe(null) }
  }
  if (!l.length && !mot) return null
  const ordre: Array<Suivi['etat']> = ['pret', 'telecharge', 'bloque', 'cherche', 'pas-sorti']
  const tri = [...l].sort((a, b) => ordre.indexOf(a.etat) - ordre.indexOf(b.etat))
  // Ce que l’utilisateur a demandé ici se voit toujours ; la vieille file de Radarr et Sonarr se déplie.
  const miens = tri.filter((s) => s.mien)
  const autres = tri.filter((s) => !s.mien)
  const bloques = l.filter((s) => s.etat === 'bloque').length
  return (
    <section className="cine-demandes" aria-label="Téléchargements">
      <header>
        <h4>Téléchargements</h4>
        {autres.length > 0 && <button type="button" className="plink" aria-expanded={tout} onClick={() => setTout(!tout)}>{tout ? 'Réduire' : `${autres.length} ${miens.length ? 'autres ' : ''}dans la file`}</button>}
      </header>
      {bloques > 0 && (
        <div className="cine-bloques">
          <span>{bloques > 1 ? `${bloques} titres bloqués` : '1 titre bloqué'}</span>
          <Btn icon="check" disabled={!!occupe} onClick={() => void verifier()}>{occupe === 'tout' ? 'Je vérifie…' : 'Tout vérifier'}</Btn>
        </div>
      )}
      {mot && <p className={mot.rate ? 'cine-mot acterr' : 'cine-mot'} role="status">{mot.texte}</p>}
      {[...miens, ...(tout ? autres : [])].map((s) => (
        <div key={s.cle} className="cine-ligne">
          <button type="button" className="cine-demande" onClick={() => navigate(versTitre(s))}>
            <b>{s.titre}</b>
            <small>{[MOTS[s.etat], s.etat === 'telecharge' && s.part !== undefined && `${Math.round(s.part * 100)} %`, s.detail].filter(Boolean).join(' · ')}</small>
            {s.etat === 'telecharge' && s.part !== undefined && <span className="cine-avance"><i style={{ width: `${Math.round(s.part * 100)}%` }} /></span>}
          </button>
          {s.etat === 'bloque' && <Btn ghost disabled={!!occupe} onClick={() => void verifier(s.cle)}><span className="sr">{s.titre} : </span>{occupe === s.cle ? 'Je vérifie…' : 'Vérifier'}</Btn>}
        </div>
      ))}
    </section>
  )
}
