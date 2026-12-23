/**
 * Bloc Claude : les sessions Claude Code qui tournent dans tmux, vues et pilotées depuis Orbite.
 *
 * - sujet 'claude:sessions' : SessionSummary[] (cartes « En cours »)
 * - WebSocket /b/claude/live/:session : conversation structurée (journal .jsonl) + état et texte en cours (écran tmux)
 *   et les sous-agents (agents.ts) : leur liste, plus la conversation de celui demandé par {t:'agent', id}
 * - actions 'claude' : answer {session, choice: yes|always|no, key}, send {session, text, quand?: 'fini'}, interrupt {session}, keys {session, keys}
 *   choose {session, key, index, text?} (bouton d'un menu), press {session, key, k} (touche offerte par le menu)
 * - send avec quand 'fini' : gardé (attente.ts), puis envoyé un à la fois dès que Claude a fini ;
 *   attente {session, id, faire: maintenant|retirer} : l'envoyer sans attendre, ou le reprendre (rend {text})
 * - POST /api/b/claude/upload?session=&name= : photo, vidéo ou document déposé → {path} (hors du dépôt du projet)
 * - GET /api/b/claude/docs?session=, /download?session=&path=, /commandes?session=
 * - GET /api/b/claude/file?session=&path= : aperçu d'un fichier du dossier de la session
 * - « À toi » (corail) et notification quand Claude attend ta permission ; notification quand un long travail finit.
 *
 * Réglages (config.blocs.claude) : claudeHome (~/.claude), tmuxSocket (tests), intervalle (1500 ms), vif (120 ms),
 * majAuto (true), majReposMin (10 min), binaire (~/.local/bin/claude),
 * titres (true : le titre suit le travail en cours, titre.ts), titreModele ('haiku'),
 * programme ('claude'), historique (octets lus à l'ouverture, 1,5 Mo), notifierFin (true), finMin (30 s).
 * Nouvelle version de Claude Code : une session au repos, boîte d'invite vide et que personne ne regarde, reçoit
 * « /restart » toute seule (une tentative par version) ; sinon l'écran offre le bouton (action restart {session}).
 * Les sessions des projets, que « /restart » refuse, sont fermées puis rouvertes avec --resume (relance.ts).
 * Lecture seule dans ~/.claude ; les touches ne vont qu'aux volets où tourne `claude`, vérifié juste avant chaque envoi.
 */
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { BlocContext } from '../../../server/src/types.ts'
import { previewHeaders, safeFileName } from '../../../server/src/partage/fichiers.ts'
import { Attente } from './attente.ts'
import { listCommands } from './commands.ts'
import { listDocs } from './docs.ts'
import { FileError, resolvePreview } from './files.ts'
import { askText, LiveSession } from './live.ts'
import { keysFor, type Choice } from './screen.ts'
import { claudeProc, findClaudePanes, listProcs, SAFE_KEYS, Tmux } from '../../../server/src/partage/claude.ts'
import type { LiveMsg, LiveState, Menu } from './types.ts'
import { argsDe, ligneRelance, optionsGardees, refuseRestart } from './relance.ts'
import { makeDemande } from '../../../server/src/partage/ia.ts'
import { Titres } from './titre.ts'
import { installedVersion, typedInput } from './update.ts'

const MAX_TEXT = 20_000

