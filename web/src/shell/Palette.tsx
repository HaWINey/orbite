import { useEffect, useMemo, useRef, useState } from 'react'
import type { BlocCommand } from '../core/blocs.ts'
import { Icon } from '../core/icons.tsx'
import { getLink } from '../core/runtime.ts'

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function filterCommands(cmds: BlocCommand[], q: string): BlocCommand[] {
  const words = fold(q).split(/\s+/).filter(Boolean)
  return cmds.filter((c) => {
    const hay = fold(`${c.label} ${c.hint ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
}

/**
 * La palette ⌘K : chaque bloc y ajoute ses commandes. `commands` est relu à l'ouverture et chaque fois qu'un des
 * `topics` (commandTopics des blocs, suivis tant que la palette est ouverte) reçoit une nouvelle valeur.
 */
export function Palette({
  commands,
  topics = [],
  onClose,
  onMessage,
}: {
  commands: BlocCommand[] | (() => BlocCommand[])
  topics?: string[]
  onClose: () => void
  onMessage: (m: string) => void
}) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [ver, setVer] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const topicKey = topics.join('\n')
  useEffect(() => {
    if (!topics.length) return
    const link = getLink()
    const offs = topics.map((t) => link.subscribe(t, () => setVer((v) => v + 1)))
    return () => offs.forEach((off) => off())
  }, [topicKey])
  const all = useMemo(() => (typeof commands === 'function' ? commands() : commands), [commands, ver])
  const list = useMemo(() => filterCommands(all, q), [all, q])
  useEffect(() => input.current?.focus(), [])
  useEffect(() => setSel(0), [q])
  const run = async (c: BlocCommand | undefined) => {
    if (!c) return
    onClose()
    try {
      const r = await c.run()
      if (typeof r === 'string') onMessage(r)
    } catch (e) {
      onMessage(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div className="palette-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Chercher, lancer, ouvrir">
        <input
          ref={input}
          value={q}
          placeholder="Chercher, lancer, ouvrir…"
          aria-label="Commande"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSel((s) => Math.min(s + 1, list.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSel((s) => Math.max(s - 1, 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              void run(list[sel])
            }
          }}
        />
        {list.length === 0 ? (
          <div className="none">Rien ne correspond.</div>
        ) : (
          <ul role="listbox">
            {list.map((c, i) => (
              <li key={`${i}:${c.label}`} role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)}>
                <button type="button" onClick={() => void run(c)}>
                  <Icon name="chev" />
                  <span>{c.label}</span>
                  {c.hint && <small>{c.hint}</small>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
