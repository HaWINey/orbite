import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Btn, ConfirmButton, EmptyState, Icon, Pane, navigate, sessionHref, useAct, useSessionTitle, useTopic } from '@orbite/core'
import { nouvelleNote, quand } from './nouvelle.ts'
import { LIEN, type Note, type NoteResume, type Trouve } from './types.ts'

/** Délai de calme avant d'enregistrer une frappe. */
export const DELAI = 700

export const message = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  return m === 'déconnecté' ? 'Pas de lien avec le serveur : ton texte est gardé ici, réessaie dans un instant.' : m
}

/** Pleine page (#/s/notes/<id>) et onglet téléphone (#/t/notes, id vide) : la liste à gauche, l'éditeur à droite. */
export function Pleine({ id }: { id: string }) {
  return (
    <div className={`nb ${id ? 'nb-ouverte' : 'nb-aucune'}`}>
      <Liste courant={id} />
      {id ? (
        <EditeurPleine key={id} id={id} />
      ) : (
        <div className="nb-vide">
          <EmptyState icon="note">Choisis une note, ou crée-en une nouvelle.</EmptyState>
        </div>
      )}
    </div>
  )
}

/* ---------- La liste et la recherche ---------- */

function Liste({ courant }: { courant: string }) {
  const liste = useTopic<NoteResume[]>('notes:liste')
  const act = useAct()
  const [q, setQ] = useState('')
  const [trouves, setTrouves] = useState<Trouve[] | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)

  useEffect(() => {
    if (!q.trim()) {
      setTrouves(null)
      return
    }
    let vivant = true
    const t = setTimeout(async () => {
      try {
        const r = await act<Trouve[]>('notes', 'chercher', { q })
        if (vivant) setTrouves(r ?? [])
      } catch {
        if (vivant) setTrouves([])
      }
    }, 150)
    return () => {
      vivant = false
      clearTimeout(t)
    }
  }, [q, act])

  const parId = new Map((liste ?? []).map((n) => [n.id, n]))
  const items = trouves
    ? trouves.map((r) => ({ ...r, epingle: parId.get(r.id)?.epingle ?? false, modifie: parId.get(r.id)?.modifie }))
    : (liste ?? [])

  return (
    <Pane title="Notes" aside={liste ? String(liste.length) : undefined} className="nb-side" flush>
      <div className="nb-outils">
        <label className="nb-cherche">
          <Icon name="search" />
          <span className="sr">Chercher dans les notes</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher…" enterKeyHint="search" />
        </label>
        <Btn
          icon="plus"
          onClick={() => {
            setErreur(null)
            nouvelleNote().catch((e) => setErreur(message(e)))
          }}
        >
          Nouvelle
        </Btn>
      </div>
      {erreur && (
        <span role="alert" className="acterr nb-pad">
          {erreur}
        </span>
      )}
      <nav className="nb-liste" aria-label="Les notes">
        {liste === undefined && !trouves ? (
          <EmptyState icon="clock">Les notes arrivent…</EmptyState>
        ) : items.length === 0 ? (
          <EmptyState icon={trouves ? 'search' : 'note'}>{trouves ? 'Rien trouvé.' : 'Aucune note. Crée la première !'}</EmptyState>
        ) : (
          items.map((n) => (
            <a key={n.id} className="nb-item" href={sessionHref('notes', n.id)} aria-current={n.id === courant ? 'page' : undefined}>
              <span className="nb-t">
                {n.epingle && <Icon name="flag" label="épinglée" />}
                <b>{n.titre}</b>
                {n.modifie !== undefined && <small>{quand(n.modifie)}</small>}
              </span>
              {n.extrait && <span className="nb-x">{n.extrait}</span>}
            </a>
          ))
        )}
      </nav>
    </Pane>
  )
}

/* ---------- L'éditeur ---------- */

type Etat = { k: 'ok' | 'modifie' | 'envoi' | 'erreur' | 'conflit'; msg?: string; quand?: number }

function EditeurPleine({ id }: { id: string }) {
  useSessionTitle(useTopic<Note | null>(`notes:note:${id}`)?.titre || undefined) // la barre de session montre le titre, pas l'id
  return <Editeur id={id} />
}

