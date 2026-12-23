/**
 * Le modèle du bloc Docker : des fonctions pures, testées sans Docker.
 */
import type { Conteneur, Etat, Lien, Projet } from '../types.ts'

/** Un élément de GET /containers/json?all=1 (seulement ce qu'on lit). */
export type ApiConteneur = {
  Id: string
  Names: string[]
  Image: string
  State: string
  Status: string
  Labels: Record<string, string> | null
  Ports: Array<{ IP?: string; PrivatePort: number; PublicPort?: number; Type: string }> | null
  HostConfig?: { NetworkMode?: string }
}

/** Ce qu'on lit de GET /containers/:id/json. */
export type ApiInspect = {
  State?: { ExitCode?: number; FinishedAt?: string; OOMKilled?: boolean; Status?: string }
  Config?: { Tty?: boolean }
  Name?: string
}

/** Un conteneur classé, avec ce qu'il faut pour le ranger dans son projet. */
export type Classe = Conteneur & { projet?: string; dossier?: string; reseau?: string }

const L_PROJET = 'com.docker.compose.project'
const L_SERVICE = 'com.docker.compose.service'
const L_DOSSIER = 'com.docker.compose.project.working_dir'

export const idCourt = (id: string) => id.slice(0, 12)

/**
 * Range un conteneur : en marche, planté (code ≠ 0), fini normalement (code 0)…
 * 137 / 143 sans manque de mémoire = quelqu'un l'a arrêté (docker stop), pas un plantage.
 * `parOrbite` : arrêté depuis Orbite, donc jamais « planté ».
 */
export function classer(c: ApiConteneur, inspect?: ApiInspect, parOrbite = false): Classe {
  const labels = c.Labels ?? {}
  const st = c.Status ?? ''
  const m = /\((-?\d+)\)/.exec(st)
  let code: number | undefined = inspect?.State?.ExitCode ?? (m ? Number(m[1]) : undefined)
  let etat: Etat
  switch (c.State) {
    case 'running':
      etat = 'marche'
      break
    case 'paused':
      etat = 'pause'
      break
    case 'restarting':
      etat = 'boucle'
      break
    case 'created':
      etat = 'cree'
      code = undefined
      break
    case 'dead':
      etat = 'plante'
      break
    default: {
      const oom = inspect?.State?.OOMKilled === true
      if (parOrbite) etat = 'arrete'
      else if (code === 0) etat = 'fini'
      else if ((code === 137 || code === 143) && !oom) etat = 'arrete'
      else etat = 'plante'
    }
  }
  const out: Classe = {
    id: idCourt(c.Id),
    nom: (c.Names?.[0] ?? c.Id).replace(/^\//, ''),
    image: c.Image,
    etat,
    liens: [],
  }
  if (labels[L_SERVICE]) out.service = labels[L_SERVICE]
  if (etat !== 'marche' && etat !== 'pause' && etat !== 'boucle' && code !== undefined) out.code = code
  const fin = inspect?.State?.FinishedAt ? Date.parse(inspect.State.FinishedAt) : NaN
  if (etat !== 'marche' && etat !== 'pause' && Number.isFinite(fin) && fin > 0) out.depuis = fin
  if (/\(unhealthy\)/.test(st)) out.sante = 'malade'
  else if (/\(healthy\)/.test(st)) out.sante = 'sain'
  else if (/\(health: starting\)/.test(st)) out.sante = 'demarre'
  if (labels[L_PROJET]) out.projet = labels[L_PROJET]
  if (labels[L_DOSSIER]) out.dossier = labels[L_DOSSIER]
  const net = c.HostConfig?.NetworkMode
  if (net) out.reseau = net
  return out
}

/** Ports TCP courants qui ne sont pas des pages web. */
const PAS_WEB = new Set([22, 25, 53, 110, 143, 465, 587, 993, 995, 1433, 1883, 3306, 5432, 5672, 6379, 9200, 9300, 11211, 27017])
const HTTPS = new Set([443, 8443, 9443])

/**
 * Les interfaces web d'un conteneur, atteignables depuis le tailnet.
 * 0.0.0.0, :: et l'IP Tailscale (100.64/10) → http://<hote>:<port> ; une IP du réseau local reste telle quelle ;
 * 127.0.0.1 et les réseaux Docker internes ne sont pas atteignables.
 */
export function liens(ports: ApiConteneur['Ports'], hote: string): Lien[] {
  const vus = new Map<number, Lien>()
  for (const p of ports ?? []) {
    if (p.Type !== 'tcp' || !p.PublicPort || PAS_WEB.has(p.PrivatePort) || vus.has(p.PublicPort)) continue
    const ip = p.IP ?? '0.0.0.0'
    let h: string | null = null
    if (ip === '0.0.0.0' || ip === '::' || ip === '' || isTailscale(ip)) h = hote
    else if (/^(192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) && !isDockerBridge(ip)) h = ip
    if (!h) continue
    const proto = HTTPS.has(p.PrivatePort) || HTTPS.has(p.PublicPort) ? 'https' : 'http'
    vus.set(p.PublicPort, { port: p.PublicPort, url: `${proto}://${h}:${p.PublicPort}` })
  }
  return [...vus.values()].sort((a, b) => a.port - b.port)
}

function isTailscale(ip: string) {
  const m = /^100\.(\d+)\./.exec(ip)
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127
}
/** 172.17–31.x.1 : passerelles des réseaux Docker (pas atteignables du tailnet). */
function isDockerBridge(ip: string) {
  return /^172\.(1[7-9]|2\d|3[01])\./.test(ip)
}

const RESEAUX_DOCKER = /^(bridge|host|none|default)$|^container:/

/**
 * Range les conteneurs par projet Compose. Un conteneur sans projet qui partage un réseau à lui avec d'autres
 * (ex. banc-portail-app et banc-portail-pg sur « banc-portail ») forme un groupe ; le reste va dans « sans projet » ('').
 */
export function grouper(cs: Classe[]): Projet[] {
  const parReseau = new Map<string, number>()
  for (const c of cs) {
    if (!c.projet && c.reseau && !RESEAUX_DOCKER.test(c.reseau) && !c.reseau.includes('_')) {
      parReseau.set(c.reseau, (parReseau.get(c.reseau) ?? 0) + 1)
    }
  }
  const projets = new Map<string, Projet>()
  for (const c of cs) {
    let nom = ''
    let compose = false
    if (c.projet) {
      nom = c.projet
      compose = true
    } else if (c.reseau && (parReseau.get(c.reseau) ?? 0) >= 2) nom = c.reseau
    let p = projets.get(nom)
    if (!p) {
      p = { nom, compose, conteneurs: [] }
      projets.set(nom, p)
    }
    if (c.dossier && !p.dossier) p.dossier = c.dossier
    const { projet: _p, dossier: _d, reseau: _r, ...pub } = c
    p.conteneurs.push(pub)
  }
  const list = [...projets.values()]
  for (const p of list) p.conteneurs.sort((a, b) => a.nom.localeCompare(b.nom))
  return list.sort((a, b) => (a.nom === '' ? 1 : 0) - (b.nom === '' ? 1 : 0) || a.nom.localeCompare(b.nom))
}

export { plantes, type GroupePlante } from '../commun.ts'

/** Ce qu'on lit de GET /containers/:id/stats?stream=false&one-shot=true. */
export type ApiStats = {
  cpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number; online_cpus?: number }
  memory_stats?: { usage?: number; stats?: Record<string, number> }
}

