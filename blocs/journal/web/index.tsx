import { useEffect, useRef, useState } from 'react'
import { ActButton, Btn, EmptyState, Pane, capitalize, defineBloc, formatHour, navigate, sessionHref, useAct, useSessionTitle, useTopic, TZ } from '@orbite/core'
import { RUBRIQUES, type Article, type Avis, type Etat, type Numero, type Photo, type Rubrique, type Sommaire } from '../types.ts'
import { Ciel } from './Ciel.tsx'
import './journal.css'

const vers = (id: string) => sessionHref('journal', id)
const photoUrl = (numero: string, p: Photo) => `/api/b/journal/photo/${numero}/${p.fichier}`
const FMT = new Intl.DateTimeFormat('fr-CA', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
/** « mardi 22 décembre 2026 » : l'id est déjà la date du Québec. */
export const jourDe = (id: string) => (/^\d{4}-\d\d-\d\d$/.test(id) ? FMT.format(Date.parse(`${id}T12:00:00Z`)) : id)
const aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now())
const court = (id: string) => (id === aujourdhui() ? 'aujourd’hui' : jourDe(id).replace(/ \d{4}$/, ''))
const quand = (ms: number) =>
  `${new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(ms)} à ${formatHour(ms)}`
const nomRubrique = (r: Rubrique) => RUBRIQUES.find((x) => x.id === r)!.titre

function Credit({ p }: { p: Photo }) {
  return <figcaption>{p.legende && `${p.legende.replace(/\.$/, '')}. `}{p.genre}{'\u00a0'}: {p.credit}</figcaption>
}

function Card() {
  const etat = useTopic<Etat>('journal:etat')
  const n = etat?.numeros[0]
  const unes = n ? [...n.titres.filter((t) => t.place === 'une'), ...n.titres.filter((t) => t.place === 'article')].slice(0, 3) : []
  return (
    <Pane title="Journal" aside={n && court(n.id)} action={{ label: 'Lire', href: vers('dernier') }}>
      {n ? (
        <a className="jr-carte" href={vers(n.id)}>
          {n.photo && <img src={photoUrl(n.id, n.photo)} alt={n.photo.legende} loading="lazy" />}
          <b className="jr-carte-une">{unes[0]?.titre}</b>
          {unes.slice(1).map((t) => <span key={t.titre} className="jr-carte-titre"><small>{nomRubrique(t.rubrique)}</small>{t.titre}</span>)}
          <small>{n.titres.length} sujets, {n.minutes} min de lecture</small>
        </a>
      ) : (
        <EmptyState icon="journal">{!etat ? 'Ouverture du journal…' : etat.prochain ? `Ton premier numéro arrive ${quand(etat.prochain)}.` : 'Pas encore de numéro.'}</EmptyState>
      )}
      {etat?.enCours && <p className="jr-note" role="status">{etat.enCours}…</p>}
    </Pane>
  )
}

function Pouces({ numero, a }: { numero: string; a: Article }) {
  const avis = useTopic<Record<string, Avis>>('journal:avis')
  const act = useAct()
  const [erreur, setErreur] = useState('')
  const mien = avis?.[`${numero}/${a.id}`]
  const donner = (v: Avis) => {
    setErreur('')
    act('journal', 'avis', { numero, article: a.id, avis: mien === v ? null : v }).catch(() => setErreur('Ton avis n’est pas parti. Réessaie.'))
  }
  return (
    <div className="jr-pouces">
      <button type="button" aria-pressed={mien === 1} onClick={() => donner(1)}>Plus comme ça</button>
      <button type="button" aria-pressed={mien === -1} onClick={() => donner(-1)}>Moins comme ça</button>
      {erreur && <span role="alert" className="acterr">{erreur}</span>}
    </div>
  )
}

function Sujet({ numero, a }: { numero: string; a: Article }) {
  const image = a.photo && (
    <figure>
      <img src={photoUrl(numero, a.photo)} alt={a.photo.legende} loading="lazy" />
      <Credit p={a.photo} />
    </figure>
  )
  return (
    <article className={`jr-${a.place}`}>
      {a.place !== 'article' && image}
      <div className="jr-tete">
        <h3>{a.titre}</h3>
        <p className="jr-src">
          Source{a.sources.length > 1 && 's'}{'\u00a0'}: {a.sources.map((s, i) => <span key={s.url}>{i > 0 && ', '}<a href={s.url} target="_blank" rel="noreferrer noopener">{s.nom}</a></span>)}
        </p>
        {a.place === 'article' && image}
      </div>
      <div className="jr-txt">
        {a.paragraphes.map((p, i) => <p key={i}>{p}</p>)}
        {a.pourToi && <p className="jr-toi"><b>Pour toi{'\u00a0'}:</b> {a.pourToi}</p>}
        <Pouces numero={numero} a={a} />
      </div>
    </article>
  )
}

