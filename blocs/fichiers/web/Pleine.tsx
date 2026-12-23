import { useEffect, useMemo, useRef, useState } from 'react'
import { Btn, EmptyState, Icon, Pane, navigate, useAct, useSessionTitle, useTopic } from '@orbite/core'
import { joindre, nomDe, parentDe, type Bilan, type Etat } from '../server/types.ts'
import { combien, poids, telecharger, trier, useGarde, useListe, versFichier, type Fini, type Tri } from './api.ts'
import { NouveauDossier } from './Choisir.tsx'
import { Corbeille } from './Corbeille.tsx'
import { Donner } from './Donner.tsx'
import { Endroits } from './Endroits.tsx'
import { useEnvois } from './envoi.ts'
import { Fil } from './Fil.tsx'
import { Deplacer, Renommer } from './Organiser.tsx'
import { Recherche, versRecherche } from './Recherche.tsx'
import { Rayons, type Vue } from './Rayons.tsx'
import { Etoile, Visionneuse } from './Visionneuse.tsx'

const aller = (chemin: string) => navigate(versFichier(chemin))
const TRIS: Array<[Tri, string]> = [['nom', 'Nom'], ['date', 'Date'], ['taille', 'Taille']]

/** #/s/fichiers/<endroit>/<chemin> ; onglet du téléphone (id vide) : les endroits. */
export function Pleine({ id }: { id: string }) {
  return (
    <div className={`fi ${id ? '' : 'fi-accueil'}`}>
      <Endroits chemin={id} />
      {id === 'corbeille' ? <Corbeille /> : id.startsWith('recherche/') ? <Recherche depart={id.slice(10)} /> : <Dossier chemin={id || 'nas'} accueil={!id} />}
    </div>
  )
}

