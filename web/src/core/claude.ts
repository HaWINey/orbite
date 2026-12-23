/** Les mots de l'état d'une session Claude : les mêmes partout dans Orbite. */
import type { LiveState } from '../../../server/src/partage/sessions.ts'

/** « 14 s », « 6 min », « 2 h 05 ». */
export function dur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

/** La demande, en français : un titre et une phrase. */
export function askWords(state: LiveState, cwd?: string): { title: string; verb: string; what?: string; where?: string } {
  const p = state.prompt
  const tool = state.tool
  const first = p?.body[0]
  const isBash = /bash|command/i.test(p?.title ?? '') || tool?.name === 'Bash'
  if (isBash) return { title: 'Lancer cette commande ?', verb: 'exécuter', what: first ?? tool?.summary, where: cwd }
  const file = /(?:edit to|create|overwrite)\s+(.+?)\?/i.exec(p?.question ?? '')?.[1] ?? tool?.summary ?? first
  if (/make this edit|edit/i.test((p?.question ?? '') + (p?.title ?? ''))) return { title: 'Modifier ce fichier ?', verb: 'modifier', what: file }
  if (/create|write/i.test((p?.question ?? '') + (p?.title ?? ''))) return { title: 'Créer ce fichier ?', verb: 'créer', what: file }
  if (tool) return { title: `Utiliser ${tool.name} ?`, verb: 'utiliser', what: tool.summary || tool.name }
  return { title: p?.title || 'Claude attend ta permission', verb: '', what: p?.question }
}

/** Le texte d'état d'une session (tuile, pastille). `agents` : sous-agents au travail, même si Claude est au repos. */
export function stateText(state: LiveState, cwd?: string, agents = 0): string {
  if (state.kind === 'permission') {
    const a = askWords(state, cwd)
    return a.verb && a.what ? `Attend ta réponse : ${a.verb} ${a.what} ?` : 'Attend ta réponse'
  }
  if (state.kind === 'menu') return 'Attend ton choix'
  const n = `${agents} sous-agent${agents > 1 ? 's' : ''}`
  if (state.kind === 'working') return agents ? `Réfléchit… · ${n}` : 'Réfléchit…'
  if (state.kind === 'absent') return 'Session fermée'
  if (agents) return `${n} au travail`
  return 'Au repos'
}
