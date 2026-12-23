/**
 * Bloc Docker : les conteneurs de monserveur, regroupés par projet Compose.
 *
 * Lecture directe par le socket Docker (alex est dans le groupe docker : jamais de sudo).
 *  - docker:etat  → DockerEtat   sondé toutes les 5 s si quelqu'un regarde, sinon toutes les 15 s (pour « À toi »)
 *  - docker:stats → DockerStats  sondé toutes les 5 s, seulement si quelqu'un regarde
 *  - actions 'docker' : conteneur {id, verbe} · projet {projet, verbe} · relancer {ids} · rafraichir
 *  - WebSocket /b/docker/logs/:id?tail=300 : logs en direct (LogMsg)
 *  - « À toi » : un élément « fault » par projet planté (bouton Redémarrer), « caution » si un bilan de santé échoue.
 *
 * Réglages (config.blocs.docker) : socket, hote (le nom du serveur), ignorer [noms], liens {nom: url | null},
 * intervalle (5000), repos (15000), intervalleStats (5000).
 */
import type { IncomingMessage } from 'node:http'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Comptes, Conteneur, DockerEtat, DockerStats, Etat, LogMsg, Projet, Verbe } from '../types.ts'
import { FAIRE_REDEMARRER, programme } from '../../../server/src/partage/quoi.ts'
import { DockerApi, ID_OK } from './api.ts'
import { classer, cpuPct, grouper, idCourt, liens, LignesDocker, memOctets, plantes, type ApiStats, type Classe } from './model.ts'

const VERBES: Record<Verbe, 'start' | 'stop' | 'restart'> = { demarrer: 'start', arreter: 'stop', redemarrer: 'restart' }
const NOM_PROJET = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
/** Arrêté depuis plus longtemps et pas essentiel (un vieux banc d'essai) : ce n'est plus une nouvelle, la page Docker suffit. */
const VIEUX = 3 * 86_400_000
const EN_PANNE: Etat[] = ['plante', 'boucle']

type Connu = { full: string; c: Conteneur; projet: Projet }

