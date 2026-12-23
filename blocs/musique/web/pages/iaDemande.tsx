/** « Fais-moi une playlist » : dire ce qu'on veut, attendre un peu, puis garder, jouer ou créer. */
import { useRef, useState, type FormEvent } from 'react'
import { Icon, navigate } from '@orbite/core'
import type { Piste, Propose } from '../../types.ts'
import { jouer } from '../lecteur/index.ts'
import { agir, playlistsOntChange, vers } from '../api.ts'
import { Defile } from './defile.tsx'
import { Erreur } from './etats.tsx'
import { Attente, changerResultat, demanderPlaylist, enTitre, LignePropose, pisteDe, pistesDe, poserDemande, useDemande, type Resultat } from './ia.tsx'
import { Lire } from './icones.tsx'
import { useMenu } from './menu.tsx'
import { pl } from './mots.ts'

const MAX = 300
const EXEMPLES = ['Du rap québécois pour la route', 'Un souper tranquille entre amis', 'De la soul des années 70, sans les gros classiques', 'Pour peinturer un samedi matin']

export function PageDemande() {
  const d = useDemande()
  return (
    <Defile id="demande">
      <div className="ia-page">
        {d.depuis ? (
          <>
            <header className="ia-tete">
              <h1>Je te prépare ça</h1>
              <blockquote>{d.texte.trim()}</blockquote>
            </header>
            <Attente depuis={d.depuis} graine={d.texte} n={12} mots={['Je lis ta demande', 'Je cherche des titres qui vont ensemble', 'Je regarde ce que tu as déjà']} pied="Tu peux changer de page, elle t’attendra ici." />
          </>
        ) : d.montre && d.resultat ? (
          <Proposition r={d.resultat} />
        ) : (
          <Formulaire texte={d.texte} erreur={d.erreur} derniere={d.resultat?.nom} />
        )}
      </div>
    </Defile>
  )
}

