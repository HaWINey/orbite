import { useEffect, useMemo, useState } from 'react'
import { Btn, Dot, EmptyState, Icon, Pane, capitalize, defineBloc, formatSpan, navigate, sessionHref, useAct, useTopic } from '@orbite/core'
import { MIN, estJour, instant, jourDe, lundi, mur, plus, plusMin, dureeMin } from '../temps.ts'
import type { Etat, Evenement, Tache } from '../types.ts'
import { Fiche, prochaineHeure, type Ouvert } from './Fiche.tsx'
import { Mois, joursDuMois } from './Mois.tsx'
import { Saisie } from './Saisie.tsx'
import { Semaine } from './Semaine.tsx'
import { Traversee } from './Traversee.tsx'
import { dansJour, erreurDe, heure, items, moisLong, nomJour, nouvel, useMaintenant, type Item } from './outils.ts'
import { assistant } from './ordres.ts'
import './agenda.css'

type Vue = 'jour' | 'semaine' | 'mois'
const href = (v: Vue, jour?: string) => sessionHref('agenda', jour ? `${v}~${jour}` : v)
const ouvertDe = (i: Item): Ouvert | null => (i.fois ? { evenement: i.fois.ev, jour: i.fois.jour } : i.tache ? { tache: i.tache } : i.travail ? { travail: i.travail } : null)

function EtatSynchro({ etat, now }: { etat: Etat; now: number }) {
  const s = etat.synchro
  if (!s.active) return <span className="agenda-sync"><Dot tone="idle" />Battlefield n’est pas branché</span>
  if (s.erreur) return <span className="agenda-sync warn"><Dot tone="warn" />{s.erreur}</span>
  if (s.lu === null) return <span className="agenda-sync"><Dot tone="idle" />Lecture de Battlefield…</span>
  return <span className="agenda-sync"><Dot />{s.attente ? `${s.attente} à envoyer à Battlefield` : `Battlefield à jour${now - s.lu > 15 * MIN ? ` (il y a ${formatSpan(now - s.lu)})` : ''}`}</span>
}

/** Une ligne de la journée. */
function Ligne({ i, etat, now, ouvrir }: { i: Item; etat: Etat; now: number; ouvrir: (i: Item) => void }) {
  const act = useAct()
  const depart = i.travail && etat.departs.find((d) => d.cle === i.cle)
  const conflit = etat.conflits.some((c) => c.cle.includes(i.fois ? `${i.fois.ev.id}@${i.debut}` : `${i.cle}@${i.debut}`))
  return (
    <div className={`agenda-ligne ${i.sorte}${i.fin < now ? ' passe' : ''}${i.debut <= now && i.fin > now && !i.journee ? ' en-cours' : ''}`}>
      <span className="h">{i.journee ? 'journée' : heure(i.debut)}</span>
      <button type="button" className="tx" onClick={() => ouvrir(i)} disabled={i.sorte === 'chantier'}>
        <b>{i.titre}</b>
        <span>{[!i.journee && `jusqu’à ${heure(i.fin)}`, i.sous, depart && i.debut > now && `pars à ${heure(depart.partir)}${depart.marge ? ` (${depart.raison})` : ''}`].filter(Boolean).join(' · ')}</span>
      </button>
      {conflit && <span className="agenda-conflit">en même temps</span>}
      {i.tache && <Btn ghost icon="check" aria-label={`C’est fait : ${i.titre}`} onClick={() => void act('agenda', 'tacheFaite', { id: i.tache!.id, fait: true }).catch(() => {})} />}
    </div>
  )
}

/* ---------- Carte de la Maison ---------- */

