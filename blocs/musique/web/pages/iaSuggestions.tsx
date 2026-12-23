/** « Dans le même esprit » : au bas d'une playlist, des titres à garder ou à passer. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@orbite/core'
import type { Piste, Propose } from '../../types.ts'
import { jouer } from '../lecteur/index.ts'
import { useZone } from './defile.tsx'
import { Erreur } from './etats.tsx'
import { Entete } from './Grilles.tsx'
import { Attente, juger, LignePropose, pisteDe, pistesDe, relireSuggestions, suggerer, useSuggestions } from './ia.tsx'
import { useMenu } from './menu.tsx'
import { pl } from './mots.ts'

/** Le temps qu'une ligne se replie (ia.css). */
const REPLI = 260

export function DansLeMemeEsprit({ id, nom, native, n }: { id: string; nom: string; /** Playlist de Jellyfin : un titre à télécharger y entre une fois prêt. */ native: boolean; /** Titres de la playlist, au-dessus. */ n: number }) {
  const { data, erreur, illisible, depuis, partis } = useSuggestions(id)
  const { dire } = useMenu()
  const boite = useRef<HTMLElement>(null)
  useResterEnPlace(boite, n)

  // Les lignes jugées restent le temps de se replier, puis quittent la page.
  const [repliees, setRepliees] = useState<ReadonlySet<string>>(() => new Set(partis.keys()))
  useEffect(() => {
    const a = [...partis.keys()].filter((c) => !repliees.has(c))
    const retour = [...repliees].some((c) => !partis.has(c))
    if (!a.length && !retour) return
    const t = setTimeout(() => setRepliees(new Set(partis.keys())), retour ? 0 : REPLI)
    return () => clearTimeout(t)
  }, [partis, repliees])

  const titres = data?.titres.filter((p) => !(repliees.has(p.cle) && partis.has(p.cle))) ?? []
  const restent = titres.filter((p) => !partis.has(p.cle))
  const ici = pistesDe(restent)
  const manque = restent.some((p) => !pisteDe(p))
  const lire = (x: Piste) => jouer(ici, { index: Math.max(0, ici.findIndex((p) => p.id === x.id)), source: { type: 'liste', nom: `Dans le même esprit que ${nom}` } })

  const choisir = async (p: Propose, garde: boolean, bouton?: HTMLElement) => {
    // Au clavier, le focus passe au même bouton de la ligne suivante.
    const li = bouton?.closest('li')
    const voisine = li?.nextElementSibling ?? li?.previousElementSibling
    voisine?.querySelector<HTMLElement>(garde ? '.garder' : '.passer')?.focus({ preventScroll: true })
    try {
      await juger(id, p, garde)
      if (garde) dire(pisteDe(p) ? `« ${p.titre} » ajoutée` : native ? `« ${p.titre} » entre ici dès qu’elle est prête` : `« ${p.titre} » ajoutée, elle se télécharge`)
    } catch (e) {
      dire((e as Error).message, true, { nom: 'Réessayer', faire: () => choisir(p, garde) })
    }
  }

  return (
    <section ref={boite} className="mu-section ia-esprit" aria-label="Dans le même esprit">
      <Entete titre="Dans le même esprit" />
      {depuis ? (
        <Attente depuis={depuis} graine={nom} mots={[`Je regarde ce qu’il y a dans « ${nom} »`, 'Je cherche des titres qui vont avec', 'Je vérifie ce que tu as déjà']} pied="Tu peux continuer d’écouter ou changer de page." />
      ) : (
        <>
          {erreur && <Erreur mot={erreur} relire={() => void suggerer(id)} />}
          {illisible && !erreur && (
            <div className="ia-encore">
              <p>{illisible}</p>
              <button type="button" className="btn" onClick={() => void relireSuggestions(id)}>Réessayer</button>
            </div>
          )}
          {titres.length > 0 && (
            <>
              {manque && (
                <p className="ia-note">
                  <Icon name="down" />
                  Garder un titre que tu n’as pas le télécharge.
                </p>
              )}
              <ul className="ia-liste">
                {titres.map((p) => {
                  const part = partis.get(p.cle)
                  return (
                    <li key={p.cle} className={part && `part ${part}`} aria-hidden={part ? true : undefined}>
                      <div>
                        <LignePropose p={p} lire={lire}>
                          <button type="button" className="btn ghost passer" disabled={!!part} aria-label={`Passer ${p.titre}`} onClick={(e) => void choisir(p, false, e.currentTarget)}>
                            <Icon name="x" />
                            Passer
                          </button>
                          <button type="button" className="btn garder" disabled={!!part} aria-label={pisteDe(p) ? `Garder ${p.titre}` : `Garder ${p.titre} et la télécharger`} onClick={(e) => void choisir(p, true, e.currentTarget)}>
                            <Icon name="plus" />
                            Garder
                          </button>
                        </LignePropose>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {data && !erreur && (
            <div className="ia-encore">
              {!restent.length && <p>{data.titres.length ? 'Tout est trié. Tes choix servent pour les prochaines.' : `Dix titres qui iraient bien avec ${n > 1 ? `tes ${pl(n, 'titre')}` : 'cette playlist'}, à garder ou à passer.`}</p>}
              <button type="button" className={restent.length ? 'btn' : 'btn mu-fort'} onClick={() => void suggerer(id)}>
                <Icon name="spark" />
                {data.titres.length ? 'M’en proposer 10 autres' : 'Propose-moi des titres'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** Un titre gardé allonge la playlist au-dessus : la page suit, pour que le prochain bouton reste sous le doigt. */
function useResterEnPlace(boite: React.RefObject<HTMLElement>, n: number) {
  const zone = useZone()
  const avant = useRef({ n, y: 0 })
  useLayoutEffect(() => {
    const [z, b] = [zone.current, boite.current]
    if (!z || !b) return
    // Mesuré et non calculé : l'en-tête aussi grandit, quand un premier titre est à télécharger.
    const y = b.getBoundingClientRect().top - z.getBoundingClientRect().top + z.scrollTop
    const a = avant.current
    avant.current = { n, y }
    // Seulement si la section était à l'écran : plus haut dans la liste, rien ne doit bouger.
    if (n > a.n && a.y < z.scrollTop + z.clientHeight) z.scrollTop += y - a.y
  })
}