function Formulaire({ texte, erreur, derniere }: { texte: string; erreur?: string; derniere?: string }) {
  const envoyer = (e?: FormEvent) => {
    e?.preventDefault()
    void demanderPlaylist()
  }
  return (
    <>
      <header className="ia-tete">
        <h1>Fais-moi une playlist</h1>
        <p>Dis ce que tu as envie d’entendre : un moment, un style, un artiste, une humeur.</p>
      </header>
      {erreur && <Erreur mot={erreur} relire={() => envoyer()} />}
      <form className="mu-form ia-form" onSubmit={envoyer}>
        <label>
          <span>Ta demande</span>
          <textarea
            rows={3} maxLength={MAX} value={texte} placeholder="Quelque chose de doux pour finir la journée" enterKeyHint="go"
            onChange={(e) => poserDemande({ texte: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && envoyer(e)}
          />
        </label>
        {texte.length > MAX - 60 && <small className="ia-reste">{MAX - texte.length} caractères restants</small>}
        <div className="btns">
          <button type="submit" className="btn mu-fort" disabled={!texte.trim()}>
            <Icon name="spark" />
            Fais-moi ça
          </button>
          {derniere && (
            <button type="button" className="btn ghost" onClick={() => poserDemande({ montre: true })}>
              Revoir la dernière
            </button>
          )}
        </div>
        <p className="ia-note">Rien n’est créé ni téléchargé avant que tu le dises.</p>
        <span id="ia-essaie" className="ia-essaie">Ou pars d’un exemple</span>
        <div className="ia-exemples" role="group" aria-labelledby="ia-essaie">
          {EXEMPLES.map((x) => (
            <button key={x} type="button" className="chip" aria-pressed={texte === x} onClick={() => poserDemande({ texte: x })}>
              {x}
            </button>
          ))}
        </div>
      </form>
    </>
  )
}

function Proposition({ r }: { r: Resultat }) {
  const { dire } = useMenu()
  const champ = useRef<HTMLInputElement>(null)
  const [occupe, setOccupe] = useState(false)
  const [rate, setRate] = useState('')
  const ici = pistesDe(r.titres)
  const aTel = r.titres.length - ici.length
  const source = { type: 'liste', nom: r.nom } as const
  const lire = (x: Piste) => jouer(ici, { index: Math.max(0, ici.findIndex((p) => p.id === x.id)), source })

  const retirer = (p: Propose, i: number) => {
    changerResultat((x) => ({ ...x, titres: x.titres.filter((t) => t.cle !== p.cle) }))
    dire(`« ${p.titre} » retirée`, false, {
      nom: 'Annuler',
      faire: () => changerResultat((x) => (x.le !== r.le || x.titres.some((t) => t.cle === p.cle) ? x : { ...x, titres: [...x.titres.slice(0, i), p, ...x.titres.slice(i)] })),
    })
  }
  const creer = async (telecharger: boolean) => {
    const nom = r.nom.trim()
    if (!nom) {
      setRate('Donne-lui un nom.')
      return champ.current?.focus()
    }
    setOccupe(true)
    setRate('')
    try {
      const { id } = await agir<{ id: string }>('playlistCreer', { nom, titres: r.titres.map(enTitre), telecharger })
      poserDemande({ texte: '', resultat: undefined, montre: false })
      playlistsOntChange()
      navigate(vers(`playlist:${id}`))
      dire(telecharger ? `Playlist créée, ${pl(aTel, 'titre')} en route` : 'Playlist créée')
    } catch (e) {
      setRate((e as Error).message)
      setOccupe(false)
    }
  }
  return (
    <>
      <header className="ia-tete">
        <span className="mu-sorte disp">Proposition</span>
        <input
          ref={champ} className="mu-renomme" aria-label="Nom de la playlist" value={r.nom} maxLength={80} autoComplete="off" spellCheck={false} enterKeyHint="done"
          onChange={(e) => changerResultat((x) => ({ ...x, nom: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <blockquote>{r.demande}</blockquote>
        <ul className="mu-bilan ia-bilan" role="status">
          <li><b>{ici.length}</b> déjà là</li>
          <li><b>{aTel}</b> à télécharger</li>
        </ul>
        {rate && <p className="mu-rate" role="alert">{rate}</p>}
        <div className="btns">
          <button type="button" className="btn mu-fort" disabled={!ici.length} onClick={() => jouer(ici, { source })}>
            <Lire />
            {aTel && ici.length ? `Jouer ${ici.length > 1 ? `les ${ici.length}` : 'celle'} déjà là` : 'Jouer'}
          </button>
          <button type="button" className="btn" disabled={occupe || !r.titres.length} onClick={() => void creer(false)}>
            <Icon name="plus" />
            Créer
          </button>
          {aTel > 0 && (
            <button type="button" className="btn ia-tout" disabled={occupe} onClick={() => void creer(true)}>
              <Icon name="down" />
              Créer et télécharger {aTel}
            </button>
          )}
          <button type="button" className="btn ghost" disabled={occupe} onClick={() => poserDemande({ montre: false, texte: r.demande })}>
            Changer ma demande
          </button>
        </div>
      </header>
      {r.titres.length ? (
        <ul className="ia-liste" aria-label={`Titres de ${r.nom}`}>
          {r.titres.map((p, i) => (
            <li key={p.cle}>
              <LignePropose p={p} lire={lire}>
                <button type="button" className="mu-ic" aria-label={`Retirer ${p.titre}`} title="Retirer" onClick={() => retirer(p, i)}>
                  <Icon name="x" />
                </button>
              </LignePropose>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mu-rien">Tu as tout retiré. Change ta demande pour repartir.</p>
      )}
    </>
  )
}

/** Sur l'accueil : la porte vers la page, qui dit aussi où en est la demande. */
export function PorteDemande() {
  const { depuis, erreur, resultat } = useDemande()
  const mot = depuis ? 'Je la prépare…' : erreur ? 'Ça n’a pas marché, touche pour réessayer' : resultat ? `« ${resultat.nom} » t’attend` : 'Dis ce que tu as envie d’entendre'
  return (
    <a className="ia-porte" href={vers('demande')} onClick={() => resultat && !depuis && !erreur && poserDemande({ montre: true })}>
      <Icon name="spark" />
      <span>
        <b>Fais-moi une playlist</b>
        <small role="status">{mot}</small>
      </span>
      <Icon name="chev" />
    </a>
  )
}
