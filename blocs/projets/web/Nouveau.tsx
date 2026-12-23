import { useState, type FormEvent } from 'react'
import { Btn, navigate } from '@orbite/core'
import { href, useGo } from './util.tsx'

export function Nouveau({ onClose }: { onClose: () => void }) {
  const { go, busy, alert } = useGo()
  const [name, setName] = useState('')
  const [cwd, setCwd] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const p = await go<{ id: string }>('creer', { name, cwd })
    if (p) navigate(href(p.id))
  }
  return (
    <form className="pj-form" onSubmit={submit} aria-label="Nouveau projet">
      <label>
        <span>Nom</span>
        <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Mon site" />
      </label>
      <label>
        <span>Dossier (vide : un nouveau dossier est créé)</span>
        <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="/docker/mon-site" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </label>
      <div className="btns">
        <Btn type="submit" disabled={busy || !name.trim()}>
          Créer
        </Btn>
        <Btn ghost onClick={onClose}>
          Annuler
        </Btn>
      </div>
      {alert}
    </form>
  )
}
