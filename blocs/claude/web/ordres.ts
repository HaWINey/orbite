/** Ce que l'assistant peut faire avec les sessions Claude ouvertes. */
import { getLink, lireSujet, navigate, sessionHref, stateText, trouver, type Assistant } from '@orbite/core'
import type { SessionSummary } from '../server/types.ts'

const sessions = async () => (await lireSujet<SessionSummary[]>('claude:sessions')) ?? []
async function laSession(nom: string): Promise<SessionSummary> {
  const l = await sessions()
  const s = l.find((x) => x.id === nom) ?? trouver(l, (x) => `${x.id} ${x.title ?? ''}`, nom)
  if (!s) throw new Error(`Je ne trouve pas de session Claude « ${nom} ».`)
  return s
}

export const assistant: Assistant = {
  contexte: async () => (await sessions()).map((s) => ({ session: s.id, sujet: s.title, etat: stateText(s.state, s.cwd, s.agents) })),
  ordres: [
    {
      nom: 'claude_ouvrir',
      quoi: 'Ouvrir une session Claude déjà en cours.',
      champs: { session: 'le champ « session » du contexte claude' },
      ouvre: true,
      faire: async ({ session }) => {
        const s = await laSession(session ?? '')
        navigate(sessionHref('claude', s.id))
        return `J’ouvre ${s.title ?? s.id}.`
      },
    },
    {
      nom: 'claude_ecrire',
      quoi: 'Envoyer un message à une session Claude Code en cours, quand l’utilisateur dit « dis à Claude de… » ou « demande à Claude de… ». S’il y a plusieurs sessions et qu’il n’a pas dit laquelle, demande-lui.',
      champs: { session: 'le champ « session » du contexte claude', message: 'le message, dans ses mots' },
      confirmer: (c) => `Envoyer à ${c.session ?? 'Claude'} : « ${c.message ?? ''} » ?`,
      faire: async ({ session, message }) => {
        if (!message) throw new Error('Dis-moi quoi écrire.')
        // Le nom confirmé, exactement : jamais une session qui lui ressemble.
        if (!(await sessions()).some((s) => s.id === session)) throw new Error(`La session « ${session ?? ''} » n’est pas ouverte.`)
        await getLink().act('claude', 'send', { session, text: message })
        return `Envoyé à ${session}.`
      },
    },
  ],
}
