/**
 * Word, Excel et PowerPoint dans la page, avec Collabora (bureau/compose.yml).
 *
 * - Le navigateur parle à Collabora par un relais à part (réglage `port`, publié par `tailscale serve`) : une autre
 *   origine que celle d'Orbite, donc un document piégé ne peut rien demander à Orbite.
 * - Collabora lit et enregistre par WOPI, sur le pont Docker interne ; lui seul y a droit, avec un jeton signé qui ne vaut
 *   que pour un fichier.
 * - Chaque enregistrement garde l'ancienne version (versions.ts) et n'écrase jamais un fichier changé ailleurs :
 *   Collabora demande alors quoi faire.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants, createReadStream, createWriteStream, readFileSync, writeFileSync } from 'node:fs'
import { access, open, stat } from 'node:fs/promises'
import http, { type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Duplex } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { checkOrigin, checkTailscale } from '../../../server/src/auth.ts'
import type { BlocContext } from '../../../server/src/types.ts'
import { ErreurFichier, type Acces } from './acces.ts'
import { extDe, nomDe, type Ouvert } from './types.ts'
import type { Versions } from './versions.ts'

export type Reglages = {
  /** Le port public (https en vrai, celui du relais en essai). */
  port: number
  /** Le port local du relais, sur 127.0.0.1. */
  relais: number
  /** Où Collabora rejoint Orbite : l'adresse du pont Docker. */
  hote: string
  wopi: number
  collabora: string
}
type Jeton = { c: string; v?: string; w: boolean; o: string; exp: number; /** Changé par « Revenir à… ». */ n?: string }

const SEMAINE = 7 * 86_400_000
const date = (ms: number) => new Date(Math.floor(ms)).toISOString()
/** Ce que le navigateur a le droit de demander à Collabora : ni administration, ni conversion, ni mesures. */
const PERMIS = /^\/(browser\/(?!.*\/admin\/)[\w./@~+-]+|cool\/(ws|clipboard|media|http[^/]+\/[\w./-]+)|hosting\/capabilities)$/

