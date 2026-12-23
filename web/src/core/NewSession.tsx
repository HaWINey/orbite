/** Ouvrir une session : le même formulaire dans le bloc terminal et dans le tableau des projets. */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { navigate, sessionHref } from './route.ts'
import { useAct } from './runtime.ts'
import { Btn } from './ui.tsx'
import './newsession.css'

/** « claude » : un terminal où Claude Code démarre tout seul ; « term » : un shell simple. */
export type NewKind = 'claude' | 'term'

/** Dossier et nom, puis act('terminal','create') ; la session s'ouvre en plein écran. Pour Claude, le nom est facultatif. */
export function NewSession({ kind, onClose }: { kind: NewKind; onClose: () => void }) {
  const act = useAct()
  const claude = kind === 'claude'
  const [name, setName] = useState('')
  const [cwd, setCwd] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await act<{ name: string }>('terminal', 'create', claude ? { name, cwd, claude } : { name, cwd })
      onClose()
      navigate(sessionHref('term', r.name))
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err)
      setError(m === 'déconnecté' ? 'Pas de lien avec le serveur. Réessaie dans un instant.' : m)
    } finally {
      setBusy(false)
    }
  }
  const nameField = (
    <label key="name">
      <span>{claude ? 'Nom (facultatif)' : 'Nom'}</span>
      <input ref={claude ? undefined : first} value={name} onChange={(e) => setName(e.target.value)} placeholder={claude ? 'claude-crm' : 'crm-dev'} autoCapitalize="off" autoCorrect="off" spellCheck={false} required={!claude} />
    </label>
  )
  const cwdField = (
    <label key="cwd">
      <span>Dossier</span>
      <input ref={claude ? first : undefined} value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="~ (ou /docker/crm)" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
    </label>
  )
  return (
    <form className="newterm" onSubmit={submit} aria-label={claude ? 'Nouveau Claude' : 'Nouveau terminal'}>
      {claude ? [cwdField, nameField] : [nameField, cwdField]}
      <div className="btns">
        <Btn type="submit" primary={claude} icon={claude ? 'spark' : 'term'} disabled={busy || (!claude && !name.trim())} aria-busy={busy}>
          {claude ? 'Lancer Claude' : 'Ouvrir'}
        </Btn>
        <Btn ghost onClick={onClose}>
          Annuler
        </Btn>
      </div>
      {error && (
        <span role="alert" className="acterr">
          {error}
        </span>
      )}
    </form>
  )
}