function Dossier({ chemin, accueil }: { chemin: string; accueil: boolean }) {
  const act = useAct()
  const etat = useTopic<Etat>('fichiers:etat')
  const { liste, fichier, erreur, charge, relire } = useListe(chemin)
  const ici = liste?.chemin ?? chemin
  const racine = etat?.racines.find((r) => r.id === ici)
  const [vue, setVue] = useGarde<Vue>('vue', 'grille')
  const [tri, setTri] = useGarde<Tri>('tri', 'nom')
  const [q, setQ] = useState('')
  const [modeChoix, setModeChoix] = useState(false)
  const [choisis, setChoisis] = useState(new Set<string>())
  const [donne, setDonne] = useState<string[] | null>(null)
  const [nouveau, setNouveau] = useState(false)
  const [renomme, setRenomme] = useState<string[] | null>(null)
  const [deplace, setDeplace] = useState<string[] | null>(null)
  const [fini, setFini] = useState<Fini | null>(null)
  const [err, setErr] = useState('')
  const [survol, setSurvol] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const { envois, ajouter, oublier } = useEnvois(relire)
  useSessionTitle(accueil ? undefined : (racine?.label ?? nomDe(ici)))

  useEffect(() => {
    setQ('')
    setModeChoix(false)
    setChoisis(new Set())
    setNouveau(false)
    setErr('')
    setFini(null)
  }, [ici])

  const entrees = useMemo(() => {
    const m = q.trim().toLowerCase()
    return trier((liste?.entrees ?? []).filter((e) => !m || e.nom.toLowerCase().includes(m)), tri)
  }, [liste, q, tri])
  const fichiers = useMemo(() => entrees.filter((e) => e.genre !== 'dossier'), [entrees])
  const dossiers = (liste?.entrees.length ?? 0) - (liste?.entrees.filter((e) => e.genre !== 'dossier').length ?? 0)

  // Déposer n'importe où sur la page.
  const peut = !!liste?.ecriture
  useEffect(() => {
    if (!peut) return
    let n = 0
    const a = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const ev: Array<[string, (e: DragEvent) => void]> = [
      ['dragenter', (e) => a(e) && (n++, setSurvol(true))],
      ['dragleave', (e) => a(e) && --n <= 0 && ((n = 0), setSurvol(false))],
      ['dragover', (e) => a(e) && e.preventDefault()],
      ['drop', (e) => {
        if (!a(e)) return
        e.preventDefault()
        n = 0
        setSurvol(false)
        // Un dossier déposé n'a pas de contenu lisible ici : on ne prend que les vrais fichiers.
        const items = [...(e.dataTransfer!.items ?? [])]
        const l = [...e.dataTransfer!.files].filter((_, i) => !items[i]?.webkitGetAsEntry?.()?.isDirectory)
        if (l.length < e.dataTransfer!.files.length) setErr('Un dossier ne s’envoie pas d’un coup : fais-en un zip, ou dépose ses fichiers.')
        ajouter(ici, l)
      }],
    ]
    for (const [k, f] of ev) document.addEventListener(k, f as EventListener)
    return () => {
      for (const [k, f] of ev) document.removeEventListener(k, f as EventListener)
    }
  }, [peut, ici, ajouter])

  const termine = (f: Fini) => {
    setFini(f.mot || f.erreurs.length ? f : null)
    setErr('')
    setChoisis(new Set())
    setModeChoix(false)
    relire()
  }
  const jeter = (noms: string[]) =>
    act<Bilan & { ids: unknown[] }>('fichiers', 'jeter', { chemins: noms.map((n) => joindre(ici, n)) }).then(
      (b) => termine({ mot: b.faits.length ? `${b.faits.length === 1 ? `« ${nomDe(b.faits[0].de)} »` : combien(b.faits.length)} à la corbeille` : '', erreurs: b.erreurs, annuler: b.ids.length ? { action: 'restaurer', data: { ids: b.ids } } : undefined }),
      (e: Error) => setErr(e.message),
    )
  const annuler = (f: Fini) =>
    act<Bilan>('fichiers', f.annuler!.action, f.annuler!.data).then(
      (b) => termine({ mot: b.erreurs.length ? '' : 'C’est annulé', erreurs: b.erreurs }),
      (e: Error) => setErr(e.message),
    )
  // Une copie vers ce dossier vient de finir : la montrer.
  const copies = (etat?.travaux ?? []).filter((t) => t.fini && t.dossier === ici).map((t) => t.id).join()
  useEffect(() => {
    if (copies) relire()
  }, [copies]) // eslint-disable-line
  const resume = liste ? [dossiers && `${dossiers} dossier${dossiers > 1 ? 's' : ''}`, liste.entrees.length - dossiers && `${liste.entrees.length - dossiers} fichier${liste.entrees.length - dossiers > 1 ? 's' : ''}`].filter(Boolean).join(', ') : ''
  const seul = choisis.size === 1 ? liste?.entrees.find((e) => choisis.has(e.nom)) : undefined
  const total = [...(liste?.entrees ?? [])].reduce((s, e) => s + (choisis.has(e.nom) ? e.taille : 0), 0)

  return (
    <Pane title={racine?.label ?? nomDe(ici)} aside={resume || undefined} className="fi-main" flush>
      <div className="fi-barre">
        <a className="fi-retour" href={ici.includes('/') ? versFichier(parentDe(ici)) : '#/t/fichiers'} aria-label="Dossier au-dessus">
          <Icon name="back" />
        </a>
        <Fil chemin={ici} racines={etat?.racines} onAller={aller} />
        {!racine && <Etoile chemin={ici} on={!!etat?.favoris.includes(ici)} />}
      </div>
      <div className="fi-outils">
        <label className="fi-cherche">
          <Icon name="search" />
          <span className="sr">Chercher dans ce dossier</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && q.trim().length > 1 && navigate(versRecherche(q.trim()))} placeholder="Chercher dans ce dossier" enterKeyHint="search" />
        </label>
        <div className="fi-seg" role="group" aria-label="Trier par">
          {TRIS.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={tri === k} onClick={() => setTri(k)}>
              {l}
            </button>
          ))}
        </div>
        <div className="fi-seg" role="group" aria-label="Affichage">
          <button type="button" aria-pressed={vue === 'grille'} aria-label="Grille" title="Grille" onClick={() => setVue('grille')}>
            <Icon name="grid" />
          </button>
          <button type="button" aria-pressed={vue === 'liste'} aria-label="Liste" title="Liste" onClick={() => setVue('liste')}>
            <Icon name="list" />
          </button>
        </div>
        <Btn
          ghost
          onClick={() => {
            setModeChoix(!modeChoix)
            setChoisis(new Set())
          }}
        >
          {modeChoix ? 'Terminé' : 'Choisir'}
        </Btn>
        {peut && (
          <>
            <Btn ghost icon="folder" aria-label="Nouveau dossier" title="Nouveau dossier" onClick={() => setNouveau(!nouveau)} />
            <input ref={pick} type="file" multiple hidden aria-label="Fichiers à envoyer" onChange={(e) => (ajouter(ici, [...(e.target.files ?? [])]), (e.target.value = ''))} />
            <Btn icon="up" onClick={() => pick.current?.click()}>
              Envoyer
            </Btn>
          </>
        )}
      </div>
      {nouveau && <NouveauDossier dossier={ici} onFait={() => (setNouveau(false), relire())} />}
      {err && (
        <p role="alert" className="acterr fi-mot">
          {err}
        </p>
      )}
      {fini && (
        <div role="status" className="fi-mot fi-fini">
          <span>
            {fini.mot}
            {fini.erreurs.slice(0, 5).map((x) => (
              <span key={x} className="acterr">
                {x}
              </span>
            ))}
            {fini.erreurs.length > 5 && <span className="acterr">et {combien(fini.erreurs.length - 5, 'autre')}</span>}
          </span>
          {fini.annuler && (
            <Btn ghost icon="undo" onClick={() => void annuler(fini)}>
              Annuler
            </Btn>
          )}
          <button type="button" className="fi-fermer" aria-label="Fermer ce message" onClick={() => setFini(null)}>
            <Icon name="x" />
          </button>
        </div>
      )}
      {!!etat?.travaux.length && (
        <ul className="fi-envois" aria-label="Copies">
          {etat.travaux.map((t) => (
            <li key={t.id} className={t.erreur ? 'bad' : undefined}>
              <span className="fi-jauge" style={{ width: `${t.pct}%` }} />
              <b>
                {t.nom} → {nomDe(t.dossier)}
              </b>
              <span>{t.erreur ?? (t.fini ? `Copié${t.sautes ? `, sauf ${combien(t.sautes, 'fichier')} caché${t.sautes > 1 ? 's' : ''} ou protégé${t.sautes > 1 ? 's' : ''}` : ''}` : `Copie ${t.pct} %`)}</span>
              {!t.fini && (
                <button type="button" aria-label={t.erreur ? `Enlever ${t.nom} de la liste` : `Arrêter la copie de ${t.nom}`} onClick={() => void act('fichiers', 'arreter', { id: t.id }).catch(() => {})}>
                  <Icon name="x" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {q.trim().length > 1 && (
        <a className="fi-partout" href={versRecherche(q.trim())}>
          <Icon name="search" />
          Chercher « {q.trim()} » partout, même dans les documents
        </a>
      )}
      {envois.length > 0 && (
        <ul className="fi-envois" aria-label="Envois">
          {envois.map((x) => (
            <li key={x.id} className={x.erreur ? 'bad' : undefined}>
              <span className="fi-jauge" style={{ width: `${x.pct}%` }} />
              <b>{x.nom}</b>
              <span>{x.erreur ?? (x.fini ? 'Arrivé' : x.attend ? 'Réseau coupé, ça reprend tout seul…' : `${x.pct} %`)}</span>
              {x.erreur && (
                <button type="button" aria-label={`Enlever ${x.nom} de la liste`} onClick={() => oublier(x.id)}>
                  <Icon name="x" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {erreur ? (
        <div className="fi-rayons">
          <EmptyState icon="alert">{erreur}</EmptyState>
          <Btn icon="restart" onClick={relire}>
            Réessayer
          </Btn>
        </div>
      ) : entrees.length ? (
        <Rayons dossier={ici} entrees={entrees} vue={vue} choisis={choisis} modeChoix={modeChoix || choisis.size > 0} onChoisir={setChoisis} onTouche={peut ? (t, nom) => ((l) => (t === 'jeter' ? void jeter(l) : setRenomme(l)))(choisis.size ? entrees.filter((e) => choisis.has(e.nom)).map((e) => e.nom) : [nom]) : undefined} onOuvrir={(e) => aller(joindre(ici, e.nom))} onParent={() => ici.includes('/') && aller(parentDe(ici))} />
      ) : (
        <div className="fi-rayons">
          <EmptyState icon="folder">{charge ? 'Lecture du dossier…' : q ? 'Rien de ce nom dans ce dossier.' : 'Ce dossier est vide.'}</EmptyState>
        </div>
      )}
      {choisis.size > 0 && (
        <footer className="fi-pied">
          <span className="fi-infos">
            {choisis.size} choisi{choisis.size > 1 ? 's' : ''}
            {total ? ` · ${poids(total)}` : ''}
          </span>
          <Btn ghost onClick={() => (setChoisis(new Set()), setModeChoix(false))}>
            Annuler
          </Btn>
          {seul && (
            <a className="btn ghost" href={telecharger(joindre(ici, seul.nom), seul.genre)} download>
              <Icon name="down" />
              {seul.genre === 'dossier' ? 'Télécharger en zip' : 'Télécharger'}
            </a>
          )}
          {peut && (
            <Btn ghost icon="pen" onClick={() => setRenomme(entrees.filter((e) => choisis.has(e.nom)).map((e) => e.nom))}>
              Renommer
            </Btn>
          )}
          <Btn ghost icon="folder" onClick={() => setDeplace([...choisis])}>
            {peut ? 'Déplacer' : 'Copier vers…'}
          </Btn>
          {peut && (
            <Btn ghost icon="trash" onClick={() => void jeter([...choisis])}>
              Corbeille
            </Btn>
          )}
          <Btn icon="spark" onClick={() => setDonne([...choisis].map((n) => joindre(ici, n)))}>
            Donner à Claude
          </Btn>
        </footer>
      )}
      {survol && <div className="fi-depot">Dépose tes fichiers dans « {racine?.label ?? nomDe(ici)} »</div>}
      {fichier && (
        <Visionneuse
          dossier={ici}
          entrees={fichiers.some((e) => e.nom === fichier) ? fichiers : liste!.entrees.filter((e) => e.genre !== 'dossier')}
          nom={fichier}
          favori={!!etat?.favoris.includes(joindre(ici, fichier))}
          onAller={(n) => location.replace(versFichier(joindre(ici, n)))}
          onFermer={() => aller(ici)}
          onDonner={() => setDonne([joindre(ici, fichier)])}
          onChange={relire}
          onRenommer={peut ? () => setRenomme([fichier]) : undefined}
          onJeter={
            peut
              ? () => {
                  // Reste dans la visionneuse : la photo d'après, sinon celle d'avant.
                  const i = fichiers.findIndex((e) => e.nom === fichier)
                  const v = i >= 0 ? (fichiers[i + 1] ?? fichiers[i - 1]) : undefined
                  void jeter([fichier]).then(() => (v ? location.replace(versFichier(joindre(ici, v.nom))) : aller(ici)))
                }
              : undefined
          }
        />
      )}
      {renomme && (
        <Renommer
          dossier={ici}
          noms={renomme}
          existants={liste?.entrees.map((e) => e.nom) ?? []}
          onFermer={() => setRenomme(null)}
          onFini={(f, nouveau) => {
            termine(f)
            if (fichier) location.replace(versFichier(joindre(ici, nouveau)))
          }}
        />
      )}
      {deplace && <Deplacer dossier={ici} noms={deplace} ecriture={peut} onFermer={() => setDeplace(null)} onFini={termine} />}
      {donne && <Donner chemins={donne} dossier={ici} onFermer={() => setDonne(null)} />}
    </Pane>
  )
}
