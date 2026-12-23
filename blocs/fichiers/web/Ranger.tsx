import { useState } from 'react'
import { Icon } from '@orbite/core'
import { nomDe, parentDe } from '../server/types.ts'
import { versFichier } from './api.ts'
import { EnregistrerDans } from './Choisir.tsx'

/** « Enregistrer dans… » : choisir un dossier du NAS, puis un lien vers le fichier rangé. */
export function Ranger({ session, path, projet }: { session: string; path: string; projet?: string }) {
  const [ouvert, setOuvert] = useState(false)
  const [range, setRange] = useState<string | null>(null)
  return (
    <>
      {range ? (
        <a className="btn ghost fi-range" href={versFichier(range)} title={range}>
          <Icon name="check" />
          Dans {nomDe(parentDe(range))}
        </a>
      ) : (
        <button type="button" className="btn ghost" aria-label={`Enregistrer ${nomDe(path)} dans un dossier`} onClick={() => setOuvert(true)}>
          <Icon name="folder" />
          Enregistrer dans…
        </button>
      )}
      {ouvert && <EnregistrerDans session={session} path={path} projet={projet} onFermer={() => setOuvert(false)} onRange={setRange} />}
    </>
  )
}
