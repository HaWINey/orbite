import { open, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AToiItem, BlocContext } from '../../../server/src/types.ts'
import { parseJournal, resumer, SOURCES_DEFAUT } from './journal.ts'
import type { Etat, Ligne, SourceDef, SourceEtat } from './types.ts'

/**
 * Bloc Sauvegardes : lit les journaux existants (par défaut ~/crm-backup.log, écrit par les scripts du CRM),
 * montre la dernière réussite de chaque source, alerte (À toi, à surveiller) après 26 h sans réussite,
 * signale un ÉCHEC (planté) et rappelle ce qui n'a aucune sauvegarde connue (Plex, configs Docker).
 *
 * Lecture seule : le bloc ne lance aucun programme et n'écrit que dans son dataDir (etat.json).
 *
 * Réglages (config.blocs.sauvegardes, tous facultatifs) :
 *   journal        "~/crm-backup.log"
 *   seuilHeures    26
 *   sources        [{ id, titre, etiquette, journal?, ok?, seuilHeures? }]   (défaut : base, fichiers et git du CRM)
 *   sansSauvegarde ["Plex", "configs Docker"]
 *   planifierHref  "#/s/calendrier/nouvelle"   (où mène « Planifier » : le formulaire de nouvelle tâche)
 *   intervalle     60000              (ms entre deux lectures)
 */

const H = 3_600_000
const JOUR = 24 * H
const HREF = '#/s/sauvegardes/nas'
const MAX_LECTURE = 4 * 1024 * 1024
const SANS_DEFAUT = ['Plex', 'configs Docker']

type Memoire = { plusTardJusqua?: number; notifie?: Record<string, string> }

const tilde = (p: string) => (p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p)

const quandFmt = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'America/Toronto',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
/** « ven. 18 déc., 02 h 30 » → « ven. 18 déc. 02:30 », à l'heure du Québec. */
function quand(ms: number): string {
  const p: Record<string, string> = {}
  for (const x of quandFmt.formatToParts(new Date(ms))) p[x.type] = x.value
  return `${p.weekday} ${p.day} ${p.month} ${p.hour}:${p.minute}`
}