export function register(ctx: BlocContext) {
  const cfg = ctx.blocConfig
  const api = new DockerApi(String(cfg.socket ?? '/var/run/docker.sock'))
  const hote = String(cfg.hote ?? ctx.config.serverName)
  const ignorer = new Set(Array.isArray(cfg.ignorer) ? cfg.ignorer.map(String) : [])
  const liensCfg = (cfg.liens && typeof cfg.liens === 'object' ? cfg.liens : {}) as Record<string, string | null>
  const intervalle = Number(cfg.intervalle ?? 5000)
  const repos = Number(cfg.repos ?? 15000)
  const intervalleStats = Number(cfg.intervalleStats ?? 5000)

  let etat: DockerEtat | undefined
  let connus = new Map<string, Connu>()
  /** Conteneurs arrêtés depuis Orbite : leur code de sortie n'est pas un plantage. */
  const arretes = new Set<string>()
  const avant = new Map<string, Etat>()
  let premier = true
  let clesAtoi = new Set<string>()
  let stats: DockerStats = {}
  const echantillons = new Map<string, ApiStats>()
  let ferme = false

  /* ---------- Sonder ---------- */

  async function sonder(): Promise<void> {
    try {
      const list = await api.list()
      const classes = await parLots(list, 8, async (c) => {
        const id = idCourt(c.Id)
        if (c.State === 'running') arretes.delete(id)
        const arrete = c.State !== 'running' && c.State !== 'paused' && c.State !== 'restarting'
        const insp = arrete ? await api.inspect(c.Id).catch(() => undefined) : undefined
        const k: Classe = classer(c, insp, arretes.has(id))
        k.liens = lienPour(k, c.Ports)
        return { full: c.Id, k }
      })
      const projets = grouper(classes.map((x) => x.k))
      const parId = new Map(classes.map((x) => [x.k.id, x.full]))
      connus = new Map()
      for (const p of projets) for (const c of p.conteneurs) connus.set(c.id, { full: parId.get(c.id)!, c, projet: p })
      etat = { ok: true, projets, comptes: compter(projets) }
      ctx.hub.publish('docker:etat', etat)
      ctx.atoi.set('socket', null)
      aToi(projets)
      prevenir(projets)
      premier = false
    } catch (e) {
      etat = { ok: false, erreur: message(e) }
      ctx.hub.publish('docker:etat', etat)
      ctx.atoi.set('socket', { title: 'Orbite ne voit plus Docker', detail: 'Docker fait rouler tes programmes (Plex, tes photos…). Orbite n’arrive plus à voir s’ils marchent.', faire: 'Vérifie que tes programmes ouvrent. Si ça dure, demande à Claude de regarder Docker.', severity: 'caution', href: '#/t/docker' })
    }
  }

  function lienPour(k: Classe, ports: Parameters<typeof liens>[0]) {
    for (const cle of [k.nom, k.projet]) {
      if (cle && cle in liensCfg) {
        const u = liensCfg[cle]
        return typeof u === 'string' && /^https?:\/\//.test(u) ? [{ port: Number(new URL(u).port) || 0, url: u }] : []
      }
    }
    return liens(ports, hote)
  }

  const ignore = (p: Projet, c?: Conteneur) => (p.nom && ignorer.has(p.nom)) || (c && ignorer.has(c.nom))

  function aToi(projets: Projet[]) {
    const cles = new Set<string>()
    for (const g of plantes(projets)) {
      const pl = g.conteneurs.filter((c) => !ignore(g.projet, c))
      if (!pl.length || ignore(g.projet)) continue
      const cle = `plante:${g.cle}`
      cles.add(cle)
      const boucle = pl.every((c) => c.etat === 'boucle')
      const fin = Math.min(...pl.map((c) => c.depuis ?? Infinity))
      const prog = programme(g.titre)
      if (!boucle && !prog.essentiel && ctx.now() - fin > VIEUX) {
        cles.delete(cle)
        continue
      }
      const suite = boucle ? 'Il plante et repart sans arrêt.' : `Arrêté tout seul${Number.isFinite(fin) ? ` le ${dateQc(fin)}` : ''}.`
      ctx.atoi.set(cle, {
        title: `${prog.nom} : en panne`,
        detail: `${prog.quoi} ${suite}`,
        faire: FAIRE_REDEMARRER,
        severity: 'fault',
        notify: false, // prevenir() notifie déjà chaque conteneur qui plante
        href: `#/s/docker/${encodeURIComponent(g.titre)}`,
        actions: [
          {
            label: 'Redémarrer',
            topic: 'docker',
            action: 'relancer',
            data: { ids: pl.map((c) => c.id) },
            primary: true,
            confirm: `Redémarrer ${prog.nom} ?`,
          },
        ],
      })
    }
    for (const p of projets) {
      for (const c of p.conteneurs) {
        if (c.etat !== 'marche' || c.sante !== 'malade' || ignore(p, c)) continue
        const cle = `malade:${c.nom}`
        const direct = programme(c.nom)
        const prog = direct.nom === c.nom && p.nom ? programme(p.nom) : direct
        cles.add(cle)
        ctx.atoi.set(cle, {
          title: `${prog.nom} : répond mal`,
          detail: `${prog.quoi} Il est allumé, mais il ne répond pas comme il faut${prog.nom === c.nom ? '' : ` (partie : ${c.nom})`}.`,
          faire: `Essaie de l’ouvrir. S’il ne marche pas, touche Redémarrer.`,
          severity: 'caution',
          href: `#/s/docker/${encodeURIComponent(p.nom || c.nom)}`,
          actions: [{ label: 'Redémarrer', topic: 'docker', action: 'conteneur', data: { id: c.id, verbe: 'redemarrer' }, confirm: `Redémarrer ${c.nom} ?` }],
        })
      }
    }
    for (const cle of clesAtoi) if (!cles.has(cle)) ctx.atoi.set(cle, null)
    clesAtoi = cles
  }

  function prevenir(projets: Projet[]) {
    const vus = new Set<string>()
    for (const p of projets) {
      for (const c of p.conteneurs) {
        vus.add(c.id)
        const etaitEnPanne = EN_PANNE.includes(avant.get(c.id) as Etat)
        avant.set(c.id, c.etat)
        if (premier || etaitEnPanne || !EN_PANNE.includes(c.etat) || ignore(p, c)) continue
        ctx.notify({
          title: 'Docker',
          body: c.etat === 'boucle' ? `${c.nom} redémarre en boucle.` : `${c.nom} est planté${c.code !== undefined ? ` (code ${c.code})` : ''}.`,
          href: `#/s/docker/${encodeURIComponent(p.nom || c.nom)}`,
          tag: `docker:${c.nom}`,
        })
      }
    }
    for (const id of avant.keys()) if (!vus.has(id)) avant.delete(id)
  }

  /* ---------- Boucles (un seul sondage à la fois) ---------- */

  let enCours: Promise<void> | null = null
  async function rafraichir(neuf = false): Promise<void> {
    if (enCours) {
      await enCours
      if (!neuf) return
    }
    if (!enCours) enCours = sonder().finally(() => (enCours = null))
    await enCours
  }

  let timer: NodeJS.Timeout | undefined
  const boucle = () => {
    if (ferme) return
    rafraichir().finally(() => {
      if (ferme) return
      timer = setTimeout(boucle, ctx.hub.watched('docker') > 0 ? intervalle : repos)
      timer.unref()
    })
  }

  let statsEnCours = false
  async function sonderStats(): Promise<boolean> {
    if (statsEnCours || !etat?.ok) return false
    statsEnCours = true
    try {
      const enMarche = [...connus.values()].filter((k) => k.c.etat === 'marche')
      let neufs = false
      const out: DockerStats = {}
      await parLots(enMarche, 6, async (k) => {
        const s = await api.stats(k.full).catch(() => undefined)
        if (!s) return
        const prec = echantillons.get(k.c.id)
        if (!prec) neufs = true
        out[k.c.id] = { cpu: cpuPct(prec, s), mem: memOctets(s) }
        echantillons.set(k.c.id, s)
      })
      for (const id of echantillons.keys()) if (!(id in out)) echantillons.delete(id)
      stats = out
      ctx.hub.publish('docker:stats', stats)
      return neufs
    } finally {
      statsEnCours = false
    }
  }

  let timerStats: NodeJS.Timeout | undefined
  const boucleStats = async () => {
    if (ferme) return
    let vite = false
    if (ctx.hub.watched('docker:stats') > 0) vite = await sonderStats().catch(() => false)
    if (ferme) return
    // Premier échantillon : le CPU se calcule entre deux, on reprend vite.
    timerStats = setTimeout(boucleStats, vite ? 1500 : intervalleStats)
    timerStats.unref()
  }

  ctx.app.addHook('onClose', async () => {
    ferme = true
    clearTimeout(timer)
    clearTimeout(timerStats)
  })

  ctx.hub.provide('docker:etat', async () => {
    if (!etat) await rafraichir()
    return etat
  })
  ctx.hub.provide('docker:stats', () => stats)

  boucle()
  boucleStats()

  /* ---------- Actions ---------- */

  function trouver(id: unknown): Connu {
    const s = typeof id === 'string' ? id : ''
    if (!ID_OK.test(s)) throw new Error('Ce conteneur n’existe pas.')
    const k = connus.get(s.slice(0, 12)) ?? [...connus.values()].find((x) => x.c.nom === s || (s.length >= 12 && x.full.startsWith(s)))
    if (!k) throw new Error('Ce conteneur n’existe plus.')
    return k
  }

  function verbeDe(v: unknown): Verbe {
    if (v === 'demarrer' || v === 'arreter' || v === 'redemarrer') return v
    throw new Error('Action inconnue.')
  }

  async function agir(k: Connu, verbe: Verbe, user: string) {
    try {
      await api.action(k.full, VERBES[verbe])
    } catch (e) {
      throw new Error(`Docker refuse : ${message(e)}`)
    }
    if (verbe === 'arreter') arretes.add(k.c.id)
    ctx.log(`${verbe} ${k.c.nom} (${user})`)
  }

  ctx.hub.onAction('docker', 'conteneur', async (d, _t, user) => {
    if (!etat) await rafraichir()
    const k = trouver(d?.id)
    await agir(k, verbeDe(d?.verbe), user)
    await rafraichir(true)
    return { ok: true }
  })

  ctx.hub.onAction('docker', 'projet', async (d, _t, user) => {
    if (!etat) await rafraichir()
    const verbe = verbeDe(d?.verbe)
    const nom = typeof d?.projet === 'string' ? d.projet : ''
    if (!NOM_PROJET.test(nom)) throw new Error('Choisis un projet.')
    const p = etat?.ok ? etat.projets.find((x) => x.nom === nom) : undefined
    if (!p) throw new Error(`Le projet ${nom} n’existe plus.`)
    if (p.compose) {
      const r = await ctx.run('docker', ['compose', '-p', p.nom, VERBES[verbe]], { timeout: 180_000 })
      if (r.code !== 0) throw new Error(`docker compose a échoué : ${derniereLigne(r.stderr || r.stdout)}`)
      if (verbe === 'arreter') for (const c of p.conteneurs) arretes.add(c.id)
      ctx.log(`compose ${verbe} ${p.nom} (${user})`)
    } else {
      // Un groupe sans Compose (même réseau) : conteneur par conteneur.
      for (const c of p.conteneurs) {
        const tourne = c.etat === 'marche' || c.etat === 'boucle' || c.etat === 'pause'
        if (verbe === 'arreter' && !tourne) continue
        if (verbe === 'demarrer' && tourne) continue
        await agir(connus.get(c.id)!, verbe, user)
      }
    }
    await rafraichir(true)
    return { ok: true }
  })

  /** Le bouton « Redémarrer » d'un projet planté : relance seulement les conteneurs plantés. */
  ctx.hub.onAction('docker', 'relancer', async (d, _t, user) => {
    if (!etat) await rafraichir()
    const ids: unknown[] = Array.isArray(d?.ids) ? d.ids : []
    if (!ids.length) throw new Error('Rien à redémarrer.')
    for (const k of ids.map(trouver)) {
      if (k.c.etat === 'marche') continue
      await agir(k, k.c.etat === 'boucle' || k.c.etat === 'pause' ? 'redemarrer' : 'demarrer', user)
    }
    await rafraichir(true)
    return { ok: true }
  })

  ctx.hub.onAction('docker', 'rafraichir', async () => {
    await rafraichir(true)
    return etat?.ok ? etat.comptes : null
  })

  /* ---------- Logs en direct ---------- */

  ctx.app.get('/b/docker/logs/:id', { websocket: true }, async (socket, req) => {
    const send = (m: LogMsg) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(m))
    }
    let flux: IncomingMessage | undefined
    let fini = false
    socket.on('close', () => {
      fini = true
      flux?.destroy()
    })
    socket.on('error', () => flux?.destroy())
    try {
      if (!etat) await rafraichir()
      const k = trouver((req.params as { id?: string }).id)
      const q = req.query as { tail?: string }
      const tail = Math.min(5000, Math.max(0, Math.floor(Number(q.tail ?? 300)) || 0))
      const insp = await api.inspect(k.full)
      if (fini) return
      send({ t: 'debut', nom: k.c.nom, etat: k.c.etat })
      const f = await api.logs(k.full, tail)
      flux = f
      if (fini) return f.destroy()
      const lignes = new LignesDocker(!!insp.Config?.Tty, (l) => send({ t: 'l', l }))
      f.on('data', (ch: Buffer) => {
        lignes.push(ch)
        // Un conteneur bavard ne doit pas remplir la mémoire : on attend que le téléphone suive.
        if (socket.bufferedAmount > 1_000_000) {
          f.pause()
          const reprendre = () => (fini ? undefined : socket.bufferedAmount > 250_000 ? setTimeout(reprendre, 100) : f.resume())
          setTimeout(reprendre, 100)
        }
      })
      f.on('end', () => {
        lignes.end()
        send({ t: 'fin' })
      })
      f.on('error', () => undefined)
    } catch (e) {
      send({ t: 'err', msg: message(e) })
      socket.close()
    }
  })
}

/* ---------- Petites aides ---------- */

function compter(ps: Projet[]): Comptes {
  const n: Comptes = { marche: 0, plante: 0, fini: 0 }
  for (const p of ps)
    for (const c of p.conteneurs) {
      if (c.etat === 'marche' || c.etat === 'pause') n.marche++
      else if (c.etat === 'plante' || c.etat === 'boucle') n.plante++
      else n.fini++
    }
  return n
}

async function parLots<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const j = i++
        out[j] = await fn(items[j])
      }
    }),
  )
  return out
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const derniereLigne = (s: string) => s.trim().split('\n').filter(Boolean).at(-1) ?? 'erreur inconnue'

const fmtDate = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', day: 'numeric', month: 'long' })
/** « 30 novembre », à l'heure du Québec. */
const dateQc = (ms: number) => fmtDate.format(ms)
