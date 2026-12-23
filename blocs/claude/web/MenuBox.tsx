/** Un menu de Claude Code (question à choix, /model, /effort, dossier de confiance…) en boutons. */
import { useState } from 'react'
import { ActButton, Btn, useAct } from '@orbite/core'
import type { LiveState, MenuHint } from '../server/types.ts'

const LABEL: Record<string, string> = {
  'Submit answers': 'Envoyer mes réponses',
  Submit: 'Envoyer',
  Next: 'Suivant',
  Cancel: 'Annuler',
  'More models': 'Plus de modèles',
  'No, exit': 'Non, quitter',
  'Yes, I trust this folder': 'Oui, je fais confiance à ce dossier',
}
const DOES: Array<[RegExp, string]> = [
  [/session only/i, 'Pour cette session seulement'],
  [/^cancel/i, 'Annuler'],
  [/^(close|exit|dismiss|go back)/i, 'Fermer'],
  [/^save/i, 'Enregistrer'],
  [/^confirm/i, 'Confirmer'],
  [/^toggle/i, 'Activer / désactiver'],
]
const ARROW: Record<string, string> = { Left: '←', Right: '→', Up: '↑', Down: '↓' }
const hintLabel = (h: MenuHint) => ARROW[h.key] ?? DOES.find(([re]) => re.test(h.does))?.[1] ?? h.does

export function MenuBox({ session, state }: { session: string; state: LiveState }) {
  const act = useAct()
  const m = state.menu
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!m) return null
  const go = (action: string, data: object) => {
    setBusy(true)
    return act('claude', action, { session, key: m.key, ...data })
      .then(() => (setErr(null), setText('')), (e: Error) => setErr(e.message))
      .finally(() => setBusy(false))
  }
  const list = m.options.length > 0
  // Avec une liste, un bouton par choix suffit : pas de flèches haut/bas, d'Entrée ni d'Espace.
  const keys = m.hints.filter((h) => !(list && ['Up', 'Down', 'Enter', 'Space'].includes(h.key)))
  return (
    <div className="ask cl-menu" role="group" aria-label="Claude attend ton choix">
      <div className="cl-mbody">{m.body.length ? <pre>{m.body.join('\n')}</pre> : <b>Choisis une réponse</b>}</div>
      {m.options.map((o, i) =>
        o.free ? (
          <form
            key={i}
            className="cl-mfree"
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim()) void go('choose', { index: i, text })
            }}
          >
            <input aria-label="Autre réponse" placeholder="Autre réponse…" value={text} onChange={(e) => setText(e.target.value)} />
            <Btn type="submit" disabled={busy || !text.trim()}>
              Répondre
            </Btn>
          </form>
        ) : (
          <button key={i} type="button" className="cl-mopt" disabled={busy} aria-pressed={o.checked} onClick={() => void go('choose', { index: i })}>
            <b>
              {o.checked !== undefined && (o.checked ? '☑ ' : '☐ ')}
              {LABEL[o.label] ?? o.label}
            </b>
            {o.desc && <span>{o.desc}</span>}
          </button>
        ),
      )}
      {keys.length > 0 && (
        <div className="btns">
          {keys.map((h) => (
            <Btn key={h.key} ghost={h.key !== 'Enter'} disabled={busy} aria-label={hintLabel(h)} onClick={() => void go('press', { k: h.key })}>
              {hintLabel(h)}
            </Btn>
          ))}
        </div>
      )}
      {err && (
        <span role="alert" className="acterr">
          {err}
        </span>
      )}
    </div>
  )
}

/** Permission : les choix que « Approuver / Toujours / Refuser » ne couvrent pas (ex. passer en mode auto). */
export function MoreChoices({ session, state }: { session: string; state: LiveState }) {
  const m = state.menu
  if (!m) return null
  const always = /don.t ask again|always|session/i
  return (
    <>
      {m.options.map((o, i) =>
        /^yes\b/i.test(o.label) && i > 0 && !always.test(`${o.label} ${o.desc ?? ''}`) ? (
          <ActButton key={i} ghost topic="claude" action="choose" data={{ session, key: m.key, index: i }}>
            {/auto mode/i.test(o.label) ? 'Oui, et passer en mode auto' : o.label}
          </ActButton>
        ) : null,
      )}
    </>
  )
}