export async function bureau(ctx: BlocContext, acces: Acces, versions: Versions, r: Reglages, enregistre: (chemin: string) => void) {
  const co = new URL(r.collabora)
  const cle = (() => {
    const p = join(ctx.dataDir, 'bureau.cle')
    try {
      return readFileSync(p)
    } catch {
      const k = randomBytes(32)
      writeFileSync(p, k, { mode: 0o600 })
      return k
    }
  })()
  const sceau = (s: string) => createHmac('sha256', cle).update(s).digest()
  const signer = (j: Jeton) => {
    const c = Buffer.from(JSON.stringify(j)).toString('base64url')
    return `${c}.${sceau(c).toString('base64url')}`
  }
  const lire = (t: string | null): Jeton | null => {
    const [c, s] = (t ?? '').split('.')
    if (!c || !s) return null
    const a = Buffer.from(s, 'base64url')
    const b = sceau(c)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const j = JSON.parse(Buffer.from(c, 'base64url').toString()) as Jeton
    return j.exp > ctx.now() ? j : null
  }
  /**
   * Le même document pour tous les appareils : ils y travaillent ensemble. Après « Revenir à… », un nouveau numéro :
   * Collabora garde un moment l'ancien contenu en mémoire et le montrerait encore.
   */
  const revenus = new Map<string, string>()
  const numero = (reel: string, v = '', n = '') => sceau(`${reel}\0${v}\0${n}`).toString('hex').slice(0, 32)

  let formats: { at: number; par: Map<string, { url: string; edit: boolean }> } | null = null
  async function ouvreurs() {
    if (formats && ctx.now() - formats.at < 60_000) return formats.par
    const x = await ctx.fetch(`${co.origin}/hosting/discovery`, { signal: AbortSignal.timeout(5000) }).then((a) => (a.ok ? a.text() : Promise.reject(new Error(String(a.status)))))
    const par = new Map<string, { url: string; edit: boolean }>()
    for (const [, a] of x.matchAll(/<action([^>]*)>/g)) {
      const g = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(a)?.[1]
      const ext = g('ext')
      const url = g('urlsrc')
      const edit = g('name') === 'edit'
      if (ext && url && (edit || !par.has(ext))) par.set(ext, { url: url.replaceAll('&amp;', '&'), edit })
    }
    formats = { at: ctx.now(), par }
    return par
  }

  ctx.hub.onAction('fichiers', 'ouvrir', async (d): Promise<Ouvert> => {
    const f = await acces.fichier(d?.chemin)
    const v = d?.version === undefined ? undefined : String(d.version)
    if (v !== undefined) await versions.chemin(f, v)
    let ici: URL
    try {
      ici = new URL(String(d?.origine))
    } catch {
      throw new Error('Page inconnue.')
    }
    const par = await ouvreurs().catch(() => {
      throw new Error('Le logiciel qui ouvre Word et Excel ne répond pas. Réessaie dans une minute.')
    })
    const o = par.get(extDe(f.chemin))
    if (!o) throw new Error('Ce format ne s’ouvre pas ici. Télécharge-le, ou donne-le à Claude.')
    const peut = (p: string) => access(p, constants.W_OK).then(() => true, () => false)
    const ecriture = v === undefined && o.edit && f.ecriture && (await peut(f.reel)) && (await peut(dirname(f.reel)))
    const exp = ctx.now() + SEMAINE
    const n = v === undefined ? revenus.get(f.reel) : undefined
    const src = `http://${r.hote}:${r.wopi}/wopi/files/${numero(f.reel, v, n)}`
    const u = new URL(o.url)
    return {
      action: `${ici.protocol}//${ici.hostname}:${r.port}${u.pathname}?WOPISrc=${encodeURIComponent(src)}&lang=fr-CA&closebutton=0`,
      jeton: signer({ c: f.chemin, v, w: ecriture, o: ici.origin, exp, n }),
      exp,
      ecriture,
    }
  })

  /* ---------- WOPI : Collabora lit et enregistre ---------- */

  const dire = (s: ServerResponse, code: number, o: unknown = {}) => void s.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(o))

  async function recevoir(q: IncomingMessage, tmp: string): Promise<void> {
    await pipeline(q, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }))
    const { size } = await stat(tmp)
    const dit = q.headers['content-length']
    if (!size || (dit !== undefined && Number(dit) !== size)) throw new ErreurFichier(400, 'Document incomplet.')
  }
  /** Un zip (docx, xlsx, odt…) ou un vieux format Office : rien d'autre ne remplace un document. */
  async function verifier(tmp: string, avant: string): Promise<void> {
    const tete = async (p: string) => {
      const f = await open(p)
      try {
        return (await f.read(Buffer.alloc(4), 0, 4, 0)).buffer.toString('hex')
      } finally {
        await f.close()
      }
    }
    const t = await tete(tmp)
    if (t !== '504b0304' && t !== 'd0cf11e0' && t !== (await tete(avant))) throw new ErreurFichier(400, 'Document illisible.')
  }

  async function wopi(q: IncomingMessage, s: ServerResponse): Promise<void> {
    const u = new URL(q.url ?? '/', 'http://x')
    const m = /^\/wopi\/files\/([0-9a-f]{32})(\/contents)?$/.exec(u.pathname)
    if (q.socket.remoteAddress?.replace('::ffff:', '') !== co.hostname || !m) return dire(s, 404)
    const j = lire(u.searchParams.get('access_token'))
    if (!j) return dire(s, 401)
    const f = await acces.fichier(j.c)
    if (numero(f.reel, j.v, j.n) !== m[1]) return dire(s, 401)
    const reel = j.v === undefined ? f.reel : await versions.chemin(f, j.v)
    const st = await stat(reel)
    if (q.method === 'GET' && m[2]) {
      s.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size })
      return pipeline(createReadStream(reel), s)
    }
    if (q.method === 'GET') {
      return dire(s, 200, {
        BaseFileName: nomDe(f.chemin),
        Size: st.size,
        Version: String(Math.floor(st.mtimeMs)),
        LastModifiedTime: date(st.mtimeMs),
        OwnerId: 'orbite',
        UserId: 'orbite',
        UserFriendlyName: 'Moi',
        UserCanWrite: j.w,
        UserCanNotWriteRelative: true,
        PostMessageOrigin: j.o,
        EnableInsertRemoteImage: false,
      })
    }
    if (q.method !== 'POST' || !m[2]) return dire(s, 501)
    if (!j.w || j.v !== undefined) return dire(s, 403)
    // Vide quand l’utilisateur a choisi « écraser » dans Collabora ; l'autre contenu est alors gardé comme version.
    const connu = q.headers['x-cool-wopi-timestamp'] ?? q.headers['x-lool-wopi-timestamp']
    const encore = async () => {
      if (connu && date((await stat(f.reel)).mtimeMs) !== connu) throw new ErreurFichier(409, 'Le fichier a changé ailleurs.')
    }
    const mtime = await versions.seul(f.reel, async () => {
      await encore()
      return versions.remplacer(f, async (tmp) => {
        await recevoir(q, tmp)
        await verifier(tmp, f.reel)
      }, encore)
    })
    enregistre(f.chemin)
    dire(s, 200, { LastModifiedTime: date(mtime) })
  }
  const serveurWopi = http.createServer((q, s) => {
    wopi(q, s).catch((e) => {
      const c = e instanceof ErreurFichier ? e.status : 500
      if (c === 500 && (e as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') ctx.log(`bureau : ${(e as Error).message}`)
      if (s.headersSent) return s.destroy()
      q.resume()
      dire(s, c, c === 409 ? { COOLStatusCode: 1010 } : {})
    })
  })

  /* ---------- Le relais vers Collabora ---------- */

  const versCollabora = (q: IncomingMessage) => {
    const h: IncomingHttpHeaders = { ...q.headers }
    for (const k of Object.keys(h)) if (k.startsWith('tailscale-')) delete h[k]
    return http.request({ host: co.hostname, port: co.port || 80, method: q.method, path: q.url, headers: h })
  }
  const hoteDe = (x: string | undefined) => {
    try {
      return new URL(x ?? '').hostname
    } catch {
      return ''
    }
  }
  const permis = (q: IncomingMessage, ws: boolean) => {
    const chemin = (q.url ?? '').split('?')[0]
    if (!checkTailscale(q.headers, ctx.config).ok || chemin.includes('..') || !PERMIS.test(chemin)) return false
    // La page d'Orbite (même nom, autre port) envoie le formulaire d'ouverture ; le reste vient de Collabora lui-même.
    return checkOrigin(q.headers, ctx.config) || (!ws && q.method === 'POST' && chemin.endsWith('/cool.html') && hoteDe(q.headers.origin) === hoteDe(`http://${q.headers.host}`))
  }
  const relais = http.createServer((q, s) => {
    if (!permis(q, false)) return void s.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Refusé.')
    const p = versCollabora(q)
    p.on('response', (a) => {
      const h = { ...a.headers }
      const csp = h['content-security-policy']
      if (typeof csp === 'string') h['content-security-policy'] = csp.replace(/frame-ancestors[^;]*/, `frame-ancestors ${ctx.config.dev ? 'http' : 'https'}://${hoteDe(`http://${q.headers.host}`)}:*`)
      delete h['x-frame-options']
      s.writeHead(a.statusCode ?? 502, h)
      pipeline(a, s).catch(() => s.destroy())
    })
    p.on('error', () => (s.headersSent ? s.destroy() : s.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Le logiciel qui ouvre les documents ne répond pas.')))
    s.on('close', () => p.destroy())
    q.pipe(p)
  })
  const liens = new Map<Duplex, string>()
  // Collabora n'essaie qu'une fois de se rebrancher : après une coupure, la page demande si elle doit rouvrir.
  ctx.hub.onAction('fichiers', 'branche', (d) => {
    const j = String(d?.jeton ?? '')
    return { branche: j.length > 40 && [...liens.values()].some((u) => u.includes(j)) }
  })
  relais.on('upgrade', (q: IncomingMessage, s: Duplex, tete: Buffer) => {
    s.on('error', () => s.destroy())
    if (!permis(q, true)) return void s.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    const p = versCollabora(q)
    p.on('error', () => s.destroy())
    p.on('response', (a) => (a.resume(), s.end(`HTTP/1.1 ${a.statusCode} Refus\r\nConnection: close\r\n\r\n`)))
    p.on('upgrade', (a, c, suite) => {
      const h = a.rawHeaders.reduce((t, x, i) => t + x + (i % 2 ? '\r\n' : ': '), '')
      s.write(`HTTP/1.1 101 Switching Protocols\r\n${h}\r\n`)
      if (suite.length) s.write(suite)
      if (tete.length) c.write(tete)
      liens.set(s, q.url ?? '')
      c.on('error', () => s.destroy()).on('close', () => s.destroy())
      s.on('end', () => s.destroy()) // l'appareil est parti
      s.on('close', () => (liens.delete(s), c.destroy()))
      c.pipe(s).pipe(c)
    })
    p.end()
  })

  /** Au démarrage du serveur, le pont Docker peut arriver après Orbite : on réessaie jusqu'à ce qu'il soit là. */
  const essais = new Set<NodeJS.Timeout>()
  let fini = false
  const ecouter = (x: Server, port: number, host: string) =>
    new Promise<void>((ok) => {
      let dit = false
      const essai = () => void (fini || x.listen(port, host))
      x.on('listening', ok)
      x.on('error', (e) => {
        if (!dit) ctx.log(`bureau : ${e.message}, nouvel essai régulier`)
        dit = true
        const t = setTimeout(() => (essais.delete(t), essai()), 5000).unref()
        essais.add(t)
        ok()
      })
      essai()
    })
  await Promise.all([ecouter(serveurWopi, r.wopi, r.hote), ecouter(relais, r.relais, '127.0.0.1')])

  return {
    revenu: (reel: string) => void revenus.set(reel, randomBytes(8).toString('hex')),
    fermer() {
      fini = true
      for (const t of essais) clearTimeout(t)
      for (const s of liens.keys()) s.destroy()
      for (const x of [relais, serveurWopi]) {
        x.close()
        x.closeIdleConnections()
      }
    },
  }
}
