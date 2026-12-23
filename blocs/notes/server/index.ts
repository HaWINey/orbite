/**
 * Bloc Notes : des fichiers Markdown dans ~/.local/share/orbite/notes (ctx.dataDir), versionnés en git.
 * (Pas ~/orbite/notes : le déploiement fait un rsync --delete de ~/orbite et les effacerait.)
 *
 * Sujets :
 *   notes:liste          NoteResume[] (épinglées d'abord, puis les plus récentes)
 *   notes:note:<id>      Note | null  (texte complet + version, pour l'éditeur)
 * Actions (topic 'notes') :
 *   creer {texte?, epingle?, session?, conteneur?, projet?}  → {id}
 *   enregistrer {id, texte, version?}               → {version, modifie}   (refus si la note a changé ailleurs)
 *   epingler {id, epingle}                          → true
 *   lier {id, session?: string|null, conteneur?: string|null, projet?: string|null} → true
 *   chemin {id}                                     → string (le fichier, à joindre à un message pour Claude)
 *   supprimer {id}                                  → true
 *   chercher {q}                                    → [{id, titre, extrait}]
 * Réglages (config.blocs.notes) : delaiCommit (ms, défaut 4000) : calme avant de commiter une frappe.
 */
import { watch, type FSWatcher } from 'node:fs'
import type { BlocContext } from '../../../server/src/types.ts'
import { LIEN } from './format.ts'
import { Journal } from './journal.ts'
import { MAX, Notes, type Note } from './store.ts'

const NOTE = 'notes:note:'

function texteDe(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw new Error('Le texte d’une note doit être du texte.')
  if (v.length > MAX) throw new Error('Cette note est trop longue (256 Ko au plus).')
  return v
}

function lienDe(v: unknown, quoi: 'session' | 'conteneur' | 'projet'): string | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  if (typeof v !== 'string' || !LIEN.test(v)) {
    throw new Error(quoi === 'session' ? 'Nom de session invalide.' : quoi === 'projet' ? 'Projet invalide.' : 'Nom de conteneur invalide.')
  }
  return v
}

export async function register(ctx: BlocContext) {
  const dir = ctx.dataDir
  const notes = new Notes(dir)
  const journal = new Journal(ctx.run, dir, ctx.log, Number(ctx.blocConfig.delaiCommit ?? 4000))
  await journal.init()
  await notes.charger()

  const publierListe = () => ctx.hub.publish('notes:liste', notes.liste())
  const publierNote = (id: string) => ctx.hub.publish(NOTE + id, notes.get(id) ?? null)
  const publier = (n: Note) => {
    publierNote(n.id)
    publierListe()
  }

  ctx.hub.provide('notes:liste', () => notes.liste())
  ctx.hub.provide(NOTE, (topic) => notes.get(topic.slice(NOTE.length)) ?? null)

  ctx.hub.onAction('notes', 'creer', async (d = {}) => {
    const texte = texteDe(d.texte)
    const session = lienDe(d.session, 'session') ?? undefined
    const conteneur = lienDe(d.conteneur, 'conteneur') ?? undefined
    const projet = lienDe(d.projet, 'projet') ?? undefined
    const n = await notes.creer(texte, { epingle: d.epingle === true, session, conteneur, projet })
    publier(n)
    journal.noter(n.id, `Nouvelle note : ${n.titre}`, true)
    return { id: n.id }
  })

  ctx.hub.onAction('notes', 'enregistrer', async (d = {}) => {
    const texte = texteDe(d.texte)
    const version = typeof d.version === 'string' ? d.version : undefined
    const n = await notes.enregistrer(d.id, texte, version)
    if (!n) {
      const actuelle = notes.get(d.id)!
      return { version: actuelle.version, modifie: actuelle.modifie }
    }
    publier(n)
    journal.noter(n.id, `Modifie : ${n.titre}`)
    return { version: n.version, modifie: n.modifie }
  })

  ctx.hub.onAction('notes', 'epingler', async (d = {}) => {
    const n = await notes.regler(d.id, { epingle: d.epingle === true })
    publier(n)
    journal.noter(n.id + ':epingle', `${n.epingle ? 'Épingle' : 'Désépingle'} : ${n.titre}`, true)
    return true
  })

  ctx.hub.onAction('notes', 'lier', async (d = {}) => {
    const session = lienDe(d.session, 'session')
    const conteneur = lienDe(d.conteneur, 'conteneur')
    const projet = lienDe(d.projet, 'projet')
    const n = await notes.regler(d.id, { session, conteneur, projet })
    publier(n)
    const liens = [n.session && `session ${n.session}`, n.conteneur && `conteneur ${n.conteneur}`, n.projet && `projet ${n.projet}`].filter(Boolean).join(', ')
    journal.noter(n.id + ':lien', `Lie : ${n.titre}${liens ? ` → ${liens}` : ' (aucun lien)'}`, true)
    return true
  })

  ctx.hub.onAction('notes', 'chemin', (d = {}) => notes.fichier(d.id))

  ctx.hub.onAction('notes', 'supprimer', async (d = {}) => {
    const n = await notes.supprimer(d.id)
    publier(n)
    journal.noter(n.id, `Supprime : ${n.titre}`, true)
    return true
  })

  ctx.hub.onAction('notes', 'chercher', async (d = {}) => (typeof d.q === 'string' ? notes.chercher(d.q.slice(0, 200)) : []))

  // Une note écrite ou effacée à la main (terminal, git pull) apparaît aussi en direct.
  let veille: FSWatcher | null = null
  let relire: NodeJS.Timeout | null = null
  try {
    veille = watch(dir, (_e, f) => {
      if (f && (!String(f).endsWith('.md') || String(f).startsWith('.'))) return
      if (relire) clearTimeout(relire)
      relire = setTimeout(async () => {
        const avant = new Set(notes.liste().map((n) => n.id))
        if (!(await notes.charger().catch(() => false))) return
        publierListe()
        for (const id of new Set([...avant, ...notes.liste().map((n) => n.id)])) publierNote(id)
      }, 150)
      relire.unref()
    })
    veille.unref()
  } catch (e) {
    ctx.log(`notes : pas de veille du dossier (${(e as Error).message})`)
  }

  ctx.app.addHook('onClose', async () => {
    veille?.close()
    if (relire) clearTimeout(relire)
    await journal.vider()
  })
}
