import { accessSync, constants } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { Refus, uneLigne } from './manifestes.ts'

/**
 * Claude, par l'abonnement de l’utilisateur (`claude -p`), sans outils, sans réglages et sans mémoire, dans un dossier vide.
 * Une demande à la fois. Ce qu'il répond est une donnée : celui qui appelle vérifie tout.
 */

export const MODELE = 'claude-sonnet-5-6'
const DELAI = 90_000
/** Une demande en cours et deux qui attendent : au-delà, on refuse tout de suite. */
const FILE_MAX = 3

/** Une panne de Claude, avec une phrase pour l’utilisateur. */
export class ErreurClaude extends Refus {}

/** Le réglage, sinon ~/.local/bin (absent du PATH du service), sinon le PATH. null : introuvable. */
export function trouveClaude(reglage: string, maison = homedir(), chemins = process.env.PATH ?? ''): string | null {
  if (reglage) return reglage
  for (const f of [join(maison, '.local/bin/claude'), ...chemins.split(delimiter).filter(Boolean).map((d) => join(d, 'claude'))]) {
    try {
      accessSync(f, constants.X_OK)
      return f
    } catch {
      /* le suivant */
    }
  }
  return null
}

/** Des données dans une demande : du JSON entre balises, qu'un titre ne peut pas refermer. */
export const donnees = (nom: string, x: unknown) => `<${nom}>\n${JSON.stringify(x).replace(/</g, '\\u003c')}\n</${nom}>`

/** Un texte de Claude pour l'écran : une ligne, court, sans tiret long. */
export function propre(x: unknown, max: number): string {
  if (typeof x !== 'string') return ''
  const s = uneLigne(x).replace(/\s*[—–]\s*/g, ', ')
  const l = [...s]
  return l.length <= max ? s : `${l.slice(0, max - 1).join('').trimEnd()}…`
}

function traduis(texte: string): string {
  if (/limit|quota|rate.?limit|\b429\b|out of (?:extra )?usage/i.test(texte)) return 'La limite de ton abonnement Claude est atteinte. Réessaie plus tard.'
  if (/log ?in|logged|auth|\b401\b|\b403\b|credential|api key/i.test(texte)) return 'Claude n’est plus connecté sur le serveur. Ouvre une session Claude et refais /login.'
  if (/overloaded|\b5\d\d\b|connection|network|fetch failed|ECONN|ENOTFOUND/i.test(texte)) return 'Claude ne répond pas en ce moment. Réessaie dans quelques minutes.'
  return 'Claude n’a pas pu répondre. Réessaie dans un moment.'
}

export type Claude = ReturnType<typeof makeClaude>

export function makeClaude(o: { run: BlocContext['run']; now: () => number; log: (m: string) => void; dossier: string; programme: string }) {
  let queue: Promise<unknown> = Promise.resolve()
  let nombre = 0

  async function lance(systeme: string, demande: string, schema: object, reste: number): Promise<unknown> {
    const programme = trouveClaude(o.programme)
    if (!programme) throw new ErreurClaude('Je ne trouve pas Claude sur le serveur.')
    await mkdir(o.dossier, { recursive: true })
    // L'abonnement seulement : une clé d'API qui traînerait dans l'environnement serait facturée.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === 'CLAUDE_CONFIG_DIR' || !/^(?:ANTHROPIC_|CLAUDE)/.test(k)))
    let r: Awaited<ReturnType<BlocContext['run']>>
    try {
      r = await o.run(
        programme,
        [
          '-p', demande, '--model', MODELE, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
          '--system-prompt', systeme, '--output-format', 'json', '--json-schema', JSON.stringify(schema),
        ],
        { cwd: o.dossier, env, timeout: reste, maxBuffer: 4e6, input: '', killGroup: true },
      )
    } catch (e) {
      // Jamais le message complet : il peut contenir la demande.
      const code = (e as { code?: unknown }).code
      o.log(`Claude : ${typeof code === 'string' ? code : 'erreur'}`)
      if (code === 'ETIMEDOUT') throw new ErreurClaude('Claude n’a pas répondu à temps. Réessaie dans un moment.')
      if (code === 'ENOENT' || code === 'EACCES') throw new ErreurClaude('Je ne trouve pas Claude sur le serveur.')
      throw new ErreurClaude('Claude n’a pas pu répondre. Réessaie dans un moment.')
    }
    let j: { is_error?: unknown; subtype?: unknown; result?: unknown; structured_output?: unknown } | null = null
    try {
      j = JSON.parse(r.stdout)
    } catch {
      /* traité juste après */
    }
    if (r.code !== 0 || j?.is_error) {
      const m = traduis(`${typeof j?.result === 'string' ? j.result : ''} ${j ? '' : r.stdout.slice(0, 2000)} ${r.stderr.slice(0, 2000)}`)
      o.log(`Claude : code ${r.code}, ${String(j?.subtype ?? 'sans détail').slice(0, 60)} (${m})`)
      throw new ErreurClaude(m)
    }
    if (!j?.structured_output || typeof j.structured_output !== 'object') {
      o.log('Claude : réponse illisible')
      throw new ErreurClaude('Claude a envoyé une réponse illisible. Réessaie.')
    }
    return j.structured_output
  }

  return {
    /** `delai` couvre l'attente de son tour et la réponse. Rend `structured_output`, à vérifier. */
    async demande(systeme: string, demande: string, schema: object, delai = DELAI): Promise<unknown> {
      if (nombre >= FILE_MAX) throw new ErreurClaude('Claude travaille déjà sur d’autres demandes. Attends un peu.')
      nombre++
      const limite = o.now() + delai
      let parti = false
      const tour = queue.then(() => {
        parti = true
        const reste = limite - o.now()
        if (reste < Math.min(5_000, delai)) throw new ErreurClaude('Claude travaille déjà sur une autre demande. Attends un peu.')
        return lance(systeme, demande, schema, reste)
      })
      queue = tour.catch(() => {}).then(() => void nombre--)
      let t: NodeJS.Timeout | undefined
      const trop = new Promise<never>((_, non) => {
        t = setTimeout(() => !parti && non(new ErreurClaude('Claude travaille déjà sur une autre demande. Attends un peu.')), delai)
      })
      try {
        return await Promise.race([tour, trop])
      } finally {
        clearTimeout(t)
      }
    },
  }
}