export async function register(ctx: BlocContext): Promise<void> {
  const cfg = ctx.blocConfig
  const claudeHome = String(cfg.claudeHome ?? join(homedir(), '.claude'))
  const tmux = new Tmux(ctx.run, cfg.tmuxSocket ? String(cfg.tmuxSocket) : undefined, Number(cfg.pause ?? 60))
  const every = Number(cfg.intervalle ?? 1500)
  const fast = Number(cfg.vif ?? 120)
  const programme = String(cfg.programme ?? 'claude')
  const opts = { history: Number(cfg.historique ?? 1_500_000), maxItems: Number(cfg.maxElements ?? 400), agentsMs: Number(cfg.agentsMs ?? 1000) }
  const notifyEnd = cfg.notifierFin !== false
  const endMin = Number(cfg.finMin ?? 30) * 1000
  const binaire = String(cfg.binaire ?? join(homedir(), '.local/bin/claude'))
  const autoUpdate = cfg.majAuto !== false
  const procDir = String(cfg.proc ?? '/proc')
  const relanceMax = Number(cfg.relanceMs ?? 20_000)
  const updateIdle = Number(cfg.majReposMin ?? 10) * 60_000

  const attenteRepos = Number(cfg.attenteReposMs ?? 1000)

  const sessions = new Map<string, LiveSession>()
  const attente = new Attente(join(ctx.dataDir, 'attente.json'))
  const titres = new Titres(
    join(ctx.dataDir, 'titres.json'),
    makeDemande({ run: ctx.run, log: ctx.log, dossier: join(ctx.dataDir, 'titres'), programme: cfg.binaire ? binaire : undefined, modele: String(cfg.titreModele ?? 'haiku'), delai: 60_000 }),
    { log: ctx.log },
  )
  /** Le bloc projets montre les mêmes titres, même pour une conversation fermée. */
  const onTitres = (q: { done: (t: Record<string, string>) => void }) => q.done(titres.tous())
  ctx.events.on('claude:titres', onTitres)
  ctx.app.addHook('onClose', async () => void ctx.events.off('claude:titres', onTitres))
  const registry = new EventEmitter()
  registry.setMaxListeners(100)

  const summaries = () => [...sessions.values()].map((s) => s.summary()).sort((a, b) => a.id.localeCompare(b.id))
  const publish = () => ctx.hub.publish('claude:sessions', summaries())
  ctx.hub.provide('claude:sessions', () => summaries())

  /** Sessions qui attendent leurs sous-agents : la fin sera annoncée après. */
  const later = new Set<string>()

  /** Le titre de la conversation, que l’utilisateur reconnaît ; sinon le nom de la session. */
  const nomDe = (id: string) => {
    const titre = titres.tous()[id]
    return titre ? `Claude (${titre})` : id
  }

  function onState(s: LiveSession, next: LiveState, prev: LiveState) {
    const href = `#/s/claude/${encodeURIComponent(s.id)}`
    if (next.kind === 'permission' && next.prompt && (prev.kind !== 'permission' || prev.prompt?.key !== next.prompt.key)) {
      const ask = askText(next)
      const key = next.prompt.key
      const data = (choice: Choice) => ({ session: s.id, choice, key })
      const always = next.prompt.options.some((o) => /^yes\b/i.test(o.label) && /don.t ask again|always|session/i.test(o.label))
      ctx.atoi.set(s.id, {
        title: `${nomDe(s.id)} attend ta permission`,
        faire: 'Approuve si ça va avec ce que tu lui as demandé. Sinon, refuse ; dans le doute, ouvre la conversation.',
        detail: ask ? `Claude veut ${ask}.` : next.prompt.question || 'Claude attend ta réponse.',
        severity: 'ask',
        notify: false, // notification à nous, juste en dessous
        href,
        actions: [
          { label: 'Approuver', topic: 'claude', action: 'answer', data: data('yes'), primary: true },
          ...(always ? [{ label: 'Toujours', topic: 'claude', action: 'answer', data: data('always') }] : []),
          { label: 'Refuser', topic: 'claude', action: 'answer', data: data('no') },
        ],
      })
      ctx.notify({ title: 'Claude attend ta permission', body: `${s.id} : ${ask || next.prompt.question || 'une réponse'}`, href, tag: `claude-${s.id}` })
    } else if (next.kind === 'menu' && prev.kind === 'working') {
      // Claude pose une question (un menu ouvert par l’utilisateur, /model par exemple, ne sonne pas).
      const body = next.menu?.body.join(' ').slice(0, 140) || 'Claude attend ta réponse.'
      ctx.atoi.set(s.id, { title: `${nomDe(s.id)} te pose une question`, detail: body, faire: 'Ouvre la conversation et choisis une réponse. Claude est arrêté en attendant.', severity: 'ask', notify: false, href })
      ctx.notify({ title: 'Claude te pose une question', body: `${s.id} : ${body}`, href, tag: `claude-${s.id}` })
    } else if (next.kind !== 'permission' && next.kind !== 'menu' && (prev.kind === 'permission' || prev.kind === 'menu')) {
      ctx.atoi.set(s.id, null)
    }
    // Au repos, mais ses sous-agents travaillent : ce n'est pas fini. L'avis part quand Claude a repris et fini pour vrai.
    const ended = prev.kind === 'working' && next.kind === 'idle'
    const long = next.since - prev.since >= endMin || later.has(s.id)
    // Un message attend la fin : Claude repart aussitôt avec, l'avis viendra après le dernier.
    if (ended && (s.agentsWorking() || attente.liste(s.id).some((g) => !g.rouverte))) {
      later.add(s.id)
      return
    }
    if (ended) later.delete(s.id)
    if (notifyEnd && ended && long) {
      const last = [...s.conv.items].reverse().find((i) => i.kind === 'text')
      const body = last && last.kind === 'text' ? last.text.split('\n').find((l) => l.trim())?.replace(/[*_`#>]/g, '').slice(0, 140) : undefined
      ctx.notify({ title: `${s.id} : Claude a fini`, body: body || 'Le travail est terminé.', href, tag: `claude-${s.id}` })
    }
  }

  let stopped = false
  async function scan() {
    if (stopped) return
    let panes
    try {
      panes = await findClaudePanes(tmux, ctx.run, { claudeHome, programme })
    } catch (e) {
      ctx.log(`scan : ${(e as Error).message}`)
      return
    }
    const installed = await installedVersion(binaire)
    const ids = new Set(panes.map((p) => p.session))
    for (const p of panes) {
      let s = sessions.get(p.session)
      if (!s) {
        s = new LiveSession(p, tmux, opts)
        s.installed = installed
        const live = s
        live.on('state', (next: LiveState, prev: LiveState) => {
          onState(live, next, prev)
          publish()
        })
        live.on('items', publish)
        live.on('agents', publish)
        sessions.set(p.session, s)
        attente.retiens(p.session, (g) => g.conv !== p.sessionId)
        montre(s)
        registry.emit('appear', p.session)
      } else s.update(p, installed)
    }
    for (const [id, s] of sessions) {
      if (ids.has(id) || restarting.has(id)) continue // en train de rouvrir : elle revient tout de suite
      s.absent()
      s.removeAllListeners()
      sessions.delete(id)
      tried.delete(id)
      later.delete(id)
      saisie.delete(id)
      parti.delete(id)
      attente.retiens(id)
      ctx.atoi.set(id, null)
      registry.emit('gone', id)
    }
    await Promise.all(
      [...sessions.values()].filter((s) => s.viewers === 0).map((s) => s.refresh().catch((e) => ctx.log(`${s.id} : ${(e as Error).message}`))),
    )
    for (const s of sessions.values()) {
      const conv = s.pane.sessionId
      s.nomme(titres.lis(conv))
      if (!conv || cfg.titres === false) continue
      // Sans attendre : la réponse prend quelques secondes.
      void titres.revois(conv, s.conv.items, s.conv.meta.title).then((neuf) => neuf && !stopped && s.pane.sessionId === conv && (s.nomme(titres.lis(conv)), publish()))
    }
    publish()
    for (const s of sessions.values()) await livre(s)
    if (autoUpdate) for (const s of sessions.values()) await autoRestart(s)
  }

  /**
   * Avant toute touche : le volet fait-il encore tourner CE processus Claude ? Après /exit, le volet revient au
   * shell et l'écran a l'air « au repos » : sans ce contrôle, un message partirait comme commande shell.
   */
  const ensureClaude = async (s: LiveSession) => {
    const root = await tmux.panePid(s.pane.pane)
    const proc = root === null ? null : claudeProc(root, await listProcs(ctx.run), programme)
    if (!proc || proc.pid !== s.pane.claudePid) throw new Error("La session Claude s'est fermée.")
  }
  /** L'état tel que l'écran le montre maintenant (pas celui du dernier sondage), Claude toujours là. */
  const fresh = async (s: LiveSession) => {
    await ensureClaude(s)
    const text = await tmux.capture(s.pane.pane)
    if (text === null) throw new Error('Impossible de lire l’écran de la session.')
    s.apply(text)
    return s.state
  }

  /* ---------- Nouvelle version de Claude Code ---------- */

  /** Dernière version tentée toute seule, par session : jamais de boucle si « /restart » ne prend pas. */
  const tried = new Map<string, string>()
  const restarting = new Set<string>()

  type Input = () => Promise<string | null>
  /** Écrit une commande dans la boîte d'invite, vérifie qu'elle y est, puis Entrée. */
  async function command(s: LiveSession, cmd: string, input: Input) {
    await tmux.type(s.pane.pane, cmd)
    if ((await input()) !== cmd) throw new Error(`« ${cmd} » ne s’est pas écrit comme prévu : regarde le terminal de la session.`)
    await tmux.sendKeys(s.pane.pane, ['Enter'])
  }

  /** Ferme Claude puis le rouvre dans le même volet : mêmes options, même conversation, nouvelle version. */
  async function reopen(s: LiveSession, args: string[], input: Input) {
    const { pane, pid, claudePid, cwd, sessionId, journal } = s.pane
    const keep = optionsGardees(args)
    if (!keep || !sessionId) throw new Error('Cette session a été lancée avec des options qu’Orbite ne sait pas remettre : ferme-la, puis rouvre-la avec claude --resume.')
    // Claude est le programme du volet lui-même : le fermer fermerait la session tmux.
    if (pid === claudePid) throw new Error('Cette session se fermerait avec Claude : rouvre-la à la main.')
    // Pas encore de message : rien à reprendre, et --resume échouerait.
    const line = ligneRelance(cwd, binaire, [...keep, ...(journal && existsSync(journal) ? ['--resume', sessionId] : [])])
    const running = async () => claudeProc(pid, await listProcs(ctx.run), programme)?.pid
    const until = async (ok: (p: number | undefined) => boolean) => {
      for (const end = Date.now() + relanceMax; Date.now() < end; await new Promise((r) => setTimeout(r, Math.min(250, relanceMax / 10)))) {
        if (ok(await running())) return true
      }
      return false
    }
    await command(s, '/exit', input)
    if (!(await until((p) => p === undefined))) throw new Error('Claude ne s’est pas fermé : regarde le terminal de la session.')
    if ((await tmux.panePid(pane)) !== pid) throw new Error('Le terminal de la session s’est fermé avec Claude : rouvre la conversation depuis le projet.')
    await tmux.type(pane, line)
    await tmux.sendKeys(pane, ['Enter'])
    if (!(await until((p) => p !== undefined))) throw new Error('Claude s’est fermé mais ne s’est pas rouvert : la conversation est gardée, regarde le terminal de la session.')
  }

  /** « /restart », seulement si rien ne peut être perdu. L'écran est relu juste avant chaque touche. */
  async function restart(s: LiveSession) {
    if (restarting.has(s.id)) throw new Error('La session redémarre déjà.')
    restarting.add(s.id)
    try {
      if ((await fresh(s)).kind !== 'idle' || (s.pane.status && s.pane.status !== 'idle')) {
        throw new Error('Claude travaille encore (ou une commande roule en arrière-plan) : réessaie quand il aura fini.')
      }
      if (s.agentsWorking()) throw new Error('Des sous-agents travaillent encore : un redémarrage les arrêterait.')
      const input = async () => typedInput((await tmux.captureColors(s.pane.pane)) ?? '')
      const before = await input()
      if (before === null) throw new Error('Boîte d’invite introuvable à l’écran.')
      if (before) throw new Error('Un message est commencé dans cette session : envoie-le ou efface-le d’abord.')
      const args = await argsDe(s.pane.claudePid, procDir)
      if (args && refuseRestart(args)) return await reopen(s, args, input)
      await command(s, '/restart', input)
    } finally {
      restarting.delete(s.id)
    }
  }

  async function autoRestart(s: LiveSession) {
    const to = s.meta().update
    if (!to || tried.get(s.id) === to || s.viewers > 0 || s.state.kind !== 'idle' || s.agentsWorking() || attente.liste(s.id).length) return
    if (s.pane.status !== 'idle' || !s.pane.statusSince || Date.now() - s.pane.statusSince < updateIdle) return
    try {
      if (typedInput((await tmux.captureColors(s.pane.pane)) ?? '') !== '') return // message commencé : on attend
      tried.set(s.id, to)
      const from = s.pane.version
      await restart(s)
      ctx.log(`${s.id} : Claude Code ${from} → ${to}, redémarrage envoyé`)
    } catch (e) {
      ctx.log(`${s.id} : mise à jour vers ${to} non faite : ${(e as Error).message}`)
    }
  }

  /* ---------- Messages en attente ---------- */

  /** Sessions où un texte est commencé dans la boîte de Claude : le nôtre s'y collerait. */
  const saisie = new Set<string>()
  /** Un message vient de partir : on attend de voir Claude s'y mettre (ou 8 s) avant le suivant. */
  const parti = new Map<string, number>()

  const montre = (s: LiveSession) =>
    s.garde(attente.liste(s.id).map((g) => ({ id: g.id, text: g.text, ts: g.ts, ou: 'fini', ...(g.rouverte ? { bloque: 'rouverte' } : saisie.has(s.id) && { bloque: 'saisie' }) })))

  /** Claude a-t-il vraiment fini ? L'écran, son propre statut et ses sous-agents doivent le dire. */
  const libre = (s: LiveSession) => s.state.kind === 'idle' && s.pane.status !== 'busy' && !s.agentsWorking() && !restarting.has(s.id)

  const soon = (s: LiveSession) => setTimeout(() => void s.refresh().catch(() => {}), 150).unref()

  /** Écrit un message dans la session. Les demandes de permission et les menus passent d'abord. */
  async function ecris(s: LiveSession, text: string) {
    const kind = (await fresh(s)).kind
    if (kind === 'permission') throw new Error('Claude attend ta permission : réponds d’abord à la demande.')
    if (kind === 'menu') throw new Error('Un menu est ouvert : réponds avec ses boutons, ou annule-le d’abord.')
    await tmux.sendText(s.pane.pane, text)
    parti.set(s.id, Date.now())
    soon(s)
  }

  /** Sort le message de la liste AVANT de l'envoyer : jamais deux fois le même. */
  async function envoieGarde(s: LiveSession, id: string) {
    const g = attente.prends(s.id, id)
    try {
      await ecris(s, g.text)
    } catch (e) {
      attente.remets(s.id, g)
      throw e
    } finally {
      montre(s)
    }
  }

  /** Claude a fini : le premier message en attente part. Les suivants, chacun après la réponse au précédent. */
  async function livre(s: LiveSession) {
    const g = attente.liste(s.id)[0]
    if (!g || g.rouverte || stopped) return
    if (s.state.since > (parti.get(s.id) ?? Infinity) || Date.now() - (parti.get(s.id) ?? 0) > 8000) parti.delete(s.id)
    if (parti.has(s.id) || !libre(s) || Date.now() - s.state.since < attenteRepos) return
    try {
      const tape = typedInput((await tmux.captureColors(s.pane.pane)) ?? '')
      if (tape) saisie.add(s.id)
      else saisie.delete(s.id)
      if (tape !== '') return montre(s)
      if ((await fresh(s)).kind === 'idle' && attente.liste(s.id)[0] === g) await envoieGarde(s, g.id)
    } catch (e) {
      ctx.log(`${s.id} : message en attente pas parti : ${(e as Error).message}`)
    }
  }

  let scanning: Promise<void> | null = null
  const loop = () => {
    if (!scanning) scanning = scan().finally(() => (scanning = null))
    return scanning
  }
  await loop()
  const slow = setInterval(loop, every)
  slow.unref()
  const quick = setInterval(() => {
    for (const s of sessions.values()) if (s.viewers > 0) void s.refresh().catch((e) => ctx.log(`${s.id} : ${(e as Error).message}`))
  }, fast)
  quick.unref()
  ctx.app.addHook('onClose', async () => {
    stopped = true
    clearInterval(slow)
    clearInterval(quick)
    for (const s of sessions.values()) s.removeAllListeners()
    registry.removeAllListeners()
  })

  /* ---------- Actions ---------- */

  const sessionOf = (d: any): LiveSession => {
    const id = typeof d?.session === 'string' ? d.session : ''
    const s = sessions.get(id)
    if (!s) throw new Error(`Aucune session Claude « ${id} » en ce moment.`)
    return s
  }
  ctx.hub.onAction('claude', 'answer', async (d) => {
    const s = sessionOf(d)
    const choice = d?.choice
    if (choice !== 'yes' && choice !== 'always' && choice !== 'no') throw new Error('Réponse inconnue.')
    // On relit l'écran juste avant : jamais de touche envoyée à l'aveugle.
    const st = await fresh(s)
    const p = st.prompt
    if (st.kind !== 'permission' || !p) throw new Error('Claude n’attend plus de réponse.')
    if (typeof d?.key === 'string' && d.key !== p.key) throw new Error('La demande a changé : regarde-la avant de répondre.')
    await tmux.sendKeys(s.pane.pane, keysFor(p, choice))
    soon(s)
    return { ok: true }
  })

  ctx.hub.onAction('claude', 'send', async (d) => {
    const s = sessionOf(d)
    const raw = typeof d?.text === 'string' ? d.text : ''
    // eslint-disable-next-line no-control-regex
    const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()
    if (!text) throw new Error('Message vide.')
    if (text.length > MAX_TEXT) throw new Error('Message trop long.')
    if (d?.quand === 'fini') {
      await fresh(s)
      if (!libre(s) || attente.liste(s.id).length) {
        attente.ajoute(s.id, text, s.pane.sessionId)
        montre(s)
        return { ok: true, attente: true }
      }
    }
    await ecris(s, text)
    return { ok: true }
  })

  ctx.hub.onAction('claude', 'attente', async (d) => {
    const s = sessionOf(d)
    const id = String(d?.id ?? '')
    if (d?.faire === 'maintenant') {
      await envoieGarde(s, id)
      return { ok: true }
    }
    if (d?.faire !== 'retirer') throw new Error('Choix inconnu.')
    const g = attente.prends(s.id, id)
    montre(s)
    return { ok: true, text: g.text }
  })

  /** Le menu à l'écran maintenant, si c'est encore celui que l’utilisateur voyait. */
  const menuOf = async (s: LiveSession, key: unknown): Promise<Menu> => {
    const m = (await fresh(s)).menu
    if (!m) throw new Error('Ce menu est fermé.')
    if (m.key !== key) throw new Error('Le menu a changé : regarde-le avant de répondre.')
    return m
  }

  ctx.hub.onAction('claude', 'choose', async (d) => {
    const s = sessionOf(d)
    let m = await menuOf(s, d?.key)
    const i = Number(d?.index)
    const o = m.options[i]
    if (!Number.isInteger(i) || !o || m.cursor < 0) throw new Error('Choix inconnu.')
    // eslint-disable-next-line no-control-regex
    const text = typeof d?.text === 'string' ? d.text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 4000) : ''
    if (o.free && !text) throw new Error('Écris ta réponse d’abord.')
    if (i !== m.cursor) {
      await tmux.sendKeys(s.pane.pane, Array(Math.abs(i - m.cursor)).fill(i > m.cursor ? 'Down' : 'Up'))
      // L'écran se redessine : on attend de VOIR le curseur au bon endroit avant de valider.
      for (let n = 0; n < 12 && m.cursor !== i; n++) {
        await new Promise((r) => setTimeout(r, 80))
        m = await menuOf(s, d.key)
      }
      if (m.cursor !== i) throw new Error('Le curseur n’a pas suivi : réessaie, ou utilise les flèches.')
    }
    if (o.free) {
      await tmux.type(s.pane.pane, text)
      await tmux.sendKeys(s.pane.pane, ['Enter'])
    } else await tmux.sendKeys(s.pane.pane, [o.checked === undefined ? 'Enter' : 'Space'])
    soon(s)
    return { ok: true }
  })

  ctx.hub.onAction('claude', 'press', async (d) => {
    const s = sessionOf(d)
    const m = await menuOf(s, d?.key)
    if (!m.hints.some((h) => h.key === d?.k)) throw new Error('Ce menu n’offre pas cette touche.')
    await tmux.sendKeys(s.pane.pane, [d.k])
    soon(s)
    return { ok: true }
  })

  ctx.hub.onAction('claude', 'interrupt', async (d) => {
    const s = sessionOf(d)
    if ((await fresh(s)).kind !== 'working') throw new Error('Claude ne travaille pas en ce moment.')
    await tmux.sendKeys(s.pane.pane, ['Escape'])
    soon(s)
    return { ok: true }
  })

  ctx.hub.onAction('claude', 'restart', async (d) => {
    const s = sessionOf(d)
    const to = s.meta().update
    if (!to) throw new Error('Cette session a déjà la dernière version.')
    await restart(s)
    tried.set(s.id, to)
    return { ok: true }
  })

  ctx.hub.onAction('claude', 'keys', async (d) => {
    const s = sessionOf(d)
    const keys = Array.isArray(d?.keys) ? d.keys : []
    if (!keys.length || keys.length > 10 || !keys.every((k: unknown) => typeof k === 'string' && SAFE_KEYS.has(k))) {
      throw new Error('Touche non permise.')
    }
    await ensureClaude(s)
    await tmux.sendKeys(s.pane.pane, keys)
    soon(s)
    return { ok: true }
  })

  /* ---------- Aperçu de fichiers ---------- */

  ctx.app.get<{ Querystring: { session?: string; path?: string } }>('/api/b/claude/file', async (req, reply) => {
    const s = sessions.get(String(req.query.session ?? ''))
    if (!s) return reply.code(404).send({ error: 'Session introuvable.' })
    try {
      const f = await resolvePreview(s.pane.cwd, String(req.query.path ?? ''))
      reply.headers(previewHeaders(f.kind)).type(f.type)
      return reply.send(createReadStream(f.file))
    } catch (e) {
      if (e instanceof FileError) return reply.code(e.status).send({ error: e.message })
      throw e
    }
  })

  /* ---------- Pièces jointes, documents, commandes ---------- */

  const uploadMax = Number(cfg.envoiMo ?? 2048) * 1024 * 1024
  await ctx.app.register(async (scope) => {
    // Le corps reste un flux : une vidéo de 1 Go ne passe jamais au complet en mémoire.
    scope.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload))
    scope.post<{ Querystring: { session?: string; name?: string } }>('/api/b/claude/upload', { bodyLimit: uploadMax }, async (req, reply) => {
      const s = sessions.get(String(req.query.session ?? ''))
      if (!s) return reply.code(404).send({ error: 'Session introuvable.' })
      const dir = join(ctx.dataDir, 'envois', s.id.replace(/[^\w.-]/g, '_'))
      await mkdir(dir, { recursive: true })
      const name = safeFileName(String(req.query.name ?? '')).replace(/\s+/g, '-')
      const ext = extname(name)
      const path = join(dir, `${ext ? name.slice(0, -ext.length) : name}-${Date.now().toString(36)}${ext}`)
      let size = 0
      try {
        await pipeline(
          req.body as Readable,
          async function* (src: AsyncIterable<string | Buffer>) {
            for await (const c of src) {
              if ((size += c.length) > uploadMax) throw new FileError(413, 'Fichier trop gros.')
              yield c
            }
          },
          createWriteStream(path, { flags: 'wx', mode: 0o600 }),
        )
      } catch (e) {
        await rm(path, { force: true })
        return reply.code(e instanceof FileError ? e.status : 500).send({ error: e instanceof FileError ? e.message : 'L’envoi a été coupé.' })
      }
      return { path, size }
    })
  })

  const docsOf = (s: LiveSession) => listDocs(s.conv.items, s.fileList(), s.pane.cwd)
  /** Le bloc fichiers range un document de la conversation : seulement ceux de la liste, jamais un autre chemin. */
  const onDocument = (q: { session: string; path: string; done: (reel: string) => void; fail: (e: Error) => void }) => {
    const s = sessions.get(q.session)
    if (!s) return q.fail(new Error('Session introuvable.'))
    docsOf(s).then((l) => (l.some((d) => d.path === q.path) ? q.done(q.path) : q.fail(new Error('Ce document n’est pas dans la conversation.'))), q.fail)
  }
  ctx.events.on('claude:document', onDocument)
  ctx.app.addHook('onClose', async () => void ctx.events.off('claude:document', onDocument))
  ctx.app.get<{ Querystring: { session?: string } }>('/api/b/claude/docs', async (req, reply) => {
    const s = sessions.get(String(req.query.session ?? ''))
    if (!s) return reply.code(404).send({ error: 'Session introuvable.' })
    return docsOf(s)
  })
  ctx.app.get<{ Querystring: { session?: string; path?: string } }>('/api/b/claude/download', async (req, reply) => {
    const s = sessions.get(String(req.query.session ?? ''))
    const doc = s && (await docsOf(s)).find((x) => x.path === req.query.path)
    if (!doc) return reply.code(404).send({ error: 'Ce document n’est pas dans la conversation.' })
    reply
      .headers({
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        'Content-Length': doc.size,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      })
      .type('application/octet-stream')
    return reply.send(createReadStream(doc.path))
  })
  ctx.app.get<{ Querystring: { session?: string } }>('/api/b/claude/commandes', async (req, reply) => {
    const s = sessions.get(String(req.query.session ?? ''))
    if (!s) return reply.code(404).send({ error: 'Session introuvable.' })
    return listCommands(claudeHome, s.pane.cwd)
  })

  /* ---------- Vue en direct ---------- */

  ctx.app.get<{ Params: { session: string } }>('/b/claude/live/:session', { websocket: true }, (socket, req) => {
    const id = req.params.session
    let s: LiveSession | undefined
    let term = false
    let agent: string | null = null
    const send = (m: LiveMsg) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(m))
    }
    const h = {
      state: (state: LiveState) => send({ t: 'state', state }),
      items: (items: any) => send({ t: 'items', items }),
      files: (files: any) => send({ t: 'files', files }),
      meta: (meta: any) => send({ t: 'meta', meta }),
      agents: (agents: any) => send({ t: 'agents', agents }),
      attente: (attente: any) => send({ t: 'attente', attente }),
      agent: (aid: string, items: any) => aid === agent && send({ t: 'agent', id: aid, items }),
      screen: (text: string) => term && send({ t: 'screen', text }),
      reset: () => s && send({ t: 'hello', ...s.hello() }),
    }
    /** Commence (1) ou cesse (-1) de suivre l'agent choisi. */
    const suivre = (n: 1 | -1) => {
      if (!s || !agent) return
      const c = (s.agentViewers.get(agent) ?? 0) + n
      if (c > 0) s.agentViewers.set(agent, c)
      else s.agentViewers.delete(agent)
      if (n < 0) return
      const aid = agent
      void s.agentItems(aid).then((items) => aid === agent && items && send({ t: 'agent', id: aid, items, all: true }), () => {})
    }
    const attach = () => {
      s = sessions.get(id)
      if (!s) return send({ t: 'absent' })
      s.viewers++
      if (term) s.termViewers++
      for (const [ev, fn] of Object.entries(h)) s.on(ev, fn)
      send({ t: 'hello', ...s.hello() })
      if (term && s.screen) send({ t: 'screen', text: s.screen })
      suivre(1)
      void s.refresh().catch(() => {})
    }
    const detach = () => {
      if (!s) return
      suivre(-1)
      for (const [ev, fn] of Object.entries(h)) s.off(ev, fn)
      s.viewers = Math.max(0, s.viewers - 1)
      if (term) s.termViewers = Math.max(0, s.termViewers - 1)
      s = undefined
    }
    const appear = (sid: string) => sid === id && !s && attach()
    const gone = (sid: string) => {
      if (sid !== id) return
      detach()
      send({ t: 'absent' })
    }
    registry.on('appear', appear)
    registry.on('gone', gone)
    socket.on('message', (raw: Buffer) => {
      let m: any
      try {
        m = JSON.parse(String(raw))
      } catch {
        return
      }
      if (m?.t === 'ping') return send({ t: 'pong' })
      if (m?.t === 'agent') {
        suivre(-1)
        agent = typeof m.id === 'string' && /^[\w-]{1,80}$/.test(m.id) ? m.id : null
        return suivre(1)
      }
      if (m?.t === 'mode' && typeof m.term === 'boolean' && m.term !== term) {
        term = m.term
        if (s) {
          s.termViewers = Math.max(0, s.termViewers + (term ? 1 : -1))
          if (term) {
            if (s.screen) send({ t: 'screen', text: s.screen })
            void s.refresh().catch(() => {})
          }
        }
      }
    })
    socket.on('close', () => {
      detach()
      registry.off('appear', appear)
      registry.off('gone', gone)
    })
    attach()
  })
}
