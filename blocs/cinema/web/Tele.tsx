import { useState } from 'react'
import { Btn, Icon, useAct, useTopic } from '@orbite/core'
import type { Joue, Lancement, Teles } from '../server/types.ts'

const dire = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Choisir la télé, une fois pour toutes. */
export function ChoixTele() {
  const act = useAct()
  const t = useTopic<Teles>('cinema:teles')
  const [err, setErr] = useState('')
  const fais = (action: string, data?: unknown) => { setErr(''); act('cinema', action, data).catch((e) => setErr(dire(e))) }
  if (!t) return null
  return (
    <div className="cine-teles">
      {t.liste.length > 0 && (
        <label>
          <span>Télé</span>
          <select value={t.choisie ?? ''} onChange={(e) => fais('choisir-tele', { id: e.target.value })}>
            {!t.choisie && <option value="">Choisir…</option>}
            {t.liste.map((x) => <option key={x.id} value={x.id}>{x.nom}{x.repond ? '' : ' (éteinte ?)'}</option>)}
          </select>
        </label>
      )}
      {!t.liste.length && <span>{t.cherche || !t.aCherche ? 'Je cherche ta télé…' : 'Aucune télé trouvée. Allume-la.'}</span>}
      <Btn ghost icon="restart" disabled={t.cherche} onClick={() => fais('teles')}>{t.cherche ? 'Je cherche…' : 'Chercher'}</Btn>
      {err && <span className="acterr" role="alert">{err}</span>}
    </div>
  )
}

/** Le bouton principal d'une fiche. */
export function SurLaTele({ cle, libelle }: { cle: string; libelle: string }) {
  const act = useAct()
  const t = useTopic<Teles>('cinema:teles')
  const [etat, setEtat] = useState<{ occupe?: boolean; mot?: string; rate?: boolean }>({})
  const nom = t?.liste.find((x) => x.id === t.choisie)?.nom
  const ouvrir = async () => {
    setEtat({ occupe: true, mot: `J’ouvre Plex sur ${nom}. Ça peut prendre une demi-minute.` })
    try {
      const r = await act<Lancement>('cinema', 'ouvrir', { cle })
      setEtat({ mot: r.message })
    } catch (e) {
      setEtat({ mot: dire(e), rate: true })
    }
  }
  return (
    <>
      <Btn primary icon="play" disabled={etat.occupe || !nom} onClick={ouvrir}>{etat.occupe ? 'J’ouvre…' : libelle}</Btn>
      {etat.mot && <p className={etat.rate ? 'cine-mot acterr' : 'cine-mot'} role="status">{etat.mot}</p>}
    </>
  )
}

/** Ce qui joue, avec une petite télécommande. */
export function EnCours() {
  const act = useAct()
  const j = useTopic<Joue>('cinema:joue')
  const t = useTopic<Teles>('cinema:teles')
  const [err, setErr] = useState('')
  if (!j) return null
  const cible = t?.liste.find((x) => x.nom === j.appareil)
  const touche = (x: string) => { setErr(''); act('cinema', 'touche', { touche: x, tele: cible!.id }).catch((e) => setErr(dire(e))) }
  const B = ({ id, nom, children }: { id: string; nom: string; children: React.ReactNode }) => <button type="button" aria-label={nom} title={nom} onClick={() => touche(id)}>{children}</button>
  return (
    <section className="cine-joue" aria-label="En ce moment">
      <Icon name="play" />
      <div>
        <b>{j.titre}</b>
        <small>{[j.detail, j.appareil, j.pause && 'en pause'].filter(Boolean).join(' · ')}</small>
        <span className="cine-avance"><i style={{ width: `${Math.round(j.avance * 100)}%` }} /></span>
        {err && <span className="acterr" role="alert">{err}</span>}
      </div>
      {cible && (
        <span className="cine-cmd">
          <B id="reculer" nom="Reculer">«</B>
          <B id="pause" nom={j.pause ? 'Reprendre' : 'Pause'}>{j.pause ? <Icon name="play" /> : 'II'}</B>
          <B id="avancer" nom="Avancer">»</B>
          <B id="moins" nom="Moins fort">−</B>
          <B id="plus" nom="Plus fort">+</B>
        </span>
      )}
    </section>
  )
}
