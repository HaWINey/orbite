/**
 * Claude pour un travail de fond, par l'abonnement de l’utilisateur (`claude -p`) : sans outils, sans réglages, sans mémoire, dans un dossier vide.
 * Ce qu'il répond est une donnée : celui qui appelle vérifie tout.
 */
import { accessSync, constants } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Run } from '../types.ts'

/** Une panne, avec une phrase pour l’utilisateur. */
export class ErreurIa extends Error {}

function trouve(reglage: string): string | null {
  if (reglage) return reglage
  // ~/.local/bin est absent du PATH du service.
  for (const d of [join(homedir(), '.local/bin'), ...(process.env.PATH ?? '').split(delimiter).filter(Boolean)]) {
    try {
      accessSync(join(d, 'claude'), constants.X_OK)
      return join(d, 'claude')
    } catch {
      /* le suivant */
    }
  }
  return null
}

function traduis(t: string): string {
  if (/limit|quota|\b429\b|out of (?:extra )?usage/i.test(t)) return 'La limite de ton abonnement Claude est atteinte.'
  if (/log ?in|logged|auth|\b401\b|\b403\b|credential|api key/i.test(t)) return 'Claude n’est plus connecté sur le serveur. Ouvre une session Claude et refais /login.'
  return 'Claude n’a pas pu répondre.'
}

/** Des données dans une demande : du JSON entre balises, qu'un texte ne peut pas refermer. */
export const donnees = (nom: string, x: unknown) => `<${nom}>\n${JSON.stringify(x).replace(/</g, '\\u003c')}\n</${nom}>`

export type Demande = (systeme: string, demande: string, schema: object) => Promise<unknown>

export function makeDemande(o: { run: Run; log: (m: string) => void; dossier: string; programme?: string; modele: string; delai: number }): Demande {
  return async (systeme, demande, schema) => {
    const programme = trouve(o.programme ?? '')
    if (!programme) throw new ErreurIa('Je ne trouve pas Claude sur le serveur.')
    await mkdir(o.dossier, { recursive: true })
    // L'abonnement seulement : une clé d'API qui traînerait dans l'environnement serait facturée.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === 'CLAUDE_CONFIG_DIR' || !/^(?:ANTHROPIC_|CLAUDE)/.test(k)))
    let r: Awaited<ReturnType<Run>>
    try {
      // La demande passe par l'entrée : trop longue pour un argument.
      r = await o.run(
        programme,
        [
          '-p', '--model', o.modele, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
          '--system-prompt', systeme, '--output-format', 'json', '--json-schema', JSON.stringify(schema),
        ],
        { cwd: o.dossier, env, timeout: o.delai, maxBuffer: 8e6, input: demande, killGroup: true },
      )
    } catch (e) {
      const code = (e as { code?: unknown }).code
      o.log(`Claude : ${typeof code === 'string' ? code : 'erreur'}`)
      throw new ErreurIa(code === 'ETIMEDOUT' ? 'Claude n’a pas répondu à temps.' : 'Claude n’a pas pu répondre.')
    }
    let j: { is_error?: unknown; result?: unknown; structured_output?: unknown } | null = null
    try {
      j = JSON.parse(r.stdout)
    } catch {
      /* traité juste après */
    }
    if (r.code !== 0 || j?.is_error) {
      const m = traduis(`${typeof j?.result === 'string' ? j.result : ''} ${r.stderr.slice(0, 2000)}`)
      o.log(`Claude : code ${r.code} (${m})`)
      throw new ErreurIa(m)
    }
    if (!j?.structured_output || typeof j.structured_output !== 'object') throw new ErreurIa('Claude a envoyé une réponse illisible.')
    return j.structured_output
  }
}
