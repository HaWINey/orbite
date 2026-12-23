import { useCallback, useEffect, useState } from 'react'
import { hubUrl, Link, type LinkLike, type LinkStatus } from './link.ts'

let current: LinkLike | null = null
const swaps = new Set<() => void>()

/** Le lien du hub de la page (créé au premier usage). */
export function getLink(): LinkLike {
  current ??= new Link(hubUrl())
  return current
}

/** Remplace le lien (tests : un FakeLink). */
export function setLink(link: LinkLike | null): void {
  current = link
  swaps.forEach((f) => f())
}

function useLink(): LinkLike {
  const [, force] = useState(0)
  useEffect(() => {
    const f = () => force((n) => n + 1)
    swaps.add(f)
    return () => void swaps.delete(f)
  }, [])
  return getLink()
}

/** La dernière valeur d'un sujet du hub, en direct. */
export function useTopic<T = unknown>(topic: string): T | undefined {
  const link = useLink()
  const [value, setValue] = useState<T | undefined>(() => link.peek(topic))
  useEffect(() => {
    setValue(link.peek(topic))
    return link.subscribe(topic, (d) => setValue(() => d))
  }, [topic, link])
  return value
}

/** act(topic, action, data) → la réponse du serveur (rejet avec le message d'erreur). */
export function useAct() {
  const link = useLink()
  return useCallback(<T = any>(topic: string, action: string, data?: unknown) => link.act<T>(topic, action, data), [link])
}

export function useLinkStatus(): LinkStatus {
  const link = useLink()
  const [s, setS] = useState<LinkStatus>(link.status)
  useEffect(() => {
    setS(link.status)
    return link.onStatus(setS)
  }, [link])
  return s
}
