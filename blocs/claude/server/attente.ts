/**
 * Les messages que l’utilisateur garde pour « quand Claude aura fini » : une liste par session tmux, gardée sur le disque
 * (un redémarrage d'Orbite n'en perd aucun). Ici, seulement la liste ; l'envoi se décide dans index.ts.
 *
 * `conv` : la conversation à qui le message était destiné. Si la session a été fermée puis rouverte entre-temps, rien
 * ne part tout seul (le même nom tmux peut servir à une autre conversation) : l’utilisateur choisit.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type Garde = { id: string; text: string; ts: number; conv?: string; rouverte?: boolean }

const MAX = 20
const VIEUX = 14 * 24 * 3600_000

export class Attente {
  private listes = new Map<string, Garde[]>()
  private n = 0

  constructor(
    private file: string,
    private now: () => number = Date.now,
  ) {
    if (!existsSync(file)) return
    try {
      const lu = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Garde[]>
      for (const [s, l] of Object.entries(lu)) {
        const bons = Array.isArray(l) ? l.filter((g) => typeof g?.id === 'string' && typeof g.text === 'string' && now() - g.ts < VIEUX) : []
        if (bons.length) this.listes.set(s, bons)
      }
    } catch {
      /* fichier abîmé : on repart à vide */
    }
  }

  liste(session: string): Garde[] {
    return this.listes.get(session) ?? []
  }

  ajoute(session: string, text: string, conv?: string): Garde {
    const l = this.liste(session)
    if (l.length >= MAX) throw new Error(`Déjà ${MAX} messages en attente : retires-en un d’abord.`)
    const g: Garde = { id: `${this.now().toString(36)}-${++this.n}`, text, ts: this.now(), ...(conv && { conv }) }
    this.mets(session, [...l, g])
    return g
  }

  /** Sort un message de la liste : celui qui l'a pris est le seul à pouvoir l'envoyer. */
  prends(session: string, id: string): Garde {
    const l = this.liste(session)
    const g = l.find((x) => x.id === id)
    if (!g) throw new Error('Ce message est déjà parti.')
    this.mets(session, l.filter((x) => x !== g))
    return g
  }

  /** L'envoi a échoué : le message reprend sa place. */
  remets(session: string, g: Garde) {
    this.mets(session, [...this.liste(session), g].sort((a, b) => a.ts - b.ts))
  }

  /** La session s'est fermée, ou une autre conversation a pris son nom : plus rien ne part tout seul. */
  retiens(session: string, si: (g: Garde) => boolean = () => true) {
    const l = this.liste(session)
    if (l.some((g) => !g.rouverte && si(g))) this.mets(session, l.map((g) => (si(g) ? { ...g, rouverte: true } : g)))
  }

  private mets(session: string, l: Garde[]) {
    if (l.length) this.listes.set(session, l)
    else this.listes.delete(session)
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.listes)), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
}
