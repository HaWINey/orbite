/**
 * Un faux Docker : un vrai serveur HTTP sur un socket Unix temporaire, qui répond comme l'API Docker.
 * Aucun vrai conteneur n'est jamais touché par les tests.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApiConteneur, ApiInspect, ApiStats } from '../model.ts'

export type FauxConteneur = ApiConteneur & { inspect?: ApiInspect; stats?: ApiStats; tty?: boolean }

export function conteneur(nom: string, o: Partial<FauxConteneur> & { projet?: string; dossier?: string } = {}): FauxConteneur {
  const { projet, dossier, ...rest } = o
  const Labels: Record<string, string> = {}
  if (projet) {
    Labels['com.docker.compose.project'] = projet
    Labels['com.docker.compose.service'] = nom.replace(`${projet}-`, '')
    if (dossier) Labels['com.docker.compose.project.working_dir'] = dossier
  }
  return {
    Id: createHash('sha256').update(nom).digest('hex'),
    Names: ['/' + nom],
    Image: `${nom}:latest`,
    State: 'running',
    Status: 'Up 2 hours',
    Labels,
    Ports: [],
    HostConfig: { NetworkMode: projet ? `${projet}_default` : 'bridge' },
    ...rest,
  }
}

export class FauxDocker {
  dir = mkdtempSync(join(tmpdir(), 'orbite-test-docker-'))
  socket = join(this.dir, 'docker.sock')
  conteneurs: FauxConteneur[] = []
  /** Les actions reçues : 'start banc-portail-app' … */
  actions: string[] = []
  /** Requêtes reçues (chemins). */
  requetes: string[] = []
  /** Flux de logs ouverts (pour écrire dedans ou vérifier qu'ils se ferment). */
  logs: Array<{ id: string; tail: string; res: ServerResponse; ferme: boolean }> = []
  /** Faire échouer la prochaine action avec ce message. */
  echec?: string
  private server: Server

  constructor() {
    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://docker')
      this.requetes.push(`${req.method} ${url.pathname}${url.search}`)
      const json = (code: number, body?: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(body === undefined ? '' : JSON.stringify(body))
      }
      if (req.method === 'GET' && url.pathname === '/containers/json') return json(200, this.conteneurs.map(({ inspect, stats, tty, ...c }) => c))
      const m = /^\/containers\/([^/]+)\/(json|stats|logs|start|stop|restart)$/.exec(url.pathname)
      if (!m) return json(404, { message: 'page not found' })
      const c = this.trouver(decodeURIComponent(m[1]))
      if (!c) return json(404, { message: `No such container: ${m[1]}` })
      switch (m[2]) {
        case 'json':
          return json(200, { Name: c.Names[0], Config: { Tty: !!c.tty }, ...c.inspect })
        case 'stats':
          return json(200, c.stats ?? {})
        case 'logs': {
          res.writeHead(200, { 'content-type': c.tty ? 'application/vnd.docker.raw-stream' : 'application/vnd.docker.multiplexed-stream' })
          const entree = { id: c.Id, tail: url.searchParams.get('tail') ?? '', res, ferme: false }
          res.on('close', () => (entree.ferme = true))
          this.logs.push(entree)
          return
        }
        default: {
          if (this.echec) {
            const e = this.echec
            this.echec = undefined
            return json(500, { message: e })
          }
          this.actions.push(`${m[2]} ${c.Names[0].slice(1)}`)
          if (m[2] === 'stop') Object.assign(c, { State: 'exited', Status: 'Exited (0) Less than a second ago' })
          else Object.assign(c, { State: 'running', Status: 'Up Less than a second' })
          return json(204)
        }
      }
    })
  }

  trouver(id: string) {
    return this.conteneurs.find((c) => c.Id.startsWith(id) || c.Names[0] === '/' + id)
  }

  /** Écrit une trame de logs (1 = stdout, 2 = stderr) dans le dernier flux ouvert. */
  ecrire(s: 1 | 2, txt: string) {
    const l = this.logs.at(-1)!
    const body = Buffer.from(txt)
    const h = Buffer.alloc(8)
    h[0] = s
    h.writeUInt32BE(body.length, 4)
    l.res.write(Buffer.concat([h, body]))
  }

  start() {
    return new Promise<void>((r) => this.server.listen(this.socket, () => r()))
  }

  async close() {
    for (const l of this.logs) l.res.destroy()
    this.server.closeAllConnections()
    await new Promise<void>((r) => this.server.close(() => r()))
    rmSync(this.dir, { recursive: true, force: true })
  }
}
