/**
 * Bloc Agenda : les événements et les tâches de l’utilisateur, avec le travail de Battlefield à côté.
 * Fichier : dataDir/agenda.json (voir magasin.ts). Synchro dans les deux sens : synchro.ts.
 *
 * Sujet : 'agenda:etat' (Etat)
 * Actions (topic 'agenda') :
 *   enregistrer {evenement, jour?}       jour = seulement cette fois-ci d'une série → {id}
 *   supprimer {id, jour?}                → {evenement} (pour « Annuler »)
 *   restaurer {evenement}                → true
 *   tache {tache} · tacheFaite {id, fait} · tacheSupprimer {id}
 *   deplacerTravail {type, id, debut, fin}   un rendez-vous de Battlefield (ses rappels au client suivent)
 *   tacheCrm {titre, echeance?, notes?} · tacheCrmFaite {id}
 *   preparer {id}                        → ce qu'il faut savoir avant une visite (lead)
 *   ignorer {cle} · rafraichir
 * Réglages (config.blocs.agenda) : crm, cle, moi (id), nom, ouvre, ferme, matin, soir ('' = pas de résumé), depart (défaut vrai).
 */
import { randomUUID } from 'node:crypto'
import type { BlocContext } from '../../../server/src/types.ts'
import { J, MIN, estJour, estMur, instant, jourDe, lundi, mur, plus, toutes } from '../temps.ts'
import type { Depart, Etat, Evenement, Rec, Tache, TacheCrm } from '../types.ts'
import { Crm, type Lecture } from './crm.ts'
import { Magasin } from './magasin.ts'
import { conflits, placer, type Occupe } from './plan.ts'
import { Synchro } from './synchro.ts'

const texte = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const HREF = '#/s/agenda/jour'
const heure = (ms: number) => {
  const m = mur(ms)
  return `${+m.slice(11, 13)} h${m.slice(14) === '00' ? '' : ` ${m.slice(14)}`}`
}

export function lireEvenement(x: any, id: string): Evenement {
  const titre = texte(x?.titre, 200)
  if (!titre) throw new Error('Donne un titre à l’événement.')
  const journee = x.journee === true
  const bon = journee ? estJour : estMur
  if (!bon(x.debut) || !bon(x.fin)) throw new Error('La date ou l’heure n’est pas valide.')
  if (journee ? x.fin < x.debut : x.fin <= x.debut) throw new Error('La fin doit venir après le début.')
  let rec: Rec | undefined
  if (x.rec) {
    if (!['jour', 'semaine', 'mois', 'annee'].includes(x.rec.freq)) throw new Error('Cette répétition n’est pas valide.')
    const jours = Array.isArray(x.rec.jours) ? [...new Set<number>(x.rec.jours.filter((j: unknown) => Number.isInteger(j) && (j as number) >= 0 && (j as number) <= 6))].sort() : []
    if (x.rec.fin && (!estJour(x.rec.fin) || x.rec.fin < x.debut.slice(0, 10))) throw new Error('La répétition finit avant de commencer.')
    rec = { freq: x.rec.freq, ...(x.rec.freq === 'semaine' && jours.length ? { jours } : {}), ...(x.rec.fin ? { fin: x.rec.fin } : {}) }
  }
  const lieu = texte(x.lieu, 300), notes = texte(x.notes, 5000)
  return {
    id, titre, journee, debut: x.debut, fin: x.fin,
    genre: x.genre === 'travail' ? 'travail' : 'perso',
    rappels: Array.isArray(x.rappels) ? [...new Set<number>(x.rappels.filter((r: unknown) => Number.isInteger(r) && (r as number) >= 0 && (r as number) <= 40_320))].slice(0, 6) : [],
    bloque: x.bloque !== false,
    ...(lieu ? { lieu } : {}), ...(notes ? { notes } : {}), ...(rec ? { rec } : {}),
    sauf: rec && Array.isArray(x.sauf) ? x.sauf.filter(estJour) : [],
  }
}