const duree = (ms: number) => {
  const h = Math.floor(ms / H)
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} j`
}

/** Les sources de la config, validées ; une source mal écrite est ignorée (et notée au journal d'Orbite). */
function lireSources(brut: unknown, log: (m: string) => void): SourceDef[] {
  if (!Array.isArray(brut)) return SOURCES_DEFAUT
  const out: SourceDef[] = []
  for (const s of brut) {
    if (!s || typeof s !== 'object') continue
    const { id, titre, etiquette, journal, ok, seuilHeures } = s as Record<string, unknown>
    if (typeof id !== 'string' || typeof titre !== 'string' || typeof etiquette !== 'string') {
      log(`source ignorée (id, titre et etiquette sont obligatoires) : ${JSON.stringify(s)}`)
      continue
    }
    if (ok !== undefined) {
      try {
        new RegExp(String(ok))
      } catch {
        log(`source ${id} ignorée : expression « ok » invalide`)
        continue
      }
    }
    out.push({
      id,
      titre,
      etiquette,
      ...(typeof journal === 'string' && { journal }),
      ...(ok !== undefined && { ok: String(ok) }),
      ...(Number.isFinite(Number(seuilHeures)) && seuilHeures !== undefined && { seuilHeures: Number(seuilHeures) }),
    })
  }
  return out
}

/** La fin du fichier (les 4 derniers Mo au plus) : le journal grossit d'environ 30 Ko par trimestre. */
async function lireFin(path: string): Promise<string> {
  const f = await open(path, 'r')
  try {
    const { size } = await f.stat()
    const n = Math.min(size, MAX_LECTURE)
    const buf = Buffer.alloc(n)
    await f.read(buf, 0, n, size - n)
    return buf.toString('utf8')
  } finally {
    await f.close()
  }
}

function raison(e: unknown, path: string): string {
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'ENOENT') return `${path} introuvable`
  if (code === 'EACCES') return `${path} : accès refusé`
  if (code === 'EISDIR') return `${path} est un dossier`
  return `${path} : ${(e as Error)?.message ?? e}`
}

const FAIRE = 'Demande à Claude de réparer cette sauvegarde. Tes données sont encore là, c’est la copie de secours qui n’est pas à jour.'

/** Les éléments « À toi » qui découlent de l'état. */
export function elementsAToi(e: Etat, now: number): Map<string, AToiItem> {
  const items = new Map<string, AToiItem>()
  const illisibles = new Map<string, string>()
  for (const s of e.sources) {
    if (s.statut === 'illisible') {
      illisibles.set(s.journal, s.erreurLecture ?? s.journal)
    } else if (s.statut === 'echec' && s.derniereErreur) {
      items.set(`source:${s.id}`, {
        title: `${s.titre} : la sauvegarde a échoué`,
        detail: `La copie de secours n’a pas marché (${quand(s.derniereErreur.at)}). Message : ${s.derniereErreur.msg}`,
        faire: FAIRE,
        severity: 'fault',
        notify: false, // le bloc notifie lui-même chaque source qui tombe
        href: HREF,
      })
    } else if (s.statut === 'vieille' && s.derniereReussite) {
      items.set(`source:${s.id}`, {
        title: `${s.titre} : aucune sauvegarde depuis ${duree(now - s.derniereReussite)}`,
        detail: `La copie de secours devrait se faire au moins aux ${s.seuilHeures} h. La dernière bonne : ${quand(s.derniereReussite)}.`,
        faire: FAIRE,
        severity: 'caution',
        href: HREF,
      })
    } else if (s.statut === 'inconnue') {
      items.set(`source:${s.id}`, {
        title: `${s.titre} : aucune sauvegarde trouvée`,
        detail: 'Orbite ne trouve aucune trace d’une copie de secours réussie.',
        faire: FAIRE,
        severity: 'caution',
        href: HREF,
      })
    }
  }
  if (illisibles.size) {
    items.set('journal', {
      title: 'Impossible de vérifier les sauvegardes',
      detail: `Orbite n’arrive pas à lire le fichier qui dit si elles ont marché : ${[...illisibles.values()].join(' · ')}.`,
      faire: 'Demande à Claude de regarder pourquoi. Les sauvegardes roulent peut-être quand même.',
      severity: 'caution',
      href: HREF,
    })
  }
  if (e.sans.length && !(e.plusTardJusqua && e.plusTardJusqua > now)) {
    const [a, b, ...reste] = e.sans
    items.set('sans', {
      title: b ? `${a} et ${b} sans sauvegarde` : `${a} sans sauvegarde`,
      detail: `Si le disque brise, ${b ? 'leurs réglages sont perdus' : 'ses réglages sont perdus'} : il n’y en a pas de copie.` + (reste.length ? ` Pareil pour : ${reste.join(', ')}.` : ''),
      faire: 'Touche Planifier pour ajouter une copie automatique, ou Plus tard pour y revenir dans une semaine.',
      severity: 'caution',
      cachable: false,
      // « Planifier » ouvre le formulaire de nouvelle tâche du calendrier (action { label, href } du cœur).
      actions: [
        { label: 'Planifier', href: e.planifierHref },
        { label: 'Plus tard', topic: 'sauvegardes', action: 'plusTard', data: { jours: 7 }, ghost: true },
      ],
    })
  }
  return items
}

export async function register(ctx: BlocContext) {
  const cfg = ctx.blocConfig
  const journalDefaut = typeof cfg.journal === 'string' ? cfg.journal : '~/crm-backup.log'
  const seuil = Number.isFinite(Number(cfg.seuilHeures)) && cfg.seuilHeures !== undefined ? Number(cfg.seuilHeures) : 26
  const sources = lireSources(cfg.sources, ctx.log)
  const sans = Array.isArray(cfg.sansSauvegarde) ? cfg.sansSauvegarde.map(String) : SANS_DEFAUT
  const planifierHref = typeof cfg.planifierHref === 'string' && cfg.planifierHref.startsWith('#/') ? cfg.planifierHref : '#/s/calendrier/nouvelle'
  const intervalle = Math.max(1000, Number(cfg.intervalle ?? 60_000) || 60_000)
  const fichierMemoire = join(ctx.dataDir, 'etat.json')

  let memoire: Memoire = {}
  try {
    memoire = JSON.parse(await readFile(fichierMemoire, 'utf8'))
  } catch {
    /* première fois */
  }
  const sauver = () => writeFile(fichierMemoire, JSON.stringify(memoire, null, 2)).catch((e) => ctx.log(`etat.json : ${e}`))

  let etat: Etat | undefined
  let cles = new Set<string>()

  async function calculer(now: number): Promise<Etat> {
    const parJournal = new Map<string, { lignes: Ligne[] } | { erreur: string }>()
    for (const s of sources) {
      const brut = s.journal ?? journalDefaut
      if (parJournal.has(brut)) continue
      const path = tilde(brut)
      try {
        parJournal.set(brut, { lignes: parseJournal(await lireFin(path)) })
      } catch (e) {
        parJournal.set(brut, { erreur: raison(e, brut) })
      }
    }
    const etats: SourceEtat[] = sources.map((s) => {
      const brut = s.journal ?? journalDefaut
      const j = parJournal.get(brut)!
      if ('erreur' in j) {
        const r = resumer(s, brut, [], now, seuil)
        return { ...r, statut: 'illisible', erreurLecture: j.erreur }
      }
      return resumer(s, brut, j.lignes, now, seuil)
    })
    return {
      maj: now,
      sources: etats,
      sans,
      ...(memoire.plusTardJusqua && memoire.plusTardJusqua > now && { plusTardJusqua: memoire.plusTardJusqua }),
      planifierHref,
    }
  }

  function appliquer(e: Etat, now: number) {
    const items = elementsAToi(e, now)
    for (const k of cles) if (!items.has(k)) ctx.atoi.set(k, null)
    for (const [k, item] of items) ctx.atoi.set(k, item)
    cles = new Set(items.keys())

    // Une notification par source qui tombe (échec ou trop vieille), pas à chaque lecture ; elle se réarme au retour au calme.
    const notifie = { ...memoire.notifie }
    let change = false
    for (const s of e.sources) {
      const mauvais = s.statut === 'echec' || s.statut === 'vieille'
      if (mauvais && notifie[s.id] !== s.statut) {
        const item = items.get(`source:${s.id}`)
        if (item) ctx.notify({ title: 'Sauvegardes', body: item.title, href: HREF, tag: `sauvegardes:${s.id}` })
        notifie[s.id] = s.statut
        change = true
      } else if (!mauvais && notifie[s.id]) {
        delete notifie[s.id]
        change = true
      }
    }
    if (change) {
      memoire = { ...memoire, notifie }
      void sauver()
    }
  }

  let file: Promise<Etat> = Promise.resolve(undefined as unknown as Etat)
  /** Relit les journaux (une lecture à la fois), publie et met À toi à jour. */
  function relire(): Promise<Etat> {
    file = file.then(async () => {
      const now = Date.now()
      try {
        etat = await calculer(now)
        ctx.hub.publish('sauvegardes:etat', etat)
        appliquer(etat, now)
      } catch (e) {
        ctx.log(`lecture des sauvegardes : ${e}`)
      }
      return etat!
    })
    return file
  }

  ctx.hub.provide('sauvegardes:etat', async () => etat ?? (await relire()))

  ctx.hub.onAction('sauvegardes', 'relire', async () => {
    const e = await relire()
    return { maj: e.maj }
  })

  ctx.hub.onAction('sauvegardes', 'plusTard', async (data: { jours?: unknown } | undefined) => {
    const jours = Math.min(90, Math.max(1, Number(data?.jours ?? 7) || 7))
    memoire = { ...memoire, plusTardJusqua: Date.now() + jours * JOUR }
    await sauver()
    await relire()
    return { jusqua: memoire.plusTardJusqua }
  })

  ctx.hub.onAction('sauvegardes', 'rappeler', async () => {
    const { plusTardJusqua: _, ...reste } = memoire
    memoire = reste
    await sauver()
    await relire()
    return true
  })

  ctx.app.get('/api/b/sauvegardes/etat', async () => etat ?? (await relire()))

  await relire()
  const timer = setInterval(() => void relire(), intervalle)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))
}
