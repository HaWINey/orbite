/**
 * Ajouter ou modifier une tâche cron : on choisit « quand » à l'heure du Québec, on voit la ligne exacte
 * et sa fréquence en clair avant d'écrire, puis on confirme dans la page.
 */
import { useEffect, useMemo, useState } from 'react'
import { Btn, ConfirmButton, useAct } from '@orbite/core'
import { SAISIE_VIDE, quand, versCron, type Mode, type Saisie } from './temps.ts'
import type { Apercu, Tache } from './types.ts'

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const MINUTES = [1, 2, 5, 10, 15, 20, 30]
const HEURES = [1, 2, 3, 4, 6, 8, 12]
const MODES: Array<[Mode, string]> = [
  ['minutes', 'Aux quelques minutes'],
  ['heures', 'Aux quelques heures'],
  ['jour', 'Chaque jour'],
  ['semaine', 'Chaque semaine'],
  ['mois', 'Chaque mois'],
  ['avance', 'Avancé (cron, en UTC)'],
]

export function Formulaire(props: { tache?: Tache; version: string; tz: string; onFini: (msg: string) => void; onAnnuler: () => void }) {
  const { tache, version, tz, onFini, onAnnuler } = props
  const act = useAct()
  const [s, setS] = useState<Saisie>(() => (tache ? { ...SAISIE_VIDE, mode: 'avance', brut: tache.horaire } : SAISIE_VIDE))
  const [nom, setNom] = useState(tache?.nomDonne ?? '')
  const [commande, setCommande] = useState(tache?.commande ?? '')
  const [apercu, setApercu] = useState<Apercu | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const maj = (p: Partial<Saisie>) => setS((x) => ({ ...x, ...p }))

  const cron = useMemo(() => versCron(s, Date.now(), tz), [s, tz])
  const horaire = 'horaire' in cron ? cron.horaire : null

  useEffect(() => {
    if (!horaire) return setApercu(null)
    let vivant = true
    const t = setTimeout(() => {
      act<Apercu>('calendrier', 'apercu', { horaire })
        .then((r) => vivant && setApercu(r))
        .catch((e) => vivant && setApercu({ erreur: e instanceof Error ? e.message : String(e) }))
    }, 250)
    return () => {
      vivant = false
      clearTimeout(t)
    }
  }, [horaire, act])

  const ligne = horaire ? `${nom.trim() ? `# @nom ${nom.trim()}\n` : ''}${horaire} ${commande.trim()}` : ''
  const pret = !!horaire && !!commande.trim() && !!apercu && !('erreur' in apercu)

  const enregistrer = async () => {
    setErreur(null)
    try {
      const data = { horaire, commande: commande.trim(), nom: nom.trim(), version }
      const r = await act<{ sauvegarde: string }>('calendrier', tache ? 'modifier' : 'ajouter', tache ? { id: tache.id, ...data } : data)
      onFini(`${tache ? 'Tâche modifiée' : 'Tâche ajoutée'}. L’ancienne crontab est gardée (${r?.sauvegarde ?? 'sauvegarde'}).`)
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e))
    }
  }

  const heureLocale = (
    <label>
      Heure (Québec)
      <input type="time" value={s.heure} onChange={(e) => maj({ heure: e.target.value })} aria-label="Heure (Québec)" required />
    </label>
  )

  return (
    <form className="cal-form" onSubmit={(e) => e.preventDefault()} aria-label={tache ? `Modifier ${tache.nom}` : 'Nouvelle tâche'}>
      <label>
        Nom (facultatif)
        <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={60} placeholder="Sauvegarde CRM" />
      </label>
      <div className="rang">
        <label>
          Quand
          <select value={s.mode} onChange={(e) => maj({ mode: e.target.value as Mode, ...(e.target.value === 'avance' && !s.brut && horaire ? { brut: horaire } : {}) })}>
            {MODES.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {s.mode === 'minutes' && (
          <label>
            Aux
            <select value={s.n} onChange={(e) => maj({ n: Number(e.target.value) })} aria-label="Aux combien de minutes">
              {MINUTES.map((n) => (
                <option key={n} value={n}>
                  {n} min
                </option>
              ))}
            </select>
          </label>
        )}
        {s.mode === 'heures' && (
          <>
            <label>
              Aux
              <select value={s.n} onChange={(e) => maj({ n: Number(e.target.value) })} aria-label="Aux combien d’heures">
                {HEURES.map((n) => (
                  <option key={n} value={n}>
                    {n} h
                  </option>
                ))}
              </select>
            </label>
            <label>
              À la minute
              <input type="number" min={0} max={59} value={s.minute} onChange={(e) => maj({ minute: Math.max(0, Math.min(59, Number(e.target.value) || 0)) })} />
            </label>
          </>
        )}
        {s.mode === 'jour' && heureLocale}
        {s.mode === 'semaine' && (
          <>
            <label>
              Le
              <select value={s.jour} onChange={(e) => maj({ jour: Number(e.target.value) })} aria-label="Jour de la semaine">
                {JOURS.map((j, i) => (
                  <option key={j} value={i}>
                    {j}
                  </option>
                ))}
              </select>
            </label>
            {heureLocale}
          </>
        )}
        {s.mode === 'mois' && (
          <>
            <label>
              Le
              <input type="number" min={1} max={31} value={s.date} onChange={(e) => maj({ date: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} aria-label="Jour du mois" />
            </label>
            {heureLocale}
          </>
        )}
        {s.mode === 'avance' && (
          <label style={{ flex: 1 }}>
            Horaire cron (UTC)
            <input value={s.brut} onChange={(e) => maj({ brut: e.target.value })} placeholder="30 7 * * *" spellCheck={false} />
          </label>
        )}
      </div>
      <label>
        Commande (roule dans un shell de l’utilisateur, depuis ~)
        <input className="cmd" value={commande} onChange={(e) => setCommande(e.target.value)} spellCheck={false} placeholder="/home/alex/scripts/x.sh >> /home/alex/x.log 2>&1" />
      </label>
      {(s.mode === 'jour' || s.mode === 'semaine' || s.mode === 'mois') && tz === 'UTC' && (
        <span className="astuce">Le cron du serveur compte en UTC : l’heure bougera d’une heure au changement d’heure.</span>
      )}

      <div className="apercu" aria-live="polite">
        {'erreur' in cron ? (
          <span className="bad">{cron.erreur}</span>
        ) : !apercu ? (
          <span>Aperçu…</span>
        ) : 'erreur' in apercu ? (
          <span className="bad">{apercu.erreur}</span>
        ) : (
          <>
            <b>{apercu.frequence.charAt(0).toUpperCase() + apercu.frequence.slice(1)}</b>
            <span>Prochaines : {apercu.prochaines.slice(0, 3).map((t) => quand(t, Date.now())).join(' · ') || 'au prochain démarrage'}</span>
          </>
        )}
        {ligne && <code className="cal-ligne">{ligne}</code>}
      </div>

      <div className="btns">
        {pret ? (
          <ConfirmButton confirm={tache ? 'Remplacer cette ligne dans la crontab ?' : 'Ajouter cette ligne à la crontab ?'} yes="Écrire" onConfirm={enregistrer} icon="check">
            {tache ? 'Enregistrer' : 'Ajouter'}
          </ConfirmButton>
        ) : (
          <Btn icon="check" disabled>
            {tache ? 'Enregistrer' : 'Ajouter'}
          </Btn>
        )}
        <Btn ghost onClick={onAnnuler}>
          Annuler
        </Btn>
        {erreur && (
          <span role="alert" className="acterr">
            {erreur === 'déconnecté' ? 'Pas de lien avec le serveur. Réessaie dans un instant.' : erreur}
          </span>
        )}
      </div>
    </form>
  )
}