export function lireTache(x: any, avant: Tache | undefined, now: number): Tache {
  const titre = texte(x?.titre, 200)
  if (!titre) throw new Error('Donne un titre à la tâche.')
  if (x.echeance && !estJour(x.echeance)) throw new Error('L’échéance n’est pas une date valide.')
  if (x.place && !estMur(x.place)) throw new Error('L’heure de la tâche n’est pas valide.')
  const notes = texte(x.notes, 5000)
  return {
    id: avant?.id ?? randomUUID(), titre, cree: avant?.cree ?? now,
    duree: Math.min(720, Math.max(5, Math.round(Number(x.duree) || 30))),
    ...(notes ? { notes } : {}), ...(x.echeance ? { echeance: x.echeance } : {}), ...(x.place ? { place: x.place } : {}), ...(avant?.fait ? { fait: avant.fait } : {}),
  }
}

export async function register(ctx: BlocContext) {
  const c = ctx.blocConfig as Record<string, unknown>
  const m = new Magasin(ctx.dataDir)
  await m.charger()
  const d = () => m.d

  const actif = [c.crm, c.cle, c.moi].every((x) => typeof x === 'string' && x)
  const moi = String(c.moi ?? '')
  const crm = actif ? new Crm({ crm: String(c.crm).replace(/\/$/, ''), cle: String(c.cle), moi, nom: String(c.nom ?? '') }, ctx.fetch) : null
  const synchro = crm ? new Synchro(d, () => m.garder(), crm, moi) : null
  const ouvre = String(c.ouvre ?? '08:00'), ferme = String(c.ferme ?? '20:00')

  let lu: Lecture = { travail: [], chantiers: [], de: 0, a: 0 }
  let tachesCrm: TacheCrm[] = []
  let trajets: Array<{ cle: string; minutes: number; depuis: string }> = []
  let luA: number | null = null
  let erreur: string | null = null
  /** La neige et le verglas annoncés par le bloc météo. */
  let episodes: Array<{ type: string; de: number; a: number; prob: number }> = []
  const surMeteo = (e: { episodes?: typeof episodes }) => {
    episodes = e?.episodes ?? []
    publier()
  }
  ctx.events.on('meteo', surMeteo)

  const occupes = (de: number, a: number): Occupe[] => [
    ...toutes(d().evenements, de, a).filter((f) => !f.ev.journee && f.ev.bloque).map((f) => ({ cle: f.ev.id, titre: f.ev.titre, debut: f.debut, fin: f.fin, perso: true })),
    ...lu.travail.filter((t) => t.mien && !t.journee && t.fin > de && t.debut < a).map((t) => ({ cle: `${t.type}:${t.id}`, titre: t.titre, debut: t.debut, fin: t.fin, perso: false })),
  ]

  function departs(now: number): Depart[] {
    const res: Depart[] = []
    for (const t of trajets) {
      const r = lu.travail.find((x) => `${x.type}:${x.id}` === t.cle)
      if (!r?.mien || r.debut < now) continue
      const partir = r.debut - t.minutes * MIN
      const glisse = episodes.find((e) => ['neige', 'verglas', 'melange'].includes(e.type) && e.prob >= 50 && e.de < r.debut && e.a > partir)
      const marge = glisse ? Math.max(5, Math.ceil((t.minutes * (glisse.type === 'neige' ? 0.25 : 0.4)) / 5) * 5) : 0
      res.push({ cle: t.cle, partir: partir - marge * MIN, minutes: t.minutes, marge, depuis: t.depuis, ...(glisse ? { raison: glisse.type === 'neige' ? 'neige' : 'route glissante' } : {}) })
    }
    return res
  }

  function etat(): Etat {
    const now = ctx.now()
    const occ = occupes(now - J, now + 21 * J)
    return {
      evenements: d().evenements,
      taches: d().taches,
      travail: lu.travail,
      chantiers: lu.chantiers,
      tachesCrm,
      places: placer(d().taches, occ, now, { ouvre, ferme, jours: 14 }),
      departs: departs(now),
      conflits: conflits(occ, now).filter((x) => !d().ignores[x.cle]),
      synchro: { active: !!crm, lu: luA, erreur: erreur ?? [...(synchro?.refus.values() ?? [])][0]?.message ?? null, attente: synchro?.attente() ?? 0 },
      de: lu.de,
      a: lu.a,
      crm: String(c.web ?? 'https://battlefieldmanagement.com'),
    }
  }

  let montres = new Set<string>()
  function publier() {
    const e = etat()
    ctx.hub.publish('agenda:etat', e)
    const vus = new Set<string>()
    for (const x of e.conflits) {
      vus.add(x.cle)
      ctx.atoi.set(x.cle, {
        title: `${x.a} et ${x.b} en même temps`,
        detail: `${new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', weekday: 'long', day: 'numeric', month: 'long' }).format(x.debut)}, ${heure(x.debut)}. Tu ne peux pas être aux deux.`,
        faire: 'Touche Ouvrir pour en déplacer un, ou « C’est voulu » si c’est correct.',
        severity: 'caution',
        cachable: false,
        href: `${HREF}~${jourDe(x.debut)}`,
        actions: [{ label: 'C’est voulu', topic: 'agenda', action: 'ignorer', data: { cle: x.cle }, ghost: true }],
      })
    }
    for (const k of montres) if (!vus.has(k)) ctx.atoi.set(k, null)
    montres = vus
  }
  ctx.hub.provide('agenda:etat', etat)

  /* ---------- Synchro : une passe à la fois ---------- */
  let passe: Promise<void> | null = null
  let encore = false
  async function unePasse(lire: boolean) {
    if (!crm || !synchro) return
    try {
      await synchro.pousser()
      if (lire) {
        const de = instant(plus(lundi(jourDe(ctx.now())), -28))
        const [l, t, r] = await Promise.all([crm.lire(de, 126), crm.taches(), crm.trajets(ctx.now(), 2).catch(() => [])])
        lu = { ...l, travail: await synchro.reprendre(l) }
        tachesCrm = t
        trajets = r
        luA = ctx.now()
      }
      erreur = null
    } catch (e) {
      const dit = e instanceof Error ? e.message : String(e)
      if (dit !== erreur) ctx.log(`agenda : ${dit}`)
      erreur = /fetch failed|timeout|aborted/i.test(dit) ? 'Battlefield ne répond pas. Tes changements sont gardés et partiront dès son retour.' : dit
    }
    publier()
  }
  let lireAussi = false
  const synchroniser = (lire = true): Promise<void> => {
    lireAussi ||= lire
    if (passe) {
      encore = true
      return passe
    }
    passe = (async () => {
      do {
        encore = false
        const l = lireAussi
        lireAussi = false
        await unePasse(l)
      } while (encore)
    })().finally(() => (passe = null))
    return passe
  }

  const change = async () => {
    await m.garder()
    publier()
    void synchroniser(false)
  }

  /* ---------- Actions ---------- */
  const trouver = (id: unknown) => {
    const e = d().evenements.find((x) => x.id === id)
    if (!e) throw new Error('Cet événement n’existe plus.')
    return e
  }
  const agir = (nom: string, fn: (x: any) => unknown) => ctx.hub.onAction('agenda', nom, (x) => fn(x ?? {}))

  agir('enregistrer', async ({ evenement: x, jour }) => {
    if (x?.id) {
      const avant = trouver(x.id)
      if (jour && avant.rec) {
        if (!estJour(jour)) throw new Error('Jour invalide.')
        const seul = lireEvenement({ ...x, rec: undefined }, randomUUID())
        avant.sauf = [...new Set([...avant.sauf, jour])]
        d().evenements.push(seul)
        await change()
        return { id: seul.id }
      }
      // Les jours retirés restent ceux du serveur, tant que la série reste une série.
      const e = lireEvenement({ ...x, sauf: avant.sauf }, avant.id)
      d().evenements = d().evenements.map((y) => (y.id === e.id ? e : y))
      await change()
      return { id: e.id }
    }
    const e = lireEvenement({ ...x, sauf: [] }, randomUUID())
    d().evenements.push(e)
    await change()
    return { id: e.id }
  })

  agir('supprimer', async ({ id, jour }) => {
    const e = trouver(id)
    const copie = structuredClone(e)
    if (jour && e.rec) {
      if (!estJour(jour)) throw new Error('Jour invalide.')
      e.sauf = [...new Set([...e.sauf, jour])]
    } else {
      d().evenements = d().evenements.filter((x) => x.id !== id)
      const l = d().liens[e.id]
      if (l?.crm) d().aEffacer.push(l.crm)
      delete d().liens[e.id]
    }
    await change()
    return { evenement: copie, approbation: !!crm && copie.genre === 'travail' && !(jour && copie.rec) }
  })

  agir('restaurer', async ({ evenement: x }) => {
    if (typeof x?.id !== 'string' || !/^[\w-]{8,64}$/.test(x.id)) throw new Error('Rien à remettre.')
    const e = lireEvenement(x, x.id)
    const l = d().liens[e.id]
    // Un jour remis dans une série : on refait la série dans le CRM.
    if (l) l.copie = ''
    d().evenements = [...d().evenements.filter((y) => y.id !== e.id), e]
    await change()
    return true
  })

  agir('tache', async ({ tache: x }) => {
    const avant = x?.id ? d().taches.find((t) => t.id === x.id) : undefined
    if (x?.id && !avant) throw new Error('Cette tâche n’existe plus.')
    const t = lireTache(x, avant, ctx.now())
    d().taches = avant ? d().taches.map((y) => (y.id === t.id ? t : y)) : [...d().taches, t]
    await change()
    return { id: t.id }
  })
  agir('tacheFaite', async ({ id, fait }) => {
    const t = d().taches.find((x) => x.id === id)
    if (!t) throw new Error('Cette tâche n’existe plus.')
    if (fait === false) delete t.fait
    else t.fait = ctx.now()
    await change()
    return true
  })
  agir('tacheSupprimer', async ({ id }) => {
    d().taches = d().taches.filter((x) => x.id !== id)
    await change()
    return true
  })

  const exigeCrm = () => {
    if (!crm) throw new Error('Battlefield n’est pas branché.')
    return crm
  }
  agir('deplacerTravail', async ({ type, id, debut, fin }) => {
    const t = lu.travail.find((x) => x.type === type && x.id === id)
    if (!t?.modifiable) throw new Error('Ce rendez-vous ne peut pas être déplacé d’ici.')
    if (![debut, fin].every(Number.isFinite) || fin <= debut) throw new Error('L’heure n’est pas valide.')
    const r = await exigeCrm().outil('agenda_deplacer', { type, id, debut: new Date(debut).toISOString(), fin: new Date(fin).toISOString() })
    await synchroniser()
    return { avertissement: typeof r?.avertissement === 'string' ? r.avertissement : null }
  })
  agir('tacheCrm', async ({ titre, echeance, notes }) => {
    const x = texte(titre, 200)
    if (!x) throw new Error('Donne un titre à la tâche.')
    if (echeance && !estJour(echeance)) throw new Error('L’échéance n’est pas une date valide.')
    await exigeCrm().action('taches.createTodo', { titre: x, assignes: [moi], ...(echeance ? { echeance } : {}), ...(texte(notes, 5000) ? { description: texte(notes, 5000) } : {}) })
    await synchroniser()
    return true
  })
  agir('tacheCrmFaite', async ({ id }) => {
    if (!tachesCrm.some((t) => t.id === id)) throw new Error('Cette tâche n’existe plus.')
    await exigeCrm().action('taches.setTodoStatus', { id, statut: 'FAIT' })
    tachesCrm = tachesCrm.filter((t) => t.id !== id)
    publier()
    return true
  })
  agir('preparer', async ({ id }) => {
    const t = lu.travail.find((x) => x.id === id)
    const lead = t?.fiche?.match(/^\/leads\/([\w-]+)$/)?.[1]
    if (!lead) return null
    return resumeLead(await exigeCrm().action('leads.lirePlanSuivi', { id: lead }))
  })
  agir('ignorer', async ({ cle }) => {
    d().ignores[texte(cle, 400)] = ctx.now()
    await m.garder()
    publier()
    return true
  })
  agir('rafraichir', async () => {
    await synchroniser()
    return { erreur }
  })

  /* ---------- Rappels, départs, matin et soir ---------- */
  const TARD = 10 * MIN
  function sonner(now: number) {
    const s = d().sonnes
    const dire = (cle: string, quand: number, title: string, body: string, href = HREF) => {
      if (now < quand || now > quand + TARD || s[cle]) return
      s[cle] = now
      ctx.notify({ title, body, href, tag: `agenda:${cle}` })
    }
    const ferme24 = 41 * J // le plus long rappel : 28 jours
    for (const f of toutes(d().evenements.filter((e) => e.rappels.length), now - J, now + ferme24)) {
      // Journée entière : le rappel compte à partir de 9 h.
      const debut = f.ev.journee ? f.debut + 9 * 60 * MIN : f.debut
      for (const r of f.ev.rappels) {
        const quand = f.ev.journee ? 'journée entière' : heure(f.debut)
        const jour = jourDe(f.debut) === jourDe(now) ? '' : `${jourDe(f.debut) === plus(jourDe(now), 1) ? 'demain' : jourDe(f.debut)}, `
        dire(`${f.ev.id}@${f.debut}-${r}`, debut - r * MIN, f.ev.titre, `${jour}${quand}${f.ev.lieu ? ` · ${f.ev.lieu}` : ''}`, `${HREF}~${jourDe(f.debut)}`)
      }
    }
    if (c.depart !== false)
      for (const x of departs(now)) {
        const r = lu.travail.find((t) => `${t.type}:${t.id}` === x.cle)!
        dire(`depart:${x.cle}@${r.debut}`, x.partir - 10 * MIN, `Pars à ${heure(x.partir)}`, `${r.titre} à ${heure(r.debut)} · ${x.minutes} min de route${x.marge ? ` + ${x.marge} min (${x.raison})` : ''}`)
      }
    const auj = jourDe(now)
    const de = instant(auj), a = instant(plus(auj, 1))
    const matin = String(c.matin ?? '07:00'), soir = String(c.soir ?? '20:00')
    if (matin) {
      const t = instant(`${auj}T${matin}`)
      if (now >= t && now <= t + TARD) {
        const l = [
          ...toutes(d().evenements, de, a).map((f) => ({ debut: f.debut, dit: f.ev.journee ? f.ev.titre : `${heure(f.debut)} ${f.ev.titre}` })),
          ...lu.travail.filter((x) => x.mien && x.fin > de && x.debut < a).map((x) => ({ debut: x.debut, dit: x.journee ? x.titre : `${heure(x.debut)} ${x.titre}` })),
        ].sort((x, y) => x.debut - y.debut)
        if (l.length) dire(`matin:${auj}`, t, l.length === 1 ? 'Une chose aujourd’hui' : `${l.length} choses aujourd’hui`, l.slice(0, 5).map((x) => x.dit).join(' · '))
      }
    }
    if (soir) {
      const reste = d().taches.filter((x) => !x.fait && (x.echeance ? x.echeance <= auj : x.place?.startsWith(auj)))
      if (reste.length) dire(`soir:${auj}`, instant(`${auj}T${soir}`), reste.length === 1 ? 'Il reste une tâche' : `Il reste ${reste.length} tâches`, reste.slice(0, 4).map((x) => x.titre).join(' · '))
    }
    for (const [k, t] of Object.entries(s)) if (t < now - 60 * J) delete s[k]
  }

  let dernierSon = 0
  const tic = () => {
    const now = ctx.now()
    const avant = Object.keys(d().sonnes).length
    try {
      sonner(now)
      // Les tâches faites depuis un mois et les conflits passés s'en vont.
      const vieilles = d().taches.filter((t) => t.fait && t.fait < now - 30 * J)
      if (vieilles.length) d().taches = d().taches.filter((t) => !vieilles.includes(t))
      if (vieilles.length || Object.keys(d().sonnes).length !== avant) void m.garder().catch((e) => ctx.log(`agenda : ${(e as Error).message}`))
      publier()
    } catch (e) {
      ctx.log(`agenda : ${(e as Error).message}`)
    }
    const rythme = ctx.hub.watched('agenda') > 0 ? 2 * MIN : 10 * MIN
    if (crm && now - dernierSon >= (erreur ? MIN : rythme)) {
      dernierSon = now
      void synchroniser()
    }
  }
  const timer = setInterval(tic, 30_000)
  timer.unref()
  ctx.app.addHook('onClose', async () => {
    clearInterval(timer)
    ctx.events.off('meteo', surMeteo)
    await passe
    await m.garder()
  })
  tic() // sans attendre le CRM : l'agenda perso s'affiche tout de suite
}

/** Le plus utile avant de sonner à la porte (plan de suivi du lead dans Battlefield). */
export function resumeLead(r: any): Array<{ quoi: string; texte: string }> {
  const p = r?.plan
  if (!p) return []
  const dit = (x: unknown) => (typeof x === 'string' ? x : '')
  return [
    ...(p.taches ?? []).slice(0, 3).map((t: any) => ({ quoi: 'à faire', texte: dit(t.titre ?? t.libelle) })),
    ...(p.faits ?? []).slice(0, 4).map((f: any) => ({ quoi: [dit(f.quandTexte), dit(f.canal)].filter(Boolean).join(' · '), texte: dit(f.extrait) })),
    ...(p.prochain && p.prochain.niveau !== 'aucun' ? [{ quoi: 'ensuite', texte: dit(p.prochain.libelle) }] : []),
  ].filter((x) => x.texte)
}
