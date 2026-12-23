import { useEffect, useRef, useState } from 'react'
import { Btn, navigate } from '@orbite/core'
import type { Couple, FichePersonne as F, Partenaires, Personne } from '../server/types.ts'
import { Affiche } from './Affiche.tsx'
import { Attente, Boite } from './Boite.tsx'
import { lire } from './lire.ts'
import { date, versPersonne } from './outils.ts'

const PAR_PAGE = 24
const SEXES = { femme: 'Femme', homme: 'Homme', 'non-binaire': 'Non binaire' } as const
const dire = (e: unknown) => (e instanceof Error ? e.message : String(e))

function Photo({ p }: { p: Pick<Personne, 'nom' | 'photo'> }) {
  const [rate, setRate] = useState(false)
  return p.photo && !rate ? <img src={p.photo} alt="" loading="lazy" decoding="async" onError={() => setRate(true)} /> : <span className="cine-sans">{p.nom}</span>
}

export function Gens({ gens }: { gens: Personne[] }) {
  return (
    <section className="cine-rangee" aria-label="Acteurs">
      <header><h4>Acteurs</h4></header>
      <div className="cine-file">
        {gens.map((p) => (
          <button key={p.id} type="button" className="cine-affiche cine-acteur" aria-label={p.role ? `${p.nom}, ${p.role}` : p.nom} onClick={() => navigate(versPersonne(p.id))}>
            <span className="cine-img"><Photo p={p} /></span>
            <b>{p.nom}</b>
            {p.role && <small>{p.role}</small>}
          </button>
        ))}
      </div>
    </section>
  )
}

const annees = (c: Couple) => (c.debut && c.fin ? (c.debut === c.fin ? `${c.debut}` : `${c.debut} à ${c.fin}`) : c.debut ? `dès ${c.debut}` : c.fin ? `jusqu’en ${c.fin}` : '')
export const relation = (c: Couple) => {
  const d = [c.marie && 'mariage', annees(c)].filter(Boolean).join(', ')
  return d ? `${c.nom} (${d})` : c.nom
}

function Couples({ id }: { id: number }) {
  const [p, setP] = useState<Partenaires | 'rate' | null>(null)
  useEffect(() => {
    let la = true
    setP(null)
    lire<Partenaires>('partenaires', { id }).then((x) => la && setP(x), () => la && setP('rate'))
    return () => { la = false }
  }, [id])
  if (!p) return <span role="status">Je cherche…</span>
  if (p === 'rate') return <>Wikidata ne répond pas pour l’instant.</>
  const a = p.actuel
  return (
    <>
      {a ? `${a.nom} (${[a.marie ? 'mariage' : 'en couple', a.debut && `depuis ${a.debut}`].filter(Boolean).join(', ')})` : 'Aucun couple actuel connu'}
      {p.autres.length > 0 && <small>Autres relations : {p.autres.map(relation).join(' ; ')}</small>}
      {(a || p.autres.length > 0) && <small>Selon Wikidata, peut être en retard.</small>}
    </>
  )
}

export function FichePersonne({ id, onFermer, onRetour }: { id: number; onFermer: () => void; onRetour?: () => void }) {
  const [f, setF] = useState<F | null>(null)
  const [err, setErr] = useState('')
  const [toute, setToute] = useState(false)
  const [montre, setMontre] = useState(PAR_PAGE)
  const [essai, setEssai] = useState(0)
  const boite = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let la = true
    setF(null); setErr(''); setToute(false); setMontre(PAR_PAGE)
    lire<F>('personne', { id }).then((x) => la && setF(x), (e) => la && setErr(dire(e)))
    return () => { la = false }
  }, [id, essai])
  const ici = f?.titres.filter((t) => t.chezToi) ?? []
  const autres = f?.titres.filter((t) => !t.chezToi) ?? []
  const longue = (f?.bio.length ?? 0) > 450

  return (
    <Boite nom={f?.nom ?? 'Artiste'} cle={`personne:${id}`} boite={boite} onFermer={onFermer} onRetour={onRetour}>
      {!f && <Attente err={err} onEssai={() => setEssai(essai + 1)} />}
      {f && (
        <>
          <div className="cine-tete">
            <span className="cine-img"><Photo key={f.id} p={f} /></span>
            <div>
              <h2>{f.nom}</h2>
              <dl className="cine-faits">
                {f.age !== undefined && <><dt>Âge</dt><dd>{f.deces ? `Mort à ${f.age} ans` : `${f.age} ans`}</dd></>}
                {f.naissance && <><dt>Naissance</dt><dd>{date(f.naissance)}{f.lieu && <small>{f.lieu}</small>}</dd></>}
                {f.deces && <><dt>Décès</dt><dd>{date(f.deces)}</dd></>}
                {f.sexe && <><dt>Sexe</dt><dd>{SEXES[f.sexe]}</dd></>}
                <dt>Partenaire</dt><dd><Couples id={f.id} /></dd>
              </dl>
            </div>
          </div>
          <section className="cine-bio" aria-label="Biographie">
            <h4>Biographie</h4>
            {f.bioAnglaise && <p className="cine-mot">Elle n’existe qu’en anglais.</p>}
            <p className={longue && !toute ? 'cine-resume court' : 'cine-resume'}>{f.bio || 'Pas de biographie pour cette personne.'}</p>
            {longue && <Btn ghost aria-expanded={toute} onClick={() => setToute(!toute)}>{toute ? 'Réduire' : 'Lire la suite'}</Btn>}
          </section>
          {ici.length > 0 && (
            <section className="cine-rangee" aria-label="Chez toi">
              <header><h4>Chez toi</h4><span>{ici.length}</span></header>
              <div className="cine-grille">{ici.map((t) => <Affiche key={t.cle} t={t} />)}</div>
            </section>
          )}
          {autres.length > 0 && (
            <section className="cine-rangee" aria-label="Ses autres films et séries">
              <header><h4>{ici.length ? 'Ses autres films et séries' : 'Ses films et séries'}</h4><span>{autres.length}</span></header>
              <div className="cine-grille">{autres.slice(0, montre).map((t) => <Affiche key={t.cle} t={t} />)}</div>
              {autres.length > montre && <Btn onClick={() => setMontre(montre + PAR_PAGE)}>En voir plus</Btn>}
            </section>
          )}
          {f.sansTitres ? <div className="cine-bio"><p className="cine-mot">Ses films n’ont pas pu être chargés.</p><Btn icon="restart" onClick={() => setEssai(essai + 1)}>Réessayer</Btn></div> : !f.titres.length && <p className="cine-mot">Aucun film ni série trouvé.</p>}
        </>
      )}
    </Boite>
  )
}
