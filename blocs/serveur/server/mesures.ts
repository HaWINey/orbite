/**
 * Lectures pures (sans effet de bord) des mesures du serveur : /proc, df, sadf.
 * Tout est en octets, en secondes ou en millisecondes epoch ; l'heure du Québec ne sert qu'à l'affichage.
 */
import { join } from 'node:path'

export type Point = { t: number; l: number }
export type Iface = { nom: string; rx: number; tx: number }
export type Partition = { point: string; taille: number; utilise: number; libre: number }
export type Histoire = { debut: number; pas: number; l: number[] }

/** /proc/loadavg → [1 min, 5 min, 15 min] */
export function lireLoadavg(txt: string): [number, number, number] {
  const [a, b, c] = txt.trim().split(/\s+/).map(Number)
  if (![a, b, c].every(Number.isFinite)) throw new Error('/proc/loadavg illisible')
  return [a, b, c]
}

/** /proc/uptime → secondes depuis le démarrage */
export function lireUptime(txt: string): number {
  const s = Number(txt.trim().split(/\s+/)[0])
  if (!Number.isFinite(s)) throw new Error('/proc/uptime illisible')
  return s
}

/** /proc/meminfo → octets ; « utilisée » = totale − disponible (comme free). */
export function lireMeminfo(txt: string): { total: number; utilise: number } {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(txt)?.[1] ?? NaN) * 1024
  const total = kb('MemTotal')
  const dispo = kb('MemAvailable')
  if (!Number.isFinite(total) || !Number.isFinite(dispo)) throw new Error('/proc/meminfo illisible')
  return { total, utilise: total - dispo }
}

export function lireCoeurs(txt: string): number {
  return (txt.match(/^processor\s*:/gm) ?? []).length
}

const IFACE_CACHEE = /^(lo|veth|br-|docker|virbr)/

/** /proc/net/dev → compteurs des vraies interfaces (sans lo, veth, ponts Docker). */
export function lireNetDev(txt: string): Iface[] {
  const out: Iface[] = []
  for (const ligne of txt.split('\n')) {
    const m = /^\s*([^:\s]+):\s*(.*)$/.exec(ligne)
    if (!m || IFACE_CACHEE.test(m[1])) continue
    const f = m[2].trim().split(/\s+/).map(Number)
    if (f.length < 9) continue
    out.push({ nom: m[1], rx: f[0], tx: f[8] })
  }
  return out
}

/** Débit en octets par seconde entre deux lectures (jamais négatif). */
export function tauxReseau(avant: Iface[], apres: Iface[], ms: number): Iface[] {
  const s = Math.max(ms, 1) / 1000
  return apres.map((i) => {
    const a = avant.find((x) => x.nom === i.nom)
    const d = (n: number, o?: number) => (o === undefined || n < o ? 0 : Math.round((n - o) / s))
    return { nom: i.nom, rx: d(i.rx, a?.rx), tx: d(i.tx, a?.tx) }
  })
}

/** Sortie de `df -P -B1` → partitions (sans les montages /snap). */
export function lireDf(out: string): Partition[] {
  const res: Partition[] = []
  const vus = new Set<string>()
  for (const ligne of out.split('\n').slice(1)) {
    const m = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/.exec(ligne.trim())
    if (!m) continue
    const point = m[5]
    if (point.startsWith('/snap/') || vus.has(point)) continue
    vus.add(point)
    res.push({ point, taille: Number(m[2]), utilise: Number(m[3]), libre: Number(m[4]) })
  }
  return res
}

/** Sortie de `sadf -U -d <fichier> -- -q` → points {t (ms), l (charge 1 min)}. */
export function lireSadf(out: string): Point[] {
  const pts: Point[] = []
  for (const ligne of out.split('\n')) {
    if (!ligne || ligne.startsWith('#')) continue
    const f = ligne.split(';')
    if (f.length < 6) continue
    const t = Number(f[2]) * 1000
    const l = Number(f[5])
    if (Number.isFinite(t) && Number.isFinite(l)) pts.push({ t, l })
  }
  return pts
}

/** Les fichiers sysstat d'hier et d'aujourd'hui (sa<jour>, jour du serveur). */
export function sysstatFichiers(dir: string, now: Date): string[] {
  const hier = new Date(now.getTime() - 86_400_000)
  const nom = (d: Date) => `sa${String(d.getDate()).padStart(2, '0')}`
  return [join(dir, nom(hier)), join(dir, nom(now))]
}

/** Moyenne par créneau de `pas` ms sur [debut, fin[, trous comblés en ligne droite (bords prolongés). */
export function reechantillonner(pts: Point[], debut: number, fin: number, pas: number): Histoire {
  const n = Math.max(0, Math.ceil((fin - debut) / pas))
  const somme = new Array<number>(n).fill(0)
  const nb = new Array<number>(n).fill(0)
  for (const p of pts) {
    const i = Math.floor((p.t - debut) / pas)
    if (i < 0 || i >= n) continue
    somme[i] += p.l
    nb[i]++
  }
  const v: Array<number | null> = somme.map((s, i) => (nb[i] ? round2(s / nb[i]) : null))
  const pleins = v.flatMap((x, i) => (x === null ? [] : [i]))
  if (pleins.length === 0) return { debut, pas, l: [] }
  const l = v.map((x, i) => {
    if (x !== null) return x
    const g = [...pleins].reverse().find((j) => j < i)
    const d = pleins.find((j) => j > i)
    if (g === undefined) return v[d!]!
    if (d === undefined) return v[g]!
    return round2(v[g]! + ((v[d]! - v[g]!) * (i - g)) / (d - g))
  })
  return { debut, pas, l }
}

const round2 = (x: number) => Math.round(x * 100) / 100

export function mediane(xs: number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Le moment où a commencé la dernière série de points au-dessus du seuil (null si le dernier point est sous le seuil). */
export function debutTraine(pts: Point[], seuil: number): number | null {
  let debut: number | null = null
  for (let i = pts.length - 1; i >= 0 && pts[i].l > seuil; i--) debut = pts[i].t
  return debut
}

/**
 * Un épisode de charge au-dessus d'un seuil. Un creux plus court que `grace` ne le coupe pas
 * (la charge sur 1 min oscille). `passe` : début connu par l'historique, quand l'épisode a commencé avant nous.
 * Il ne compte qu'à la toute première mesure : un épisode qui commence ensuite, on l'a vu commencer en direct.
 */
export class Episode {
  depuis: number | null = null
  private sous: number | null = null
  private premiere = true
  constructor(
    readonly seuil: number,
    private readonly grace = 120_000,
  ) {}

  update(t: number, v: number, passe?: number | null): number | null {
    const avant = this.premiere ? passe : null
    this.premiere = false
    if (v > this.seuil) {
      this.sous = null
      if (this.depuis === null) this.depuis = avant != null && avant < t ? avant : t
    } else if (this.depuis !== null) {
      if (this.sous === null) this.sous = t
      if (t - this.sous >= this.grace) {
        this.depuis = null
        this.sous = null
      }
    }
    return this.depuis
  }
}

const fmtQc = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })

/** « 17 h 20 », toujours à l'heure du Québec (le serveur est en UTC). */
export function heureQuebec(ms: number): string {
  const p: Record<string, string> = {}
  for (const x of fmtQc.formatToParts(new Date(ms))) p[x.type] = x.value
  return `${Number(p.hour) % 24} h ${p.minute.padStart(2, '0')}`
}

/** « 25 min », « 1 h 05 » */
export function duree(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(min / 60)
  return h > 0 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${min} min`
}

/** « 10,30 » */
export const charge = (x: number) => x.toLocaleString('fr-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
