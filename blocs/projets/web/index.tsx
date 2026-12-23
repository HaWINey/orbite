/**
 * Projets : un dossier, une mémoire commune, des conversations. #/s/projets/<id>, « sans » et « corbeille ».
 * La carte est dans « En cours » : chaque projet, et dessous ses sessions ouvertes (Carte.tsx).
 */
import { useCallback, useEffect, useState } from 'react'
import { ActButton, Btn, ConfirmButton, EmptyState, Pane, defineBloc, getLink, navigate, sessionHref, useAct, useSessionTitle, useTopic, outil } from '@orbite/core'
import type { Conv, Etat, Jetee } from '../server/types.ts'
import { Markdown } from '@orbite/core/Markdown.tsx'
import { Barre } from './Barre.tsx'
import { Carte } from './Carte.tsx'
import { Planete } from './Planete.tsx'
import { assistant } from './ordres.ts'
import './projets.css'
import { TOPIC, href, quand, useGo } from './util.tsx'

function Ligne({ c, projets }: { c: Conv; projets: Etat['projets'] }) {
  const { go, ouvrir, busy, alert } = useGo()
  return (
    <li className="pj-conv">
      <button type="button" className="pj-open" disabled={busy} onClick={() => (c.live ? navigate(sessionHref('claude', c.live)) : void ouvrir('reprendre', { conv: c.id }))}>
        <b>{c.title}</b>
        <span>{c.live ? `Ouverte dans ${c.live}` : `Reprendre · ${quand(c.at)}`}</span>
      </button>
      <select aria-label={`Projet de ${c.title}`} value={c.projet ?? ''} disabled={busy} onChange={(e) => void go('ranger', { conv: c.id, projet: e.target.value || null })}>
        <option value="">Sans projet</option>
        {projets.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <ActButton
        ghost
        topic="projets"
        action="supprimer"
        data={{ conv: c.id }}
        confirm={c.live ? `Fermer la session ${c.live} et mettre la conversation à la corbeille ?` : 'Mettre à la corbeille ?'}
      >
        Supprimer
      </ActButton>
      {alert}
    </li>
  )
}

function Memoire({ id }: { id: string }) {
  const { go, busy, alert } = useGo()
  const [avant, setAvant] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [ecrit, setEcrit] = useState(false)
  const lire = useCallback(async () => {
    const r = await go<{ text: string }>('memoire', { id })
    if (r) (setAvant(r.text), setText(r.text))
    return r
  }, [go, id])
  useEffect(() => void lire(), [lire])
  // Le titre « Mémoire du projet X » répète celui de la fenêtre.
  const vu = text.replace(/^# .*\n+/, '')
  return (
    <Pane title="Mémoire" action={ecrit ? undefined : { label: 'Modifier', onClick: () => void lire().then((r) => r && setEcrit(true)) }} className="pj-memoire">
      {ecrit ? (
        <>
          <textarea className="pj-mem" autoFocus aria-label="Mémoire du projet" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          <div className="btns">
            <Btn primary disabled={busy} onClick={async () => (text === avant || (await go('memoire-ecrire', { id, text, avant }))) && (setAvant(text), setEcrit(false))}>
              Enregistrer
            </Btn>
            <Btn ghost onClick={() => (setText(avant ?? ''), setEcrit(false))}>
              Annuler
            </Btn>
          </div>
        </>
      ) : (
        avant !== null && <Markdown text={vu} />
      )}
      <p className="pj-note">Claude la lit au début de chaque session du projet, et la tient à jour.</p>
      {alert}
    </Pane>
  )
}

function Corbeille({ n }: { n: number }) {
  const act = useAct()
  const [list, setList] = useState<Jetee[] | null>(null)
  useEffect(() => void act<Jetee[]>('projets', 'corbeille').then(setList, () => {}), [act, n])
  if (!list) return null
  if (!list.length) return <EmptyState>La corbeille est vide.</EmptyState>
  return (
    <ul className="pj-list">
      {list.map((j) => (
        <li key={j.key} className="pj-conv">
          <div className="pj-open">
            <b>{j.title}</b>
            <span>Supprimée le {quand(j.at)}</span>
          </div>
          <ActButton topic="projets" action="restaurer" data={{ key: j.key }}>
            Restaurer
          </ActButton>
        </li>
      ))}
    </ul>
  )
}

function Full({ id }: { id: string }) {
  const act = useAct()
  const e = useTopic<Etat>(TOPIC)
  const list = useTopic<Conv[]>(`projets:liste:${id}`)
  const { ouvrir, busy, alert } = useGo()
  const [q, setQ] = useState('')
  const p = e?.projets.find((x) => x.id === id)
  const Notes = outil('NotesProjet')
  const avecNotes = useTopic('notes:liste') !== undefined
  useSessionTitle(id === 'sans' ? 'Sans projet' : id === 'corbeille' ? 'Corbeille' : (p?.name ?? id))
  if (!e) return <EmptyState icon="clock">Chargement des conversations…</EmptyState>
  if (id === 'corbeille') return <div className="pj-full"><Corbeille n={e.corbeille} /></div>
  if (id !== 'sans' && !p) return <EmptyState icon="alert">Ce projet n’existe plus.</EmptyState>
  const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const shown = (list ?? []).filter((c) => plain(c.title).includes(plain(q.trim())))
  return (
    <div className="pj-full">
      {p && (
        <header className="pj-head">
          <Planete id={p.id} lunes={(list ?? []).filter((c) => c.live).map(() => 'repos')} />
          <div className="pj-cwd">
            <h1 className="disp">{p.name}</h1>
            <span>{p.cwd}</span>
          </div>
          <Btn primary icon="spark" disabled={busy} onClick={() => void ouvrir('ouvrir', { id })}>
            Nouvelle session
          </Btn>
          {alert}
        </header>
      )}
      <div className={p ? 'pj-cols' : undefined}>
        <div className="pj-gauche">
          <Pane title="Conversations" aside={list ? String(list.length) : undefined}>
            {(list?.length ?? 0) > 8 && <input className="pj-q" aria-label="Chercher une conversation" placeholder="Chercher…" value={q} onChange={(x) => setQ(x.target.value)} />}
            {list && !shown.length && <EmptyState icon="spark">{q ? 'Rien à ce nom.' : 'Aucune conversation encore.'}</EmptyState>}
            <ul className="pj-list">
              {shown.map((c) => (
                <Ligne key={c.id} c={c} projets={e.projets} />
              ))}
            </ul>
          </Pane>
          {p && Notes && avecNotes && (
            <Pane title="Notes" className="pj-notes" flush>
              <Notes key={id} projet={id} />
            </Pane>
          )}
        </div>
        {p && <Memoire key={id} id={id} />}
      </div>
      {p && (
        <div className="pj-pied">
          <ConfirmButton ghost confirm="Retirer ce projet ? Ses conversations et son dossier restent." yes="Retirer" onConfirm={() => act('projets', 'retirer', { id }).then(() => navigate('#/'))}>
            Retirer le projet
          </ConfirmButton>
        </div>
      )}
    </div>
  )
}

export default defineBloc({
  name: 'projets',
  title: 'Projets',
  icon: 'box',
  place: 'encours',
  order: 1,
  assistant,
  Card: Carte,
  Barre,
  Full,
  sessionKind: 'projets',
  commandTopics: [TOPIC],
  dynamicCommands: () =>
    ((getLink().peek(TOPIC) as Etat | undefined)?.projets ?? []).map((p) => ({ label: `Projet ${p.name}`, hint: p.cwd, run: () => navigate(href(p.id)) })),
})
