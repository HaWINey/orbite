import { useEffect, useRef, useState } from 'react'
import { Btn, Icon, navigate, useAct } from '@orbite/core'
import type { Fiche as F } from '../server/types.ts'
import { Image, Rangee } from './Affiche.tsx'
import { Attente, Boite } from './Boite.tsx'
import { Saison } from './Episodes.tsx'
import { Gens } from './Personne.tsx'
import { lire } from './lire.ts'
import { duree, versPersonne, virgule } from './outils.ts'
import { ChoixTele, SurLaTele } from './Tele.tsx'

const ETATS = { ici: 'dans Plex', partiel: 'en partie', demandee: 'demandée', non: '' } as const
const dire = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function Fiche({ cle, onFermer, onRetour, onAutre }: { cle: string; onFermer: () => void; onRetour?: () => void; onAutre?: () => void }) {
  const act = useAct()
  const [f, setF] = useState<F | null>(null)
  const [err, setErr] = useState('')
  const [mot, setMot] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [bande, setBande] = useState(false)
  const [choix, setChoix] = useState<Set<number>>(new Set())
  const [cachee, setCachee] = useState(false)
  const [essai, setEssai] = useState(0)
  const boite = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let la = true
    setF(null); setErr(''); setMot(''); setBande(false); setChoix(new Set()); setCachee(false)
    lire<F>('fiche', { cle }).then((x) => la && setF(x), (e) => la && setErr(dire(e)))
    return () => { la = false }
  }, [cle, essai])

  const faire = async (action: string, data: object, fini: () => void) => {
    setErr(''); setOccupe(true)
    try { await act('cinema', action, { cle, ...data }); fini() } catch (e) { setErr(dire(e)) } finally { setOccupe(false) }
  }
  const ajouter = (saisons?: number[]) => faire('ajouter', { titre: f!.titre, ...(saisons ? { saisons } : {}) }, () => {
    setMot('Demandé. Je t’avise dès que c’est prêt à regarder.')
    setF((x) => x && { ...x, demande: true, saisons: x.saisons?.map((s) => (saisons?.includes(s.numero) ? { ...s, etat: 'demandee' as const } : s)) })
    setChoix(new Set())
  })
  const cacher = (raison: string) => faire('cacher', { raison }, () => { setCachee(true); setMot('Je ne te le proposerai plus.') })
  const libres = (f?.saisons ?? []).filter((s) => s.etat === 'non' && s.episodes > 0)

  return (
    <Boite nom={f?.titre ?? 'Fiche'} cle={cle} boite={boite} onFermer={onFermer} onRetour={onRetour}>
      {!f && <Attente err={err} onEssai={() => setEssai(essai + 1)} />}
      {f && (
        <>
          {bande && f.bande ? (
            <iframe className="cine-bande" title={f.bande.nom} src={`https://www.youtube-nocookie.com/embed/${f.bande.cle}?autoplay=1&rel=0&hl=fr`} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          ) : null}
          <div className="cine-tete">
            <span className="cine-img"><Image t={f} /></span>
            <div>
              <h2>{f.titre}</h2>
              <p className="cine-infos">{[f.annee, duree(f.duree), f.note && `★ ${virgule(f.note)}`, f.genres.join(', ')].filter(Boolean).join(' · ')}</p>
              {f.slogan && <p className="cine-slogan">{f.slogan}</p>}
              <div className="btns">
                {f.chezToi && <SurLaTele cle={f.cle} libelle={f.avance ? 'Reprendre sur la télé' : 'Ouvrir sur la télé'} />}
                {f.sorte === 'film' && !f.chezToi && (f.demande ? <span className="chip"><Icon name="clock" /> Demandé</span> : <Btn primary icon="down" disabled={occupe} onClick={() => ajouter()}>Télécharger</Btn>)}
                {f.bande && <Btn icon="film" onClick={() => { setBande(!bande); boite.current?.scrollTo?.({ top: 0 }) }}>{bande ? 'Fermer la bande-annonce' : 'Bande-annonce'}</Btn>}
                {onAutre && <Btn icon="restart" onClick={onAutre}>Un autre</Btn>}
              </div>
              {mot && <p className="cine-mot" role="status">{mot}</p>}
              {err && <p className="cine-mot acterr" role="alert">{err}</p>}
              {f.chezToi && <ChoixTele />}
            </div>
          </div>
          <p className="cine-resume">{f.resume || 'Pas de résumé en français pour ce titre.'}</p>
          {f.de.length > 0 && (
            <p className="cine-gens">De {f.de.map((p, i) => <span key={p.id}>{i > 0 && ', '}<button type="button" className="cine-nom" onClick={() => navigate(versPersonne(p.id))}>{p.nom}</button></span>)}</p>
          )}
          {f.avec.length > 0 && <Gens gens={f.avec} />}
          {f.saisons && f.saisons.length > 0 && (
            <fieldset className="cine-saisons">
              <legend>Saisons</legend>
              {f.saisons.map((s) => (
                <Saison key={`${cle}-${s.numero}`} cle={cle} numero={s.numero} nom={s.nom}>
                  <label>
                    <input type="checkbox" disabled={s.etat !== 'non' || !s.episodes || occupe} checked={choix.has(s.numero)} onChange={() => setChoix((c) => { const n = new Set(c); if (!n.delete(s.numero)) n.add(s.numero); return n })} />
                    <span>{s.nom}</span>
                    <small>{[`${s.episodes} épisode${s.episodes > 1 ? 's' : ''}`, ETATS[s.etat]].filter(Boolean).join(' · ')}</small>
                  </label>
                </Saison>
              ))}
              {libres.length > 0 && (
                <div className="btns">
                  <Btn primary={!f.chezToi} icon="down" disabled={!choix.size || occupe} onClick={() => ajouter([...choix].sort((a, b) => a - b))}>
                    {choix.size > 1 ? `Télécharger ${choix.size} saisons` : 'Télécharger la saison'}
                  </Btn>
                  {libres.length > 1 && <Btn ghost disabled={occupe} onClick={() => setChoix(new Set(choix.size === libres.length ? [] : libres.map((s) => s.numero)))}>{choix.size === libres.length ? 'Aucune' : 'Toutes'}</Btn>}
                </div>
              )}
            </fieldset>
          )}
          {f.semblables.length > 0 && <Rangee nom="Dans le même genre" titres={f.semblables} />}
          <div className="btns cine-avis">
            {cachee ? <Btn ghost disabled={occupe} onClick={() => faire('remettre', {}, () => { setCachee(false); setMot('Remis dans les suggestions.') })}>Annuler</Btn> : (
              <>
                <Btn ghost disabled={occupe} onClick={() => cacher('pas-pour-moi')}>Pas pour moi</Btn>
                <Btn ghost disabled={occupe} onClick={() => cacher('deja-vu')}>Déjà vu ailleurs</Btn>
              </>
            )}
          </div>
        </>
      )}
    </Boite>
  )
}
