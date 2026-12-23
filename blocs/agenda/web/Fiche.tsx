/** Le détail d'un élément : modifier un événement ou une tâche, préparer une rencontre. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Btn, ConfirmButton, Icon, useAct } from '@orbite/core'
import { dureeMin, instant, jourDe, plus, plusMin, semaine } from '../temps.ts'
import type { Etat, Evenement, Tache, Travail } from '../types.ts'
import { erreurDe, heure, nomJour } from './outils.ts'
import { rappelDit } from './Saisie.tsx'

export type Ouvert = { evenement: Evenement; jour?: string } | { tache: Tache } | { travail: Travail }

function Boite({ titre, fermer, children }: { titre: string; fermer: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal ? d.showModal() : d.setAttribute('open', '')
    // Un nouvel élément : le curseur va au titre, pas sur le X.
    d?.querySelector<HTMLInputElement>('input[data-neuf]')?.focus()
  }, [])
  return (
    <dialog ref={ref} className="agenda-fiche" aria-label={titre} data-keep-esc onCancel={(e) => (e.preventDefault(), fermer())} onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} onPointerDown={(e) => e.target === ref.current && fermer()}>
      <div className="dedans">
        <div className="tete">
          <h3>{titre}</h3>
          <Btn ghost icon="x" aria-label="Fermer" onClick={fermer} />
        </div>
        {children}
      </div>
    </dialog>
  )
}

const RAPPELS = [0, 10, 30, 60, 120, 1440, 10080]
const JOURS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']
const NOMS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']

function FicheEvenement({ depart, jour, fermer, efface, crm }: { depart: Evenement; jour?: string; fermer: () => void; efface: (e: Evenement, approbation: boolean) => void; crm: boolean }) {
  const act = useAct()
  // Une fois d'une série : on montre CETTE fois-là.
  const [e, setE] = useState<Evenement>(() => {
    if (!depart.rec || !jour || depart.journee) return depart
    const debut = jour + depart.debut.slice(10)
    return { ...depart, debut, fin: plusMin(debut, dureeMin(depart)) }
  })
  const [seule, setSeule] = useState(!!(depart.id && depart.rec && jour))
  const [erreur, setErreur] = useState<string | null>(null)
  const [occupe, setOccupe] = useState(false)
  const maj = (p: Partial<Evenement>) => setE((x) => ({ ...x, ...p }))
  const debut = (v: string) => {
    if (!v) return
    // La fin suit le début : la durée ne change pas.
    maj(e.journee ? { debut: v, fin: v > e.fin ? v : e.fin } : { debut: v, fin: plusMin(v, Math.max(5, dureeMin(e))) })
  }
  const journee = (oui: boolean) => maj(oui ? { journee: true, debut: e.debut.slice(0, 10), fin: e.fin.slice(0, 10) } : { journee: false, debut: `${e.debut}T09:00`, fin: `${e.debut}T10:00` })
  const faire = async (f: () => Promise<unknown>) => {
    setOccupe(true)
    setErreur(null)
    try {
      await f()
      fermer()
    } catch (x) {
      setErreur(erreurDe(x))
      setOccupe(false)
    }
  }
  const enregistrer = () =>
    faire(() => {
      let x: Record<string, unknown> = { ...e, id: e.id || undefined }
      // Toute la série : l'heure change, le premier jour reste.
      if (depart.id && depart.rec && jour && !seule && !e.journee && !depart.journee && e.debut.slice(0, 10) === jour) {
        const d = depart.debut.slice(0, 10) + e.debut.slice(10)
        x = { ...x, debut: d, fin: plusMin(d, dureeMin(e)) }
      }
      return act('agenda', 'enregistrer', { evenement: x, ...(seule ? { jour } : {}) })
    })
  const effacer = () =>
    faire(async () => {
      const r = await act<{ evenement: Evenement; approbation: boolean }>('agenda', 'supprimer', { id: e.id, ...(seule ? { jour } : {}) })
      efface(r.evenement, r.approbation)
    })
  return (
    <form onSubmit={(x) => (x.preventDefault(), void enregistrer())}>
      <label>Quoi<input value={e.titre} onChange={(x) => maj({ titre: x.target.value })} maxLength={200} required data-neuf={e.id ? undefined : true} /></label>
      {depart.id && depart.rec && jour && (
        <div className="choix" role="group" aria-label="Ce qui change">
          <button type="button" aria-pressed={seule} onClick={() => setSeule(true)}>Cette fois-ci</button>
          <button type="button" aria-pressed={!seule} onClick={() => setSeule(false)}>Toute la série</button>
        </div>
      )}
      <div className="rang">
        <label>Début<input type={e.journee ? 'date' : 'datetime-local'} value={e.debut} onChange={(x) => debut(x.target.value)} required /></label>
        <label>{e.journee ? 'Dernier jour' : 'Fin'}<input type={e.journee ? 'date' : 'datetime-local'} value={e.fin} onChange={(x) => x.target.value && maj({ fin: x.target.value })} required /></label>
      </div>
      <label className="coche"><input type="checkbox" checked={e.journee} onChange={(x) => journee(x.target.checked)} />Toute la journée</label>
      <label>Où<input value={e.lieu ?? ''} onChange={(x) => maj({ lieu: x.target.value })} maxLength={300} placeholder="facultatif" /></label>
      {!seule && (
        <div className="rang">
          <label>
            Répéter
            <select value={e.rec?.freq ?? ''} onChange={(x) => maj({ rec: x.target.value ? { freq: x.target.value as never, ...(x.target.value === 'semaine' ? { jours: [semaine(e.debut.slice(0, 10))] } : {}) } : undefined })}>
              <option value="">une seule fois</option>
              <option value="jour">chaque jour</option>
              <option value="semaine">chaque semaine</option>
              <option value="mois">chaque mois</option>
              <option value="annee">chaque année</option>
            </select>
          </label>
          {e.rec && <label>Jusqu’au<input type="date" value={e.rec.fin ?? ''} min={e.debut.slice(0, 10)} onChange={(x) => maj({ rec: { ...e.rec!, fin: x.target.value || undefined } })} /></label>}
        </div>
      )}
      {!seule && e.rec?.freq === 'semaine' && (
        <div className="choix jours" role="group" aria-label="Jours de la semaine">
          {[1, 2, 3, 4, 5, 6, 0].map((j) => {
            const js = e.rec!.jours ?? []
            const la = js.includes(j)
            return <button key={j} type="button" aria-label={NOMS[j]} aria-pressed={la} onClick={() => (la && js.length === 1 ? undefined : maj({ rec: { ...e.rec!, jours: la ? js.filter((x) => x !== j) : [...js, j] } }))}>{JOURS[j]}</button>
          })}
        </div>
      )}
      <div className="champ">
        <span>Rappels</span>
        <div className="choix" role="group" aria-label="Rappels">
          {[...new Set([...RAPPELS, ...e.rappels])].sort((a, b) => a - b).map((r) => (
            <button key={r} type="button" aria-pressed={e.rappels.includes(r)} onClick={() => maj({ rappels: e.rappels.includes(r) ? e.rappels.filter((x) => x !== r) : [...e.rappels, r] })}>{rappelDit(r)}</button>
          ))}
        </div>
      </div>
      {crm && (
        <div className="champ">
          <span>Dans Battlefield</span>
          <div className="choix" role="group" aria-label="Qui le voit">
            <button type="button" aria-pressed={e.genre === 'perso'} onClick={() => maj({ genre: 'perso' })}>Privé : « Occupé »</button>
            <button type="button" aria-pressed={e.genre === 'travail'} onClick={() => maj({ genre: 'travail' })}>L’équipe voit le titre</button>
          </div>
          <label className="coche"><input type="checkbox" checked={e.bloque} onChange={(x) => maj({ bloque: x.target.checked })} />Aucun client ne peut réserver à ce moment-là</label>
          {e.rec?.freq === 'annee' && <small>Ce qui revient chaque année reste dans Orbite : Battlefield ne sait pas le répéter.</small>}
        </div>
      )}
      <label>Notes<textarea value={e.notes ?? ''} rows={3} maxLength={5000} onChange={(x) => maj({ notes: x.target.value })} /></label>
      {erreur && <span role="alert" className="acterr">{erreur}</span>}
      <div className="btns">
        <Btn type="submit" icon="check" disabled={occupe}>Enregistrer</Btn>
        {e.id && <Btn ghost icon="trash" disabled={occupe} onClick={effacer}>{seule ? 'Effacer cette fois-ci' : 'Effacer'}</Btn>}
      </div>
    </form>
  )
}

function FicheTache({ depart, etat, fermer }: { depart: Tache; etat: Etat; fermer: () => void }) {
  const act = useAct()
  const [t, setT] = useState(depart)
  const [ou, setOu] = useState<'ici' | 'crm'>('ici')
  const [erreur, setErreur] = useState<string | null>(null)
  const maj = (p: Partial<Tache>) => setT((x) => ({ ...x, ...p }))
  const faire = (f: () => Promise<unknown>) => f().then(fermer, (x) => setErreur(erreurDe(x)))
  const p = etat.places[t.id]
  return (
    <form onSubmit={(x) => (x.preventDefault(), void faire(() => (ou === 'crm' ? act('agenda', 'tacheCrm', { titre: t.titre, echeance: t.echeance, notes: t.notes }) : act('agenda', 'tache', { tache: { ...t, id: t.id || undefined } }))))}>
      <label>Quoi<input value={t.titre} onChange={(x) => maj({ titre: x.target.value })} maxLength={200} required data-neuf={t.id ? undefined : true} /></label>
      {!t.id && etat.synchro.active && (
        <div className="choix" role="group" aria-label="Où va la tâche">
          <button type="button" aria-pressed={ou === 'ici'} onClick={() => setOu('ici')}>Pour moi, dans Orbite</button>
          <button type="button" aria-pressed={ou === 'crm'} onClick={() => setOu('crm')}>Dans Battlefield</button>
        </div>
      )}
      <div className="rang">
        {ou === 'ici' && (
          <label>
            Durée
            <select value={t.duree} onChange={(x) => maj({ duree: +x.target.value })}>
              {[...new Set([10, 15, 20, 30, 45, 60, 90, 120, 180, 240, t.duree])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60}` : ''}`}</option>)}
            </select>
          </label>
        )}
        <label>À finir pour le<input type="date" value={t.echeance ?? ''} onChange={(x) => maj({ echeance: x.target.value || undefined })} /></label>
      </div>
      {ou === 'ici' && <label>Moment<input type="datetime-local" value={t.place ?? ''} onChange={(x) => maj({ place: x.target.value || undefined })} /></label>}
      {ou === 'ici' && !t.place && <small>{p ? `Orbite l’a placée ${nomJour(jourDe(p.debut), Date.now())} à ${heure(p.debut)}. Elle bouge si ta journée change.` : 'Vide : Orbite trouve un trou dans ta journée.'}</small>}
      <label>Notes<textarea value={t.notes ?? ''} rows={3} maxLength={5000} onChange={(x) => maj({ notes: x.target.value })} /></label>
      {erreur && <span role="alert" className="acterr">{erreur}</span>}
      <div className="btns">
        <Btn type="submit" icon="check">Enregistrer</Btn>
        {t.id && <Btn ghost onClick={() => void faire(() => act('agenda', 'tacheFaite', { id: t.id, fait: true }))}>C’est fait</Btn>}
        {t.id && <ConfirmButton ghost icon="trash" confirm="Effacer cette tâche ?" onConfirm={() => faire(() => act('agenda', 'tacheSupprimer', { id: t.id }))}>Effacer</ConfirmButton>}
      </div>
    </form>
  )
}

function FicheTravail({ t, etat }: { t: Travail; etat: Etat }) {
  const act = useAct()
  const [prep, setPrep] = useState<Array<{ quoi: string; texte: string }> | null | 'attente'>(t.fiche?.startsWith('/leads/') ? 'attente' : null)
  useEffect(() => {
    if (prep !== 'attente') return
    let la = true
    act('agenda', 'preparer', { id: t.id }).then((r) => la && setPrep(r), () => la && setPrep(null))
    return () => void (la = false)
  }, [t.id])
  const depart = etat.departs.find((d) => d.cle === `${t.type}:${t.id}`)
  const jour = jourDe(t.debut)
  return (
    <div className="agenda-prep">
      <p><b>{t.quoi}</b> · {nomJour(jour, Date.now())}, {t.journee ? 'toute la journée' : `${heure(t.debut)} à ${heure(t.fin)}`}{t.personne ? ` · ${t.personne}` : ''}</p>
      {depart && <p className="depart"><Icon name="clock" />Pars à <b>{heure(depart.partir)}</b> · {depart.minutes} min de route{depart.marge ? `, plus ${depart.marge} min (${depart.raison})` : ''}</p>}
      <div className="btns">
        {t.telephone && <a className="btn" href={`tel:${t.telephone}`}>Appeler</a>}
        {t.adresse && <a className="btn ghost" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(t.adresse)}`} target="_blank" rel="noreferrer">Y aller</a>}
        {t.fiche && <a className="btn ghost" href={etat.crm + t.fiche} target="_blank" rel="noreferrer">Fiche dans Battlefield</a>}
      </div>
      {t.adresse && <p>{t.adresse}</p>}
      {t.notes && <p className="notes">{t.notes}</p>}
      {prep === 'attente' && <p className="pale">Lecture du dossier…</p>}
      {Array.isArray(prep) && prep.length > 0 && (
        <dl>{prep.map((x, i) => <div key={i}><dt>{x.quoi}</dt><dd>{x.texte}</dd></div>)}</dl>
      )}
    </div>
  )
}

export function Fiche({ ouvert, etat, fermer, efface }: { ouvert: Ouvert; etat: Etat; fermer: () => void; efface: (e: Evenement, approbation: boolean) => void }) {
  if ('evenement' in ouvert)
    return <Boite titre={ouvert.evenement.id ? 'Événement' : 'Nouvel événement'} fermer={fermer}><FicheEvenement depart={ouvert.evenement} jour={ouvert.jour} fermer={fermer} efface={efface} crm={etat.synchro.active} /></Boite>
  if ('tache' in ouvert) return <Boite titre={ouvert.tache.id ? 'Tâche' : 'Nouvelle tâche'} fermer={fermer}><FicheTache depart={ouvert.tache} etat={etat} fermer={fermer} /></Boite>
  return <Boite titre={ouvert.travail.titre} fermer={fermer}><FicheTravail t={ouvert.travail} etat={etat} /></Boite>
}

/** Une heure pleine libre à partir de maintenant, pour le bouton « + ». */
export const prochaineHeure = (jour: string, now: number) => {
  const debut = jour === jourDe(now) ? now : instant(`${jour}T09:00`)
  const m = new Date(Math.ceil(debut / 3_600_000) * 3_600_000).getTime()
  return jourDe(m) === jour ? m : instant(`${plus(jour, 0)}T09:00`)
}
