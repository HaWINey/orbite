/**
 * Bloc Projets : un dossier de travail + une mémoire commune + ses conversations Claude.
 *
 * - sujet 'projets:etat' : Etat ; 'projets:liste:<projet|sans>' : Conv[]
 * - actions 'projets' : creer {name, cwd?}, retirer {id}, ordonner {ids}, ouvrir {id}, reprendre {conv}, supprimer {conv | session},
 *   cacher {cle} / montrer {cle} (onglet de la barre du haut ; la session reste ouverte),
 *   restaurer {key}, ranger {conv, projet|null}, memoire {id}, memoire-ecrire {id, text, avant}, corbeille
 * Réglages : claudeHome, tmuxSocket (tests), intervalle (5000 ms).
 */
import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { findClaudePanes, Tmux, type ClaudePane } from '../../../server/src/partage/claude.ts'
import type { CloseRequest, OpenRequest } from '../../../server/src/partage/sessions.ts'
import { contexte, Convs, slug, Store } from './store.ts'
import type { Conv, Etat, Projet } from './types.ts'

const DEPART: Array<[string, string]> = [
  ['Orbite', join(homedir(), 'orbite')],
]

export async function register(ctx: BlocContext): Promise<void> {
  const cfg = ctx.blocConfig
  const claudeHome = String(cfg.claudeHome ?? join(homedir(), '.claude'))
  const tmux = new Tmux(ctx.run, cfg.tmuxSocket ? String(cfg.tmuxSocket) : undefined)
  const store = new Store(ctx.dataDir)
  const convs = new Convs(claudeHome, join(ctx.dataDir, 'corbeille'))
  if (store.neuf && cfg.depart !== false) {
    for (const [name, cwd] of DEPART) {
      if (!existsSync(cwd)) continue
      store.add(name, cwd, `# Mémoire du projet ${name}\n\n## Où on en est\n\n## Décisions\n\n## À faire\n`)
    }
  }

  let all: Conv[] = []
  let dernier: Etat | null = null
  let panes: ClaudePane[] = []
  async function scan() {
    const [list, p, tous] = await Promise.all([convs.list(), findClaudePanes(tmux, ctx.run, { claudeHome }), tmux.listPanes()])
    panes = p
    const live = new Map(p.filter((x) => x.sessionId).map((x) => [x.sessionId!, x.session]))
    for (const [id, name] of live) {
      // « Orbite » ou « claude-orbite », ouverte à la main n'importe où : c'est quand même le projet Orbite.
      const projet = store.sessionProjet(name) ?? store.parNom(name)
      if (projet && !store.has(id)) store.assign(id, projet)
    }
    // Session fermée, ou autre conversation sous le même nom : son onglet n'est plus caché.
    for (const [cle, conv] of tous.length ? Object.entries(store.caches()) : []) {
      const nom = cle.replace(/^t:/, '')
      const la = p.find((x) => x.session === cle)?.sessionId
      if (!tous.some((x) => x.session === nom) || (conv && la && la !== conv)) store.cache(cle, null)
    }
    let titres: Record<string, string> = {}
    ctx.events.emit('claude:titres', { done: (t: Record<string, string>) => (titres = t) })
    all = list.map((c) => ({ ...c, title: titres[c.id] ?? c.title, live: live.get(c.id), projet: store.projetOf(c) }))
    const sessions: Etat['sessions'] = {}
    for (const x of p) {
      const c = all.find((c) => c.id === x.sessionId)
      // Pas encore de conversation (rien d'écrit) : le projet d'où la session a été ouverte, sinon celui du dossier.
      const projet = c ? c.projet : (store.sessionProjet(x.session) ?? store.parNom(x.session) ?? store.list().find((y) => y.cwd === x.cwd)?.id)
      sessions[x.session] = { projet, conv: c?.id, title: c?.title }
    }
    const etat: Etat = {
      sessions,
      caches: Object.keys(store.caches()),
      projets: store.list().map((x) => {
        const mine = all.filter((c) => c.projet === x.id)
        return { ...x, count: mine.length, live: mine.filter((c) => c.live).length, at: mine[0]?.at ?? x.createdAt, recentes: mine.filter((c) => !c.live).slice(0, 3).map(({ id, title, at }) => ({ id, title, at })) }
      }),
      sans: all.filter((c) => !c.projet).length,
      corbeille: (await convs.corbeille()).length,
    }
    dernier = etat
    ctx.hub.publish('projets:etat', etat)
    for (const id of [...store.list().map((x) => x.id), 'sans']) ctx.hub.publish(`projets:liste:${id}`, listOf(id))
    return etat
  }
  const listOf = (id: string) => all.filter((c) => (id === 'sans' ? !c.projet : c.projet === id)).slice(0, 300)
  let busy: Promise<Etat> | null = null
  const loop = () => (busy ??= scan().finally(() => (busy = null)))
  const fresh = async () => {
    await busy?.catch(() => {})
    return loop()
  }
  void loop().catch((e) => ctx.log(`scan : ${(e as Error).message}`))
  // Une page qui s'ouvre voit tout de suite le dernier état connu ; le relevé suivant la met à jour.
  ctx.hub.provide('projets:etat', async () => {
    if (!dernier) return loop()
    void loop().catch(() => {})
    return dernier
  })
  ctx.hub.provide('projets:liste', async (t) => (await (dernier ? null : loop()), listOf(t.slice('projets:liste:'.length))))
  const timer = setInterval(() => {
    if (ctx.hub.watched('projets') > 0) void loop().catch((e) => ctx.log(`scan : ${(e as Error).message}`))
  }, Number(cfg.intervalle ?? 5000))
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))

  /** Le bloc terminal ouvre et ferme les sessions tmux (lui seul les connaît et les recrée). */
  function ask(ev: 'terminal:ouvrir', q: Omit<OpenRequest, 'done' | 'fail'>): Promise<{ name: string }>
  function ask(ev: 'terminal:fermer', q: Omit<CloseRequest, 'done' | 'fail'>): Promise<{ name: string }>
  function ask(ev: string, q: object): Promise<{ name: string }> {
    return new Promise((done, fail) => {
      if (!ctx.events.emit(ev, { ...q, done, fail })) fail(new Error('Le bloc Terminal est éteint.'))
    })
  }

  async function open(p: Projet, resume?: Conv, premier?: string) {
    const recent = all.filter((c) => c.projet === p.id && c.id !== resume?.id).slice(0, 15)
    const file = join(store.dir(p), 'CONTEXTE.md')
    await mkdir(store.dir(p), { recursive: true })
    await writeFile(file, contexte(p, store.memoire(p), recent.map((c) => ({ ...c, file: convs.file(c) }))), { mode: 0o600 })
    const taken = new Set((await tmux.listPanes()).map((x) => x.session))
    let name = `claude-${p.id}`
    for (let i = 2; taken.has(name); i++) name = `claude-${p.id}-${i}`
    // Claude ne reprend une conversation que depuis le dossier où elle a commencé.
    const cwd = resume?.cwd || p.cwd
    // Pas de --add-dir : Claude redemanderait à chaque session s'il peut faire confiance au dossier de la mémoire.
    const args = ['--append-system-prompt-file', file, ...(resume ? ['--resume', resume.id] : [])]
    store.session(name, p.id)
    store.cache(name, null)
    const r = await ask('terminal:ouvrir', { name, cwd, args, ...(premier && { premier }) })
    void fresh().catch(() => {})
    return { session: r.name }
  }
  const convOf = async (id: unknown): Promise<Conv> => {
    await fresh()
    const c = all.find((x) => x.id === id)
    if (!c) throw new Error('Conversation introuvable.')
    return c
  }

  /** Tapé dans un shell comme argument de « claude » : une seule ligne, et jamais pris pour une option. */
  const premierMessage = (v: unknown): string | undefined => {
    if (v === undefined) return undefined
    // eslint-disable-next-line no-control-regex
    const t = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim() : ''
    if (!t) throw new Error('Message vide.')
    if (t.length > 3000) throw new Error('Message trop long.')
    return /^[-/!#]/.test(t) ? `Demande : ${t}` : t
  }

  const on = (a: string, fn: (d: any) => unknown) => ctx.hub.onAction('projets', a, fn)
  on('creer', async (d) => {
    const name = String(d?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!slug(name)) throw new Error('Donne un nom au projet.')
    const raw = String(d?.cwd ?? '').trim()
    let cwd: string
    if (!raw) {
      cwd = join(homedir(), 'projets', slug(name))
      await mkdir(cwd, { recursive: true })
    } else {
      const x = raw.startsWith('~') ? join(homedir(), raw.slice(1)) : raw
      if (!isAbsolute(x)) throw new Error('Donne un chemin complet (ex. /docker/crm ou ~/projets/site).')
      cwd = resolve(x)
      if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error(`Dossier introuvable : ${cwd}`)
    }
    const p = store.add(name, cwd)
    await fresh()
    return p
  })
  on('retirer', async (d) => {
    store.remove(store.get(d?.id))
    await fresh()
    return { ok: true }
  })
  on('ordonner', async (d) => {
    if (!Array.isArray(d?.ids) || !d.ids.every((x: unknown) => typeof x === 'string')) throw new Error('Ordre invalide.')
    store.order(d.ids)
    await fresh()
    return { ok: true }
  })
  const barre = (cle: unknown, conv: string | null) => {
    if (typeof cle !== 'string' || !cle || cle.length > 200) throw new Error('Onglet inconnu.')
    store.cache(cle, conv)
    // Tout de suite à l'écran, sans attendre le prochain relevé.
    if (dernier) ctx.hub.publish('projets:etat', (dernier = { ...dernier, caches: Object.keys(store.caches()) }))
    return { ok: true }
  }
  on('cacher', (d) => barre(d?.cle, panes.find((x) => x.session === d?.cle)?.sessionId ?? ''))
  on('montrer', (d) => barre(d?.cle, null))
  on('ouvrir', async (d) => {
    await fresh()
    return open(store.get(d?.id), undefined, premierMessage(d?.texte))
  })
  on('reprendre', async (d) => {
    const c = await convOf(d?.conv)
    if (c.live) return { session: c.live }
    if (c.projet) return open(store.get(c.projet), c)
    const r = await ask('terminal:ouvrir', { cwd: c.cwd, args: ['--resume', c.id] })
    return { session: r.name }
  })
  on('ranger', async (d) => {
    const c = await convOf(d?.conv)
    store.assign(c.id, d?.projet ? store.get(d.projet).id : 'sans')
    await fresh()
    return { ok: true }
  })
  on('supprimer', async (d) => {
    await fresh()
    const pane = panes.find((p) => (d?.session ? p.session === d.session : p.sessionId === d?.conv))
    const id = pane?.sessionId ?? d?.conv
    const c = all.find((x) => x.id === id)
    if (!c && !(d?.session && pane)) throw new Error('Conversation introuvable.')
    if (pane) {
      if (pane.status && pane.status !== 'idle' && pane.status !== 'waiting') throw new Error('Claude travaille dans cette conversation : interromps-le d’abord.')
      await ask('terminal:fermer', { name: pane.session })
      store.session(pane.session, null)
      await new Promise((r) => setTimeout(r, Number(cfg.pause ?? 1500))) // Claude finit d'écrire son journal
    }
    if (c && existsSync(convs.file(c))) await convs.jeter(c)
    await fresh()
    return { ok: true }
  })
  on('corbeille', () => convs.corbeille())
  on('restaurer', async (d) => {
    await convs.restaurer(String(d?.key ?? ''))
    await fresh()
    return { ok: true }
  })
  const lire = (p: Projet) => readFile(store.memoire(p), 'utf8').catch(() => '')
  on('memoire', async (d) => ({ text: await lire(store.get(d?.id)) }))
  on('memoire-ecrire', async (d) => {
    const p = store.get(d?.id)
    if (typeof d?.text !== 'string' || d.text.length > 200_000) throw new Error('Texte invalide.')
    if ((await lire(p)) !== d?.avant) throw new Error('Claude a modifié la mémoire entre-temps : recharge-la avant d’écrire.')
    await mkdir(store.dir(p), { recursive: true })
    await writeFile(store.memoire(p), d.text, { mode: 0o600 })
    return { ok: true }
  })
}