/** `panneau` : l'éditeur est posé dans la page d'un autre bloc (retour à sa liste, note donnée à Claude). */
export function Editeur({ id, panneau }: { id: string; panneau?: { retour: () => void; donner?: () => void } }) {
  const note = useTopic<Note | null>(`notes:note:${id}`)
  const retour = panneau?.retour ?? (() => navigate('#/t/notes'))
  const act = useAct()
  const [texte, setTexte] = useState<string | null>(null)
  const [etat, setEtat] = useState<Etat>({ k: 'ok' })
  // Ce que l'écran sait, hors du rendu : le texte tapé, le dernier texte que le serveur a, sa version.
  const r = useRef({ texte: null as string | null, garde: null as string | null, version: undefined as string | undefined, timer: 0 as unknown as ReturnType<typeof setTimeout>, envoi: false })

  // Ce qui arrive du serveur ne remplace jamais une frappe pas encore enregistrée.
  useEffect(() => {
    if (!note) return
    const s = r.current
    if (s.texte === null || s.texte === s.garde) {
      s.texte = s.garde = note.texte
      s.version = note.version
      setTexte(note.texte)
      setEtat((e) => (e.k === 'ok' ? { k: 'ok', quand: note.modifie } : e))
    } else if (note.texte === s.texte) {
      s.garde = note.texte
      s.version = note.version
    }
  }, [note])

  const enregistrer = useCallback(
    async (forcer = false) => {
      const s = r.current
      clearTimeout(s.timer)
      if (s.texte === null || s.texte === s.garde || s.envoi) return
      s.envoi = true
      const envoi = s.texte
      setEtat({ k: 'envoi' })
      let ok = false
      try {
        const res = await act<{ version: string; modifie: number } | null>('notes', 'enregistrer', {
          id,
          texte: envoi,
          ...(forcer ? {} : { version: s.version }),
        })
        s.garde = envoi
        if (res?.version) s.version = res.version
        ok = true
        setEtat(s.texte === envoi ? { k: 'ok', quand: res?.modifie ?? Date.now() } : { k: 'modifie' })
      } catch (e) {
        const msg = message(e)
        setEtat({ k: /changé ailleurs/.test(msg) ? 'conflit' : 'erreur', msg })
      } finally {
        s.envoi = false
      }
      // On a continué à taper pendant l'envoi : on enregistre la suite.
      if (ok && s.texte !== s.garde) s.timer = setTimeout(() => void enregistrer(), DELAI)
    },
    [act, id],
  )

  // En quittant la note, en cachant l'app (iPhone) ou en fermant l'onglet : on enregistre tout de suite.
  useEffect(() => {
    const cache = () => {
      if (document.visibilityState === 'hidden') void enregistrer()
    }
    const quitte = () => void enregistrer()
    document.addEventListener('visibilitychange', cache)
    addEventListener('pagehide', quitte)
    return () => {
      document.removeEventListener('visibilitychange', cache)
      removeEventListener('pagehide', quitte)
      void enregistrer()
    }
  }, [enregistrer])

  if (note === null) {
    return (
      <div className="nb-vide">
        <EmptyState icon="alert">Cette note n’existe plus.</EmptyState>
        <Btn icon="back" onClick={retour}>
          Toutes les notes
        </Btn>
      </div>
    )
  }
  if (note === undefined || texte === null) {
    return (
      <div className="nb-vide">
        <EmptyState icon="clock">Ouverture de la note…</EmptyState>
      </div>
    )
  }

  const changer = (v: string) => {
    const s = r.current
    s.texte = v
    setTexte(v)
    if (etat.k !== 'conflit') setEtat((e) => (e.k === 'erreur' || e.k === 'conflit' ? e : { k: 'modifie' }))
    clearTimeout(s.timer)
    if (etat.k !== 'conflit') s.timer = setTimeout(() => void enregistrer(), DELAI)
  }

  const recharger = () => {
    const s = r.current
    clearTimeout(s.timer)
    s.texte = s.garde = note.texte
    s.version = note.version
    setTexte(note.texte)
    setEtat({ k: 'ok', quand: note.modifie })
  }

  return (
    <Pane title={note.titre} className="nb-ed" aside={<Statut etat={etat} />} flush>
      <div className="nb-barre">
        {panneau ? (
          <Btn ghost icon="back" onClick={retour}>
            Notes
          </Btn>
        ) : (
          <a className="nb-retour" href="#/t/notes">
            <Icon name="back" />
            Notes
          </a>
        )}
        {panneau?.donner && (
          <Btn
            icon="spark"
            disabled={!texte.trim()}
            onClick={async () => {
              await enregistrer()
              panneau.donner!()
            }}
          >
            Donner à Claude
          </Btn>
        )}
        <ActEpingle note={note} />
        <Liens note={note} court={!!panneau} />
        <span className="nb-fin">
          <ConfirmButton
            confirm="Supprimer cette note ?"
            yes="Supprimer"
            ghost
            icon="x"
            onConfirm={async () => {
              try {
                await act('notes', 'supprimer', { id })
                retour()
              } catch (e) {
                setEtat({ k: 'erreur', msg: message(e) })
              }
            }}
          >
            Supprimer
          </ConfirmButton>
        </span>
      </div>
      {(etat.k === 'erreur' || etat.k === 'conflit') && (
        <div role="alert" className="nb-alerte">
          <span>{etat.msg}</span>
          {etat.k === 'conflit' ? (
            <>
              <Btn onClick={recharger}>Recharger</Btn>
              <Btn ghost onClick={() => void enregistrer(true)}>
                Garder ma version
              </Btn>
            </>
          ) : (
            <Btn onClick={() => void enregistrer()}>Réessayer</Btn>
          )}
        </div>
      )}
      <textarea
        className="nb-texte"
        data-keep-esc
        aria-label={`Texte de la note ${note.titre}`}
        value={texte}
        onChange={(e) => changer(e.target.value)}
        onBlur={() => void enregistrer()}
        placeholder={'# Titre\nÉcris ici. La première ligne devient le titre.'}
        autoFocus={texte === ''}
        spellCheck
        autoCapitalize="sentences"
      />
    </Pane>
  )
}

