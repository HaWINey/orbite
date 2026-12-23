/**
 * Découverte des blocs web : chaque blocs/<nom>/web/index.tsx exporte `defineBloc({...})` par défaut.
 * (Hors de @orbite/core pour éviter un import circulaire : les blocs importent le cœur.)
 */
import { useEffect, useState } from 'react'
import type { WebBloc } from './core/blocs.ts'
import { useTopic } from './core/runtime.ts'
import type { BlocStatus } from './core/types.ts'

const modules = import.meta.glob<{ default?: WebBloc }>('../../blocs/*/web/index.tsx', { eager: true })

export function discover(mods: Record<string, { default?: WebBloc }>): WebBloc[] {
  return Object.values(mods)
    .map((m) => m.default)
    .filter((b): b is WebBloc => !!b && typeof b.name === 'string')
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name))
}

export const webBlocs = discover(modules)

const CACHE = 'orbite.blocs'
function cached(): BlocStatus[] | undefined {
  try {
    const v = localStorage.getItem(CACHE)
    return v ? JSON.parse(v) : undefined
  } catch {
    return undefined
  }
}

/**
 * Les blocs à afficher : ceux que le serveur dit « ok » (sujet core:blocs). Un bloc éteint disparaît ;
 * un bloc en erreur est listé dans `errors` pour que la Maison le montre. La dernière liste est gardée
 * localement pour que l'app installée s'ouvre complète, même avant le premier message du serveur.
 */
export function useBlocs(all: WebBloc[] = webBlocs): { blocs: WebBloc[]; errors: BlocStatus[]; loaded: boolean } {
  const live = useTopic<BlocStatus[]>('core:blocs')
  const [list, setList] = useState<BlocStatus[] | undefined>(() => live ?? cached())
  useEffect(() => {
    if (!live) return
    setList(live)
    try {
      localStorage.setItem(CACHE, JSON.stringify(live))
    } catch {
      /* rien : simple confort */
    }
  }, [live])
  const by = new Map((list ?? []).map((s) => [s.name, s]))
  return {
    blocs: all.filter((b) => by.get(b.name)?.status === 'ok'),
    errors: (list ?? []).filter((s) => s.status === 'error'),
    /** Faux tant qu'on ne sait pas encore quels blocs sont allumés (appareil neuf, avant core:blocs). */
    loaded: list !== undefined,
  }
}
