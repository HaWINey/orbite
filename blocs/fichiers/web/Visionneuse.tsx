/** Voir un fichier sans quitter le dossier : flèches ou glissement pour passer au suivant. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Btn, EmptyState, Icon, getLink } from '@orbite/core'
import { Markdown, highlight } from '@orbite/core/Markdown.tsx'
import { extDe, joindre, type Entree, type Version } from '../server/types.ts'
import { Bureau, moment, Versions, type EtatDoc, type Quitter } from './Bureau.tsx'
import { brut, lire, poids, quand, telecharger, vignette } from './api.ts'
import { Fenetre } from './Fenetre.tsx'

const TEXTE_MAX = 1024 * 1024

function Rate({ children }: { children: ReactNode }) {
  return (
    <div className="fi-rate">
      <EmptyState icon="file">{children}</EmptyState>
    </div>
  )
}

function Photo({ chemin, e }: { chemin: string; e: Entree }) {
  const direct = ['gif', 'svg'].includes(extDe(e.nom))
  const [etat, setEtat] = useState<'charge' | 'ok' | 'rate'>('charge')
  const [gros, setGros] = useState(false)
  if (etat === 'rate') return <Rate>Pas d’aperçu pour cette image. Télécharge-la pour l’ouvrir.</Rate>
  return (
    <div className={`fi-photo${gros ? ' gros' : ''}`}>
      {etat === 'charge' && (
        <span className="fi-attente" role="status">
          {e.genre === 'raw' ? 'Lecture du RAW…' : 'Chargement…'}
        </span>
      )}
      <img src={direct ? brut(chemin) : vignette(chemin, 2048, e.mtime)} alt={e.nom} draggable={false} onLoad={() => setEtat('ok')} onError={() => setEtat('rate')} onClick={() => setGros(!gros)} />
    </div>
  )
}

/** Champs d'un CSV : virgule, point-virgule ou tabulation, guillemets compris. */
export function lireCsv(t: string, max = 500): string[][] {
  const tete = t.slice(0, t.indexOf('\n') >>> 0)
  const sep = ['\t', ';', ','].sort((a, b) => tete.split(b).length - tete.split(a).length)[0]
  const rangs: string[][] = [[]]
  let champ = ''
  let cite = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (cite) {
      if (c !== '"') champ += c
      else if (t[i + 1] === '"') champ += t[++i]
      else cite = false
    } else if (c === '"') cite = true
    else if (c === sep) rangs.at(-1)!.push(champ), (champ = '')
    else if (c === '\n') {
      rangs.at(-1)!.push(champ)
      champ = ''
      if (rangs.length >= max) return rangs
      rangs.push([])
    } else if (c !== '\r') champ += c
  }
  if (champ || rangs.at(-1)!.length) rangs.at(-1)!.push(champ)
  else rangs.pop()
  return rangs
}