function Statut({ etat }: { etat: Etat }) {
  const txt =
    etat.k === 'envoi'
      ? 'enregistrement…'
      : etat.k === 'modifie'
        ? 'modifiée'
        : etat.k === 'ok'
          ? etat.quand
            ? `enregistrée · ${quand(etat.quand)}`
            : 'enregistrée'
          : 'pas enregistrée'
  return (
    <span className="nb-statut" aria-live="polite">
      {txt}
    </span>
  )
}

function ActEpingle({ note }: { note: Note }) {
  const act = useAct()
  const [erreur, setErreur] = useState<string | null>(null)
  return (
    <>
      <Btn
        ghost
        icon="flag"
        aria-pressed={note.epingle}
        className={note.epingle ? 'nb-on' : undefined}
        onClick={() => {
          setErreur(null)
          act('notes', 'epingler', { id: note.id, epingle: !note.epingle }).catch((e) => setErreur(message(e)))
        }}
      >
        {note.epingle ? 'Épinglée' : 'Épingler'}
      </Btn>
      {erreur && (
        <span role="alert" className="acterr">
          {erreur}
        </span>
      )}
    </>
  )
}

/** `court` : dans un panneau, sans le formulaire (session, conteneur). */
function Liens({ note, court }: { note: Note; court?: boolean }) {
  const act = useAct()
  const projets = useTopic<{ projets: Array<{ id: string; name: string }> }>('projets:etat')?.projets
  const [ouvert, setOuvert] = useState(false)
  const [session, setSession] = useState('')
  const [conteneur, setConteneur] = useState('')
  const [erreur, setErreur] = useState<string | null>(null)

  const envoyer = async (data: Record<string, string | null>) => {
    setErreur(null)
    try {
      await act('notes', 'lier', { id: note.id, ...data })
      return true
    } catch (e) {
      setErreur(message(e))
      return false
    }
  }
  const soumettre = async (e: FormEvent) => {
    e.preventDefault()
    const s = session.trim()
    const c = conteneur.trim()
    if ((s && !LIEN.test(s)) || (c && !LIEN.test(c))) {
      setErreur('Un nom, sans espace : lettres, chiffres, « - », « _ » ou « . ».')
      return
    }
    if (!s && !c) return setOuvert(false)
    if (await envoyer({ ...(s ? { session: s } : {}), ...(c ? { conteneur: c } : {}) })) {
      setOuvert(false)
      setSession('')
      setConteneur('')
    }
  }

  return (
    <>
      {note.session && (
        <span className="chip nb-lien">
          <Icon name="term" />
          <a href={sessionHref('term', note.session)}>{note.session}</a>
          <button type="button" aria-label={`Délier la session ${note.session}`} onClick={() => void envoyer({ session: null })}>
            <Icon name="x" />
          </button>
        </span>
      )}
      {note.conteneur && (
        <span className="chip nb-lien">
          <Icon name="box" />
          <a href={sessionHref('docker', note.conteneur)}>{note.conteneur}</a>
          <button type="button" aria-label={`Délier le conteneur ${note.conteneur}`} onClick={() => void envoyer({ conteneur: null })}>
            <Icon name="x" />
          </button>
        </span>
      )}
      {note.projet && (
        <span className="chip nb-lien">
          <Icon name="folder" />
          <a href={sessionHref('projets', note.projet)}>{projets?.find((p) => p.id === note.projet)?.name ?? note.projet}</a>
          <button type="button" aria-label={`Sortir la note du projet ${note.projet}`} onClick={() => void envoyer({ projet: null })}>
            <Icon name="x" />
          </button>
        </span>
      )}
      {court ? null : ouvert ? (
        <form className="nb-lier" onSubmit={soumettre}>
          <input aria-label="Session tmux" placeholder="session" value={session} onChange={(e) => setSession(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus />
          <input aria-label="Conteneur Docker" placeholder="conteneur" value={conteneur} onChange={(e) => setConteneur(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <Btn type="submit">Lier</Btn>
          <Btn ghost onClick={() => setOuvert(false)}>
            Annuler
          </Btn>
        </form>
      ) : (
        <Btn ghost icon="plus" onClick={() => setOuvert(true)}>
          Lier
        </Btn>
      )}
      {erreur && (
        <span role="alert" className="acterr">
          {erreur}
        </span>
      )}
    </>
  )
}
