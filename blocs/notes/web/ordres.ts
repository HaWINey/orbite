/** Ce que l'assistant peut faire avec les notes. */
import { getLink, lireSujet, navigate, sessionHref, trouver, type Assistant } from '@orbite/core'
import type { Note, NoteResume } from './types.ts'

const liste = async () => (await lireSujet<NoteResume[]>('notes:liste')) ?? []
async function laNote(nom: string): Promise<NoteResume> {
  const n = trouver(await liste(), (x) => x.titre, nom)
  if (!n) throw new Error(`Je ne trouve pas de note « ${nom} ».`)
  return n
}

export const assistant: Assistant = {
  contexte: async () => ({ titres: (await liste()).slice(0, 40).map((n) => n.titre) }),
  ordres: [
    {
      nom: 'notes_creer',
      quoi: 'Écrire une nouvelle note. C’est le choix par défaut pour « ajoute ça dans mes notes ».',
      champs: { texte: 'le texte complet ; la première ligne sert de titre' },
      faire: async ({ texte }) => {
        if (!texte) throw new Error('Dis-moi quoi écrire.')
        await getLink().act('notes', 'creer', { texte })
        return `C’est noté : « ${texte.split('\n')[0].slice(0, 90).replace(/\.$/, '')} ».`
      },
    },
    {
      nom: 'notes_completer',
      quoi: 'Ajouter une ligne à la fin d’une note qui existe, seulement si l’utilisateur nomme cette note.',
      champs: { note: 'le titre exact de la note', texte: 'ce qu’il faut ajouter' },
      faire: async ({ note, texte }) => {
        if (!texte) throw new Error('Dis-moi quoi écrire.')
        const { id } = await laNote(note ?? '')
        const n = await lireSujet<Note | null>(`notes:note:${id}`)
        if (!n) throw new Error('Je n’arrive pas à ouvrir cette note.')
        await getLink().act('notes', 'enregistrer', { id, texte: `${n.texte.trimEnd()}\n${texte}\n`, version: n.version })
        return `Ajouté à « ${n.titre} ».`
      },
    },
    {
      nom: 'notes_ouvrir',
      quoi: 'Ouvrir une note.',
      champs: { note: 'le titre exact de la note' },
      ouvre: true,
      faire: async ({ note }) => {
        const n = await laNote(note ?? '')
        navigate(sessionHref('notes', n.id))
        return `J’ouvre « ${n.titre} ».`
      },
    },
  ],
}