function Card() {
  const etat = useTopic<Etat>('agenda:etat')
  const now = useMaintenant()
  const [ouvert, setOuvert] = useState<Ouvert | null>(null)
  if (!etat) return <Pane title="Agenda"><EmptyState icon="agenda">L’agenda arrive…</EmptyState></Pane>
  const jour = jourDe(now), j0 = instant(jour)
  const tout = items(etat, j0, instant(plus(jour, 8)))
  const auj = tout.filter((i) => dansJour(i, j0))
  const suite = tout.filter((i) => i.sorte !== 'chantier' && (i.journee ? i.debut >= j0 : i.fin > now)).slice(0, 5)
  const ouvrir = (i: Item) => setOuvert(ouvertDe(i))
  let dernier = jour
  return (
    <Pane title="Agenda" aside={auj.length ? `${auj.length} aujourd’hui` : 'journée libre'} action={{ label: 'semaine', href: href('semaine') }}>
      <Traversee jour={jour} items={auj} now={now} ouvrir={ouvrir} />
      <Saisie now={now} details={(e) => setOuvert({ evenement: e })} />
      {suite.map((i) => {
        const j = jourDe(Math.max(i.debut, j0))
        const titre = j !== dernier ? nomJour(j, now) : null
        dernier = j
        return (
          <div key={i.cle}>
            {titre && <div className="agenda-jourt">{capitalize(titre)}</div>}
            <Ligne i={i} etat={etat} now={now} ouvrir={ouvrir} />
          </div>
        )
      })}
      {!suite.length && <div className="agenda-vide">Rien dans les 7 prochains jours.</div>}
      {etat.synchro.erreur && <EtatSynchro etat={etat} now={now} />}
      {ouvert && <Fiche ouvert={ouvert} etat={etat} fermer={() => setOuvert(null)} efface={() => {}} />}
    </Pane>
  )
}

/* ---------- Pleine page ---------- */