function Texte({ chemin, e }: { chemin: string; e: Entree }) {
  const [t, setT] = useState<string | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    const stop = new AbortController()
    fetch(brut(chemin), { signal: stop.signal, headers: e.taille > TEXTE_MAX ? { Range: `bytes=0-${TEXTE_MAX - 1}` } : {} })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error())))
      .then(setT)
      .catch(() => !stop.signal.aborted && setErr(true))
    return () => stop.abort()
  }, [chemin, e.taille])
  if (err) return <Rate>Impossible de lire ce fichier.</Rate>
  if (t === null) return <span className="fi-attente">Chargement…</span>
  const coupe = e.taille > TEXTE_MAX && <p className="fi-coupe">Fichier long : seulement le début est montré. Télécharge-le pour tout voir.</p>
  if (e.genre === 'markdown') {
    return (
      <div className="fi-page cl-md">
        {coupe}
        <Markdown text={t} />
      </div>
    )
  }
  if (e.genre === 'csv') {
    const [tete = [], ...rangs] = lireCsv(t)
    return (
      <div className="fi-table">
        {coupe}
        <table>
          <thead>
            <tr>{tete.map((c, i) => <th key={i}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {rangs.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
        {rangs.length >= 499 && <p className="fi-coupe">Les 500 premières lignes.</p>}
      </div>
    )
  }
  return (
    <div className="fi-code">
      {coupe}
      {t.length < 200_000 ? <pre dangerouslySetInnerHTML={{ __html: highlight(t, extDe(e.nom)) }} /> : <pre>{t}</pre>}
    </div>
  )
}

function Archive({ chemin }: { chemin: string }) {
  const [r, setR] = useState<{ n: number; entrees: Array<{ nom: string; taille: number }> } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let vivant = true
    lire<NonNullable<typeof r>>('archive', { chemin }).then((x) => vivant && setR(x), (x: Error) => vivant && setErr(x.message))
    return () => void (vivant = false)
  }, [chemin])
  if (err) return <Rate>{err}</Rate>
  if (!r) return <span className="fi-attente">Lecture du zip…</span>
  return (
    <div className="fi-table">
      <p className="fi-coupe">
        {r.n} éléments dans ce zip{r.n > r.entrees.length ? `, les ${r.entrees.length} premiers montrés` : ''}.
      </p>
      <table>
        <tbody>
          {r.entrees.map((x) => (
            <tr key={x.nom}>
              <td>{x.nom}</td>
              <td className="n">{x.nom.endsWith('/') ? '' : poids(x.taille)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Video({ chemin, e }: { chemin: string; e: Entree }) {
  const [rate, setRate] = useState(false)
  if (rate) return <Rate>Ce format de vidéo ne se lit pas dans le navigateur. Télécharge-la pour la regarder.</Rate>
  return <video src={brut(chemin)} poster={vignette(chemin, 2048, e.mtime)} controls playsInline preload="metadata" onError={() => setRate(true)} />
}

function Contenu({ chemin, e }: { chemin: string; e: Entree }) {
  switch (e.genre) {
    case 'image':
    case 'raw':
      return <Photo chemin={chemin} e={e} />
    case 'video':
      return <Video chemin={chemin} e={e} />
    case 'audio':
      return <audio src={brut(chemin)} controls />
    case 'pdf':
      return <iframe src={brut(chemin)} title={e.nom} />
    case 'html':
      return <iframe src={brut(chemin)} title={e.nom} sandbox="allow-scripts" referrerPolicy="no-referrer" />
    case 'texte':
    case 'markdown':
    case 'csv':
      return <Texte chemin={chemin} e={e} />
    case 'archive':
      return <Archive chemin={chemin} />
    default:
      return <Rate>Pas d’aperçu pour ce type de fichier.</Rate>
  }
}

const MOTS: Record<EtatDoc, string> = { charge: '', lecture: 'Lecture seule', pret: '', modifie: 'Pas encore enregistré', enregistre: 'Enregistré' }

export function Visionneuse({ dossier, entrees, nom, favori, onAller, onFermer, onDonner, onRenommer, onJeter, onChange }: { dossier: string; entrees: Entree[]; nom: string; favori: boolean; onAller: (nom: string) => void; onFermer: () => void; onDonner: () => void; /** Absents : lecture seule. */ onRenommer?: () => void; onJeter?: () => void; /** Le contenu du fichier a changé. */ onChange?: () => void }) {
  const i = entrees.findIndex((e) => e.nom === nom)
  const e = entrees[i]
  const chemin = joindre(dossier, nom)
  const voisin = (d: number) => entrees[i + d]
  // Un document modifié s'enregistre avant qu'on le quitte ; si ça échoue, on reste, et c'est dit.
  const quitter = useRef<Quitter | null>(null)
  const [doc, setDoc] = useState<EtatDoc>('charge')
  const [sort, setSort] = useState<{ rate: boolean; suite: () => void } | null>(null)
  const [liste, setListe] = useState(false)
  const [vieille, setVieille] = useState<Version | null>(null)
  const [tour, setTour] = useState(0)
  const [err, setErr] = useState('')
  const touche = useRef(false)
  const apres = async (suite: () => void) => {
    if (sort && !sort.rate) return
    if (quitter.current) {
      setSort({ rate: false, suite })
      if (!(await quitter.current())) return setSort({ rate: true, suite })
    }
    setSort(null)
    if (touche.current) onChange?.()
    touche.current = false
    suite()
  }
  const etatDoc = (x: EtatDoc) => {
    if (x === 'enregistre') {
      touche.current = true
      setSort((s) => (s?.rate ? null : s)) // l'enregistrement a fini par passer
    }
    setDoc(x)
  }
  const revenir = (v: Version) =>
    getLink().act('fichiers', 'revenir', { chemin, version: v.v }).then(
      () => {
        touche.current = true
        setVieille(null)
        setTour(tour + 1)
      },
      (x: Error) => setErr(x.message),
    )
  const passer = (d: number) => i >= 0 && voisin(d) && void apres(() => onAller(voisin(d).nom))
  const doigt = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    setVieille(null)
    setErr('')
    void getLink().act('fichiers', 'vu', { chemin }).catch(() => {})
    // La photo suivante est déjà prête quand il arrive dessus.
    const t = setTimeout(() => {
      for (const v of [entrees[i + 1], entrees[i - 1]]) if (v && ['image', 'raw'].includes(v.genre)) new Image().src = vignette(joindre(dossier, v.nom), 2048, v.mtime)
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line
  }, [chemin])
  if (!e) return null
  const bureau = e.genre === 'bureau'
  const fermer = () => void apres(onFermer)
  const glisse = e.genre === 'image' || e.genre === 'raw'
  return (
    <Fenetre
      titre={nom}
      className={`fi-visio${bureau ? ' fi-doc' : ''}`}
      onFermer={fermer}
      onTouche={(k) => {
        if (/^(VIDEO|AUDIO|INPUT)$/.test((k.target as HTMLElement).tagName) || k.metaKey || k.ctrlKey) return
        if (k.key === 'ArrowRight') passer(1)
        else if (k.key === 'ArrowLeft') passer(-1)
        else if (k.key === ' ' && (k.target as HTMLElement).tagName !== 'BUTTON') fermer()
        else return
        k.preventDefault()
      }}
      outils={<span className="aside">{i + 1} sur {entrees.length}</span>}
    >
      <div
        className={`fi-scene ${e.genre}`}
        onTouchStart={(t) => (doigt.current = glisse && t.touches.length === 1 && !(t.target as HTMLElement).closest('.gros') ? { x: t.touches[0].clientX, y: t.touches[0].clientY } : null)}
        onTouchEnd={(t) => {
          const d = doigt.current
          doigt.current = null
          if (!d) return
          const dx = t.changedTouches[0].clientX - d.x
          if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(t.changedTouches[0].clientY - d.y)) passer(dx < 0 ? 1 : -1)
        }}
      >
        {bureau ? <Bureau key={`${chemin}:${vieille?.v}:${tour}`} chemin={chemin} nom={nom} version={vieille?.v} onEtat={etatDoc} quitter={quitter} /> : <Contenu key={chemin} chemin={chemin} e={e} />}
        {!bureau && voisin(-1) && (
          <button type="button" className="fi-pas avant" aria-label="Fichier précédent" onClick={() => passer(-1)}>
            <Icon name="back" />
          </button>
        )}
        {!bureau && voisin(1) && (
          <button type="button" className="fi-pas apres" aria-label="Fichier suivant" onClick={() => passer(1)}>
            <Icon name="chev" />
          </button>
        )}
      </div>
      {err && (
        <p role="alert" className="acterr fi-mot">
          {err}
        </p>
      )}
      {sort?.rate && (
        <div role="alert" className="fi-mot fi-fini fi-garde">
          <span>Tes derniers changements ne sont pas enregistrés.</span>
          <Btn icon="restart" onClick={() => void apres(sort.suite)}>
            Réessayer
          </Btn>
          <Btn ghost onClick={() => (setSort(null), sort.suite())}>
            Quitter quand même
          </Btn>
        </div>
      )}
      {vieille ? (
        <footer className="fi-pied">
          <span className="fi-infos">Ancienne version : {moment(vieille.at)}. Si tu y reviens, celle de maintenant est gardée aussi.</span>
          <Btn ghost onClick={() => setVieille(null)}>
            Retour
          </Btn>
          <Btn icon="undo" onClick={() => void revenir(vieille)}>
            Revenir à cette version
          </Btn>
        </footer>
      ) : (
      <footer className="fi-pied">
        <span className="fi-infos" role={bureau ? 'status' : undefined}>
          {bureau && sort && !sort.rate ? 'Enregistrement…' : (bureau && MOTS[doc]) || `${poids(e.taille)} · ${quand(e.mtime)}`}
        </span>
        {bureau && onJeter && (
          <Btn ghost icon="undo" aria-label="Versions" title="Anciennes versions" onClick={() => void apres(() => setListe(true))}>
            Versions
          </Btn>
        )}
        <Etoile chemin={chemin} on={favori} />
        {onRenommer && <Btn ghost icon="pen" aria-label="Renommer" title="Renommer" onClick={() => void apres(onRenommer)} />}
        {onJeter && <Btn ghost icon="trash" aria-label="Mettre à la corbeille" title="Mettre à la corbeille" onClick={() => void apres(onJeter)} />}
        {(e.genre === 'pdf' || e.genre === 'html') && (
          <a className="btn ghost" href={brut(chemin)} target="_blank" rel="noopener noreferrer">
            Ouvrir en grand
          </a>
        )}
        <a className="btn ghost" href={telecharger(chemin, e.genre)} download={nom} aria-label="Télécharger">
          <Icon name="down" />
          Télécharger
        </a>
        <button type="button" className="btn" onClick={() => void apres(onDonner)}>
          <Icon name="spark" />
          Donner à Claude
        </button>
      </footer>
      )}
      {liste && <Versions chemin={chemin} onFermer={() => setListe(false)} onVoir={(v) => (setListe(false), setVieille(v))} />}
    </Fenetre>
  )
}

export function Etoile({ chemin, on }: { chemin: string; on: boolean }) {
  return (
    <button type="button" className={`btn ghost fi-etoile${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Retirer des favoris' : 'Mettre en favori'} title={on ? 'Retirer des favoris' : 'Mettre en favori'} onClick={() => void getLink().act('fichiers', 'favori', { chemin, on: !on }).catch(() => {})}>
      <Icon name="star" />
    </button>
  )
}