/** CPU en % d'un cœur entre deux échantillons (même calcul que `docker stats`). */
export function cpuPct(avant: ApiStats | undefined, apres: ApiStats): number {
  const a = avant?.cpu_stats
  const b = apres.cpu_stats
  if (!a || !b) return 0
  const dc = (b.cpu_usage?.total_usage ?? 0) - (a.cpu_usage?.total_usage ?? 0)
  const ds = (b.system_cpu_usage ?? 0) - (a.system_cpu_usage ?? 0)
  if (dc <= 0 || ds <= 0) return 0
  return Math.round((dc / ds) * (b.online_cpus ?? 1) * 100 * 10) / 10
}

/** Mémoire utilisée sans le cache de fichiers inactif (comme `docker stats`). */
export function memOctets(s: ApiStats): number {
  const m = s.memory_stats
  if (!m?.usage) return 0
  const cache = m.stats?.inactive_file ?? m.stats?.total_inactive_file ?? 0
  return Math.max(0, m.usage - cache)
}

const TS = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) ?/

/**
 * Découpe le flux des logs de Docker en lignes : trames multiplexées (8 octets d'en-tête : 1 = stdout, 2 = stderr)
 * sans TTY, flux brut avec TTY. Chaque ligne commence par l'horodatage RFC 3339 (timestamps=1).
 */
export class LignesDocker {
  private buf: Buffer = Buffer.alloc(0)
  private reste: [string, string] = ['', '']
  constructor(
    private tty: boolean,
    private emit: (lignes: Array<[0 | 1, number, string]>) => void,
  ) {}

  push(chunk: Buffer) {
    if (this.tty) return this.texte(0, chunk.toString('utf8'))
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    const out: Array<[0 | 1, number, string]> = []
    while (this.buf.length >= 8) {
      const n = this.buf.readUInt32BE(4)
      if (this.buf.length < 8 + n) break
      const s: 0 | 1 = this.buf[0] === 2 ? 1 : 0
      this.couper(s, this.buf.subarray(8, 8 + n).toString('utf8'), out)
      this.buf = this.buf.subarray(8 + n)
    }
    if (out.length) this.emit(out)
  }

  end() {
    const out: Array<[0 | 1, number, string]> = []
    for (const s of [0, 1] as const) {
      if (this.reste[s]) out.push(ligne(s, this.reste[s]))
      this.reste[s] = ''
    }
    if (out.length) this.emit(out)
  }

  private texte(s: 0 | 1, txt: string) {
    const out: Array<[0 | 1, number, string]> = []
    this.couper(s, txt, out)
    if (out.length) this.emit(out)
  }

  private couper(s: 0 | 1, txt: string, out: Array<[0 | 1, number, string]>) {
    const parts = (this.reste[s] + txt).split('\n')
    this.reste[s] = parts.pop() ?? ''
    for (const p of parts) out.push(ligne(s, p.replace(/\r$/, '')))
  }
}

/** Les séquences d'échappement des terminaux (couleurs ANSI) : illisibles dans une page, on les retire. */
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()][A-Za-z0-9]/g

function ligne(s: 0 | 1, raw: string): [0 | 1, number, string] {
  const m = TS.exec(raw)
  if (!m) return [s, 0, raw.replace(ANSI, '')]
  // Docker donne des nanosecondes : on garde les millisecondes.
  return [s, Date.parse(m[1].replace(/(\.\d{3})\d+/, '$1')), raw.slice(m[0].length).replace(ANSI, '')]
}