function Lecture({ n, etat }: { n: Numero; etat: Etat | undefined }) {
  const page = useRef<HTMLDivElement>(null)
  const presentes = RUBRIQUES.filter((r) => n.articles.some((a) => a.rubrique === r.id))
  const autres = etat?.numeros ?? []
  const i = autres.findIndex((x) => x.id === n.id)
  const minutes = autres[i]?.minutes
  return (
    <div className="jr" ref={page}>
      <header className="jr-entete">
        <Ciel />
        <div className="jr-in">
          <h1>Le journal d’Orbite</h1>
          <p>{capitalize(jourDe(n.id))}{minutes ? `, ${minutes} min de lecture` : ''}. {n.resume}</p>
          <nav aria-label="Rubriques">
            {presentes.map((r) => (
              <Btn key={r.id} onClick={() => page.current?.querySelector(`[data-rubrique="${r.id}"]`)?.scrollIntoView({ block: 'start' })}>{r.titre}</Btn>
            ))}
            <Btn ghost onClick={() => navigate(vers('archives'))}>Anciens numéros</Btn>
          </nav>
        </div>
      </header>
      {presentes.map((r) => {
        const l = n.articles.filter((a) => a.rubrique === r.id)
        const brefs = l.filter((a) => a.place === 'bref')
        return (
          <section key={r.id} data-rubrique={r.id}>
            <div className="jr-bande"><h2 className="jr-in">{r.titre}</h2></div>
            <div className="jr-in">
              {l.filter((a) => a.place !== 'bref').map((a) => <Sujet key={a.id} numero={n.id} a={a} />)}
              {brefs.length > 0 && <div className="jr-brefs">{brefs.map((a) => <Sujet key={a.id} numero={n.id} a={a} />)}</div>}
            </div>
          </section>
        )
      })}
      <footer className="jr-pied">
        <div className="jr-in">
          <nav aria-label="Autres numéros">
            {autres[i + 1] && <Btn onClick={() => navigate(vers(autres[i + 1].id))}>Numéro d’avant</Btn>}
            {i > 0 && <Btn onClick={() => navigate(vers(autres[i - 1].id))}>Numéro d’après</Btn>}
          </nav>
          <p>Résumés écrits par Claude à partir des articles cités. Les photos appartiennent aux médias nommés : ce journal est pour toi seulement.</p>
          {etat?.prochain && <p>Prochain numéro : {quand(etat.prochain)}.</p>}
        </div>
      </footer>
    </div>
  )
}

const plat = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function Archives({ etat }: { etat: Etat }) {
  const [q, setQ] = useState('')
  const mots = plat(q).split(/\s+/).filter(Boolean)
  const trouve = (n: Sommaire) => {
    const t = plat(`${jourDe(n.id)} ${n.resume} ${n.titres.map((x) => x.titre).join(' ')}`)
    return mots.every((m) => t.includes(m))
  }
  const l = etat.numeros.filter(trouve)
  return (
    <div className="jr-archives">
      <Pane title="Anciens numéros" aside={`${etat.numeros.length} en tout`}>
        <input className="jr-cherche" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un sujet" aria-label="Chercher un sujet" />
        {l.map((n) => (
          <a key={n.id} className="jr-ancien" href={vers(n.id)}>
            {n.photo ? <img src={photoUrl(n.id, n.photo)} alt="" loading="lazy" /> : <span />}
            <span><b>{capitalize(jourDe(n.id))}</b><span>{n.titres.filter((t) => (mots.length ? mots.some((m) => plat(t.titre).includes(m)) : t.place === 'une')).slice(0, 3).map((t) => t.titre).join(' · ')}</span></span>
          </a>
        ))}
        {!l.length && <EmptyState icon="search">{q ? 'Aucun numéro ne parle de ça.' : 'Pas encore de numéro.'}</EmptyState>}
        {etat.erreur && <p className="jr-note">Dernier essai : {etat.erreur}</p>}
        {etat.enCours ? <p className="jr-note" role="status">{etat.enCours}…</p> : etat.numeros[0]?.id !== aujourdhui() && (
          <div className="btns"><ActButton topic="journal" action="preparer" confirm="Préparer un numéro maintenant ? Ça prend quelques minutes." ghost>Préparer un numéro maintenant</ActButton></div>
        )}
      </Pane>
    </div>
  )
}

function Full({ id }: { id: string }) {
  const etat = useTopic<Etat>('journal:etat')
  const vu = id === 'archives' ? '' : id && id !== 'dernier' ? id : etat?.numeros[0]?.id ?? ''
  const n = useTopic<Numero | null>(`journal:numero:${vu || 'aucun'}`)
  useSessionTitle(vu ? `Journal, ${court(vu)}` : 'Journal')
  const haut = useRef<HTMLDivElement>(null)
  // Un autre numéro se lit depuis le début.
  // Accolades voulues : scrollIntoView rend une promesse dans les navigateurs récents, et React la prendrait pour un nettoyage.
  useEffect(() => { haut.current?.scrollIntoView?.({ block: 'start' }) }, [vu])
  return (
    <div className="jr-cadre">
      <div ref={haut} />
      {!etat ? <EmptyState icon="journal">Ouverture du journal…</EmptyState>
        : !vu ? <Archives etat={etat} />
        : n?.id === vu ? <Lecture n={n} etat={etat} />
        : <EmptyState icon="journal">{n === null ? 'Ce numéro n’existe pas.' : 'Ouverture du numéro…'}</EmptyState>}
    </div>
  )
}

export default defineBloc({
  name: 'journal',
  title: 'Journal',
  icon: 'journal',
  place: 'cote',
  colonne: 3,
  hauteur: 3,
  order: 12,
  Card,
  Full,
  sessionKind: 'journal',
  tab: { label: 'Journal', icon: 'journal', plus: true },
  sessionTitle: () => 'Journal',
  commands: [
    { label: 'Journal : le dernier numéro', hint: 'nouvelles, IA, Québec, construction', run: () => navigate(vers('dernier')) },
    { label: 'Journal : les anciens numéros', hint: 'archives', run: () => navigate(vers('archives')) },
  ],
})