const etroit = () => typeof matchMedia === 'function' && matchMedia('(max-width: 759px)').matches
function useEtroit() {
  const [e, setE] = useState(etroit)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const m = matchMedia('(max-width: 759px)')
    const f = () => setE(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return e
}

function Taches({ etat, ouvrir }: { etat: Etat; ouvrir: (o: Ouvert) => void }) {
  const act = useAct()
  const now = Date.now()
  const [erreur, setErreur] = useState<string | null>(null)
  const faire = (action: string, data: unknown) => void act('agenda', action, data).then(() => setErreur(null), (e) => setErreur(erreurDe(e)))
  const miennes = etat.taches.filter((t) => !t.fait)
  const faites = etat.taches.filter((t) => t.fait && jourDe(t.fait) === jourDe(now))
  const vide: Tache = { id: '', titre: '', duree: 30, cree: 0 }
  return (
    <Pane title="Tâches" aside={miennes.length + etat.tachesCrm.length || undefined} action={{ label: '+ tâche', onClick: () => ouvrir({ tache: vide }) }}>
      {miennes.map((t) => {
        const p = etat.places[t.id]
        const tard = p && t.echeance && jourDe(p.debut) > t.echeance
        return (
          <div key={t.id} className="agenda-tache">
            <input type="checkbox" checked={false} aria-label={`C’est fait : ${t.titre}`} onChange={() => faire('tacheFaite', { id: t.id, fait: true })} />
            <button type="button" className="tx" onClick={() => ouvrir({ tache: t })}>
              <b>{t.titre}</b>
              <span className={tard ? 'tard' : undefined}>{[`${t.duree} min`, p ? `${nomJour(jourDe(p.debut), now)} ${heure(p.debut)}` : 'aucun trou d’ici 14 jours', tard && 'après l’échéance'].filter(Boolean).join(' · ')}</span>
            </button>
          </div>
        )
      })}
      {faites.map((t) => (
        <div key={t.id} className="agenda-tache faite">
          <input type="checkbox" checked aria-label={`Pas fait finalement : ${t.titre}`} onChange={() => faire('tacheFaite', { id: t.id, fait: false })} />
          <span className="tx"><b>{t.titre}</b></span>
        </div>
      ))}
      {etat.tachesCrm.length > 0 && <div className="agenda-jourt">Battlefield</div>}
      {etat.tachesCrm.map((t) => (
        <div key={t.id} className="agenda-tache">
          <input type="checkbox" checked={false} aria-label={`C’est fait : ${t.titre}`} onChange={() => faire('tacheCrmFaite', { id: t.id })} />
          <span className="tx">
            <b>{t.titre}</b>
            <span className={t.echeance && t.echeance < now ? 'tard' : undefined}>{[t.echeance && `pour ${nomJour(jourDe(t.echeance), now)}`, t.pour].filter(Boolean).join(' · ')}</span>
          </span>
        </div>
      ))}
      {!miennes.length && !faites.length && !etat.tachesCrm.length && <EmptyState>Aucune tâche.</EmptyState>}
      {erreur && <span role="alert" className="acterr">{erreur}</span>}
    </Pane>
  )
}

type Avis = { texte: string; oui?: { label: string; faire: () => Promise<unknown> }; question?: boolean }

function Full({ id }: { id: string }) {
  const etat = useTopic<Etat>('agenda:etat')
  const act = useAct()
  const now = useMaintenant()
  const petit = useEtroit()
  const [ouvert, setOuvert] = useState<Ouvert | null>(null)
  const [avis, setAvis] = useState<Avis | null>(null)
  const [equipe, setEquipe] = useState(false)
  const [v, j] = id.split('~')
  const vue: Vue = v === 'mois' || v === 'semaine' ? v : 'jour'
  const jour = estJour(j) ? j : jourDe(now)
  const nb = petit ? 3 : 7
  const jours = useMemo(() => (vue === 'mois' ? joursDuMois(jour) : vue === 'semaine' ? Array.from({ length: nb }, (_, i) => plus(nb === 7 ? lundi(jour) : jour, i)) : [jour]), [vue, jour, nb])
  const de = instant(jours[0]), a = instant(plus(jours.at(-1)!, 1))
  const l = useMemo(() => (etat ? items(etat, de, a, equipe) : []), [etat, de, a, equipe])

  useEffect(() => {
    if (!avis || avis.question) return
    const t = setTimeout(() => setAvis(null), 9000)
    return () => clearTimeout(t)
  }, [avis])

  if (!etat) return <div className="agenda-full"><EmptyState icon="agenda">L’agenda arrive…</EmptyState></div>
  const aller = (n: number) => {
    if (vue !== 'mois') return navigate(href(vue, plus(jour, n * (vue === 'semaine' ? nb : 1))))
    const m = +jour.slice(0, 4) * 12 + +jour.slice(5, 7) - 1 + n
    navigate(href('mois', `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-01`))
  }
  const ouvrir = (i: Item) => setOuvert(ouvertDe(i))
  const creer = (debut: number) => setOuvert({ evenement: nouvel({ debut: mur(debut), fin: plusMin(mur(debut), 60) }) })
  const tenter = (f: () => Promise<unknown>) => f().catch((e) => setAvis({ texte: erreurDe(e) }))
  const efface = (e: Evenement, approbation: boolean) =>
    setAvis({ texte: approbation ? `« ${e.titre} » effacé ici. Dans Battlefield, l’équipe le voit : approuve l’effacement là-bas.` : `« ${e.titre} » effacé.`, oui: { label: 'Annuler', faire: () => act('agenda', 'restaurer', { evenement: e }) } })

  const deplacer = (i: Item, debut: number, fin: number) => {
    const quand = `${nomJour(jourDe(debut), now)} à ${heure(debut)}`
    if (i.travail) {
      const t = i.travail
      const client = ['appointment', 'leadRdv', 'clientRdv'].includes(t.type)
      return setAvis({
        question: true,
        texte: `Déplacer « ${t.titre} » ${quand} ?${client ? ' Les rappels au client suivront la nouvelle heure.' : ''}`,
        oui: { label: 'Déplacer', faire: async () => {
          const r = await act<{ avertissement: string | null }>('agenda', 'deplacerTravail', { type: t.type, id: t.id, debut, fin })
          if (r?.avertissement) setAvis({ texte: r.avertissement })
        } },
      })
    }
    if (i.tache) return void tenter(() => act('agenda', 'tache', { tache: { ...i.tache, place: mur(debut) } }))
    const f = i.fois!
    const avant = structuredClone(f.ev)
    const m = mur(debut)
    // La durée se mesure sur l'horloge, pour les nuits de changement d'heure.
    const duree = fin - debut === i.fin - i.debut ? dureeMin(f.ev) : Math.round((fin - debut) / MIN)
    void tenter(async () => {
      const r = await act<{ id: string }>('agenda', 'enregistrer', { evenement: { ...f.ev, debut: m, fin: plusMin(m, duree) }, ...(f.ev.rec ? { jour: f.jour } : {}) })
      setAvis({ texte: `« ${f.ev.titre} » : ${quand}${f.ev.rec ? ', cette fois-ci seulement' : ''}.`, oui: { label: 'Annuler', faire: async () => {
        if (f.ev.rec) await act('agenda', 'supprimer', { id: r.id })
        await act('agenda', 'restaurer', { evenement: avant })
      } } })
    })
  }

  const titre = vue === 'mois' ? moisLong(jour) : vue === 'semaine' ? `${+jours[0].slice(8)} au ${+jours.at(-1)!.slice(8)} ${moisLong(jours.at(-1)!)}` : nomJour(jour, now)
  const horsPortee = etat.synchro.active && etat.synchro.lu !== null && (de < etat.de || a > etat.a)
  const crm = etat.synchro.active
  return (
    <div className={`agenda-full v-${vue}`}>
      <div className="agenda-barre">
        <div className="btns">
          <Btn ghost icon="back" aria-label="Avant" onClick={() => aller(-1)} />
          <Btn ghost onClick={() => navigate(href(vue))}>Aujourd’hui</Btn>
          <Btn ghost icon="chev" aria-label="Après" onClick={() => aller(1)} />
        </div>
        <h2>{capitalize(titre)}</h2>
        <div className="choix" role="group" aria-label="Vue">
          {(['jour', 'semaine', 'mois'] as Vue[]).map((x) => <button key={x} type="button" aria-pressed={x === vue} onClick={() => navigate(href(x, jour))}>{capitalize(x)}</button>)}
        </div>
        {crm && <div className="choix"><button type="button" aria-pressed={equipe} onClick={() => setEquipe(!equipe)}>Toute l’équipe</button></div>}
        <Btn icon="plus" className="agenda-neuf" onClick={() => creer(prochaineHeure(jour, now))}>Événement</Btn>
      </div>
      <Saisie now={now} details={(e) => setOuvert({ evenement: e })} />
      {avis && (
        <div className="agenda-avis" role="status">
          <span>{avis.texte}</span>
          {avis.oui && <Btn ghost={!avis.question} onClick={() => { const f = avis.oui!.faire; setAvis(null); void tenter(f) }}>{avis.oui.label}</Btn>}
          <Btn ghost icon="x" aria-label={avis.question ? 'Ne pas déplacer' : 'Fermer'} onClick={() => setAvis(null)} />
        </div>
      )}
      {horsPortee && <div className="agenda-vide">Ici, seulement tes événements d’Orbite : le travail de Battlefield est lu de {moisLong(jourDe(etat.de))} à {moisLong(jourDe(etat.a))}.</div>}
      {vue === 'jour' && (
        <div className="agenda-deux">
          <div className="col">
            <Pane title="La traversée" aside={`${l.filter((i) => !i.journee).length || 'aucune'} escale${l.filter((i) => !i.journee).length > 1 ? 's' : ''}`}>
              <Traversee jour={jour} items={l} now={now} ouvrir={ouvrir} />
            </Pane>
            <Pane title="La journée">
              {l.map((i) => <Ligne key={i.cle} i={i} etat={etat} now={now} ouvrir={ouvrir} />)}
              {!l.length && <EmptyState icon="sun">Mer calme : rien de prévu.</EmptyState>}
            </Pane>
          </div>
          <Taches etat={etat} ouvrir={setOuvert} />
        </div>
      )}
      {vue === 'semaine' && <Semaine jours={jours} items={l} now={now} ouvrir={ouvrir} creer={creer} deplacer={deplacer} versJour={(x) => navigate(href('jour', x))} />}
      {vue === 'mois' && <Mois jour={jour} items={l} now={now} ouvrir={ouvrir} versJour={(x) => navigate(href('jour', x))} />}
      <div className="agenda-pied">
        <EtatSynchro etat={etat} now={now} />
        {crm && <button type="button" className="agenda-lien" onClick={() => void tenter(() => act('agenda', 'rafraichir'))}><Icon name="restart" /> relire</button>}
      </div>
      {ouvert && <Fiche ouvert={ouvert} etat={etat} fermer={() => setOuvert(null)} efface={efface} />}
    </div>
  )
}

export default defineBloc({
  name: 'agenda',
  title: 'Agenda',
  icon: 'agenda',
  place: 'bas',
  order: 8,
  colonne: 1,
  large: true,
  Card,
  Full,
  sessionKind: 'agenda',
  assistant,
  sessionTitle: (id) => (id.startsWith('mois') ? 'Mois' : id.startsWith('semaine') ? 'Semaine' : 'Jour'),
  tab: { label: 'Agenda', icon: 'agenda', plus: true },
  commands: [
    { label: 'Agenda : aujourd’hui', hint: 'la traversée, les tâches', run: () => navigate(href('jour')) },
    { label: 'Agenda : la semaine', run: () => navigate(href('semaine')) },
    { label: 'Agenda : le mois', run: () => navigate(href('mois')) },
  ],
})
