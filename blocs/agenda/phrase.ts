/**
 * « dentiste mardi 14h, rappelle-moi 1h avant » → un événement ou une tâche. Tout se fait ici, sans IA ni Internet.
 * Ce qui n'est pas compris reste dans le titre : l'aperçu montre toujours ce qui sera enregistré.
 */
import type { Genre, Rec } from './types.ts'
import { jourDe, mur, plus, plusMin, semaine } from './temps.ts'

export type Lu = {
  sorte: 'evenement' | 'tache'
  titre: string
  genre: Genre
  jour?: string
  jourFin?: string
  /** HH:MM */
  heure?: string
  duree?: number
  rappels: number[]
  rec?: Rec
  lieu?: string
}

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const MOIS: Array<[RegExp, number]> = [
  [/^janv/, 1], [/^f[ée]v/, 2], [/^mars/, 3], [/^avr/, 4], [/^mai/, 5], [/^juin/, 6], [/^juil/, 7], [/^ao[uû]/, 8], [/^sept/, 9], [/^oct/, 10], [/^nov/, 11], [/^d[ée]c/, 12],
]
const MOIS_RE = '(janvier|janv|f[ée]vrier|f[ée]v|mars|avril|avr|mai|juin|juillet|juil|ao[uû]t|septembre|sept|octobre|oct|novembre|nov|d[ée]cembre|d[ée]c)\\.?'
const deux = (n: number | string) => String(n).padStart(2, '0')
/** « 1h30 », « 45 min », « 2 heures » → minutes */
const DUREE = '(\\d{1,3})\\s*(?:(h|heures?)\\s*(\\d{2})?|(min(?:utes?)?|mn)|(jours?))'
const minutes = (m: RegExpMatchArray, i: number) => (m[i + 1] ? +m[i] * 60 + +(m[i + 2] ?? 0) : m[i + 3] ? +m[i] : +m[i] * 1440)
/** Une heure : « 14h », « 14 h 30 », « 14:30 » ; « 9h » n'est pas une durée quand un mot de durée n'est pas devant. */
const HEURE = '(\\d{1,2})\\s*(?:h(?![a-zà-ÿ])|:|heures?(?![a-zà-ÿ]))\\s*(\\d{2})?(?!\\d)'
const hm = (h: string, m?: string) => (+h > 23 || +(m ?? 0) > 59 ? undefined : `${deux(h)}:${m ?? '00'}`)

export function lire(phrase: string, maintenant: number): Lu {
  let s = ` ${phrase.replace(/[\u00a0\u202f]/g, ' ').replace(/’/g, "'").trim()} `
  const auj = jourDe(maintenant)
  const lu: Lu = { sorte: 'evenement', titre: '', genre: 'perso', rappels: [] }
  /** Retire le morceau trouvé et le rend. */
  const prendre = (re: string, ok?: (m: RegExpMatchArray) => boolean) => {
    const m = s.match(new RegExp(`(?<![\\wà-ÿ])${re}(?![\\wà-ÿ])`, 'i'))
    if (!m || (ok && !ok(m))) return null
    s = `${s.slice(0, m.index)} ${s.slice(m.index! + m[0].length)}`
    return m
  }

  let force = false
  if (/^\s*(t[âa]che|à faire|a faire)\s*:?\s/i.test(s)) {
    s = s.replace(/^\s*(t[âa]che|à faire|a faire)\s*:?/i, ' ')
    force = true
  }
  if (prendre('#?(?:travail|job|battlefield)', (m) => m[0].startsWith('#')) || /^\s*travail\s*:/i.test(s)) {
    s = s.replace(/^\s*travail\s*:/i, ' ')
    lu.genre = 'travail'
  }
  const lieu = s.match(/(?:^|\s)@\s*([^,;]+)/)
  if (lieu) {
    lu.lieu = lieu[1].trim()
    s = s.replace(lieu[0], ' ')
  }

  // Rappels
  for (let i = 0; i < 4; i++) {
    const m = prendre(`(?:et\\s+)?(?:(?:rappelle|rappel|avertis|pr[ée]viens)(?:[- ]moi)?\\s*:?\\s*)?${DUREE}\\s+avant`)
    if (!m) break
    lu.rappels.push(minutes(m, 1))
  }
  if (prendre('(?:rappelle|avertis|pr[ée]viens)[- ]moi|rappel') && !lu.rappels.length) lu.rappels.push(30)

  // Répétitions
  let m = prendre(`(?:tous les|toutes les|chaque)\\s+((?:${JOURS.join('|')})s?(?:\\s*(?:,|et)\\s*(?:les\\s+)?(?:${JOURS.join('|')})s?)*)`)
  if (m) {
    const l = m[1].toLowerCase()
    lu.rec = { freq: 'semaine', jours: JOURS.flatMap((j, i) => (l.includes(j) ? [i] : [])) }
  } else if (prendre('(?:tous les jours|chaque jour|quotidien)')) lu.rec = { freq: 'jour' }
  else if (prendre('(?:toutes les semaines|chaque semaine)')) lu.rec = { freq: 'semaine' }
  else if (prendre('(?:tous les mois|chaque mois)')) lu.rec = { freq: 'mois' }
  else if (prendre('(?:tous les ans|chaque ann[ée]e)')) lu.rec = { freq: 'annee' }
  if (lu.rec && (m = prendre(`jusqu'au\\s+(\\d{1,2})(?:er)?\\s+${MOIS_RE}`))) lu.rec.fin = date(+m[1], m[2], auj)

  // Jours
  let echeance = false
  const avant = '(?:(pour|avant|d\'ici)\\s+)?'
  const noter = (x: RegExpMatchArray | null, jour: (x: RegExpMatchArray) => string | undefined) => {
    if (!x || lu.jour) return
    lu.jour = jour(x)
    if (x[1]) echeance = true
  }
  m = s.match(new RegExp(`du\\s+(\\d{1,2})(?:er)?\\s*(?:${MOIS_RE})?\\s+au\\s+(\\d{1,2})(?:er)?\\s+${MOIS_RE}`, 'i'))
  if (m) {
    lu.jour = date(+m[1], m[2] ?? m[4], auj)
    if (lu.jour) lu.jourFin = date(+m[3], m[4], lu.jour)
    s = s.replace(m[0], ' ')
  }
  if (!lu.jour) noter(prendre(`${avant}apr[èe]s[- ]demain`), () => plus(auj, 2))
  if (!lu.jour) noter(prendre(`${avant}demain`), () => plus(auj, 1))
  if (!lu.jour) noter(prendre(`${avant}aujourd'hui`), () => auj)
  if (!lu.jour) noter(prendre(`${avant}dans\\s+(\\d{1,3})\\s+(jours?|semaines?)`), (x) => plus(auj, +x[2] * (x[3].startsWith('s') ? 7 : 1)))
  if (!lu.jour && (m = prendre('dans\\s+(\\d{1,2})\\s*(h|heures?|min(?:utes?)?)'))) {
    const t = mur(maintenant + +m[1] * (m[2].startsWith('m') ? 60_000 : 3_600_000))
    lu.jour = t.slice(0, 10)
    lu.heure = t.slice(11)
  }
  if (!lu.jour) noter(prendre(`${avant}(?:le\\s+)?(?:(?:${JOURS.join('|')})\\s+)?(?:le\\s+)?(\\d{1,2})(?:er)?\\s+${MOIS_RE}(?:\\s+(\\d{4}))?`), (x) => (x[4] ? date(+x[2], x[3], `${x[4]}-01-01`) : date(+x[2], x[3], auj)))
  if (!lu.jour) noter(prendre(`${avant}(\\d{4}-\\d{2}-\\d{2})`), (x) => (plus(x[2], 0) === x[2] ? x[2] : undefined))
  if (!lu.jour) {
    noter(prendre(`${avant}(?:ce\\s+)?(${JOURS.join('|')})(\\s+prochain|\\s+en\\s+huit)?`), (x) => {
      const n = (JOURS.indexOf(x[2].toLowerCase()) - semaine(auj) + 7) % 7 || 7
      return plus(auj, n + (x[3]?.includes('huit') ? 7 : 0))
    })
  }

  // Heures
  const plage = prendre(`(?:de\\s+|entre\\s+)?${HEURE}\\s*(?:-|à|a|et|jusqu'à)\\s*${HEURE}`)
  if (plage) {
    const a = hm(plage[1], plage[2]), b = hm(plage[3], plage[4])
    if (a && b) {
      lu.heure = a
      const d = (+b.slice(0, 2) - +a.slice(0, 2)) * 60 + +b.slice(3) - +a.slice(3)
      lu.duree = d > 0 ? d : d + 1440
    }
  }
  if ((m = prendre(`(?:pendant|durant|dur[ée]e(?: de)?|pour)\\s+${DUREE}`))) lu.duree ??= minutes(m, 1)
  if ((m = prendre('(\\d{1,3})\\s*min(?:utes?)?'))) lu.duree ??= +m[1]
  if (!lu.heure && (m = prendre(`(?:à\\s+|a\\s+|vers\\s+|pour\\s+)?${HEURE}`))) lu.heure = hm(m[1], m[2])
  if (!lu.heure && prendre('(?:à\\s+)?midi')) lu.heure = '12:00'
  const moment = prendre('(?:ce\\s+|le\\s+|en\\s+|cet\\s+)?(matin|apr[èe]s[- ]midi|soir)')
  if (moment) {
    const q = moment[1].toLowerCase()
    if (!lu.heure) lu.heure = q === 'matin' ? '09:00' : q === 'soir' ? '19:00' : '13:00'
    // « 7h ce soir » = 19 h
    else if (q !== 'matin' && +lu.heure.slice(0, 2) < 12) lu.heure = deux(+lu.heure.slice(0, 2) + 12) + lu.heure.slice(2)
    if (/^ce/i.test(moment[0].trim())) lu.jour ??= auj
  }

  if (lu.rec && !lu.jour) {
    // La prochaine fois qui tombe un bon jour.
    lu.jour = auj
    const js = lu.rec.jours
    if (js?.length) while (!js.includes(semaine(lu.jour))) lu.jour = plus(lu.jour, 1)
  }
  // Une heure sans jour : aujourd'hui, ou demain si elle est passée.
  if (lu.heure && !lu.jour) lu.jour = `${auj}T${lu.heure}` >= mur(maintenant) ? auj : plus(auj, 1)

  lu.titre = s.replace(/\s+/g, ' ').replace(/\s+([,;.])/g, '$1').replace(/^[\s,;:.-]+|[\s,;:-]+$/g, '').replace(/(?:[,;]\s*)+$/g, '').replace(/\s+(?:le|à|a|de|pour|et|vers)$/i, '').trim()
  const verbe = /^[a-zà-ÿ]+(?:er|ir|re)(?=\s|$)/i.test(lu.titre) && !/^(souper|d[îi]ner|d[ée]jeuner|go[ûu]ter|anniversaire|notaire|v[ée]t[ée]rinaire|spectacle|hiver|atelier|chantier|r[ée]unir|chambre|centre|rencontre|theatre|th[ée][âa]tre|affaire|concert|f[eê]te)(?=\s|$)/i.test(lu.titre)
  // Une heure = un événement, sauf « tâche : ». Un verbe ou une échéance, sans heure = une tâche.
  if (force || (!lu.heure && !lu.rec && !lu.jourFin && (echeance || verbe || !lu.jour))) lu.sorte = 'tache'
  return lu
}

/** Le prochain « 14 janvier » à partir de `depuis`. */
function date(j: number, mois: string, depuis: string): string | undefined {
  const n = MOIS.find(([re]) => re.test(mois.toLowerCase()))![1]
  for (let a = +depuis.slice(0, 4); a < +depuis.slice(0, 4) + 5; a++) {
    const d = `${a}-${deux(n)}-${deux(j)}`
    if (plus(d, 0) === d && d >= depuis) return d
  }
  return undefined
}

/** Début et fin prêts à enregistrer. */
export function bornes(lu: Lu, maintenant: number): { journee: boolean; debut: string; fin: string } {
  const jour = lu.jour ?? jourDe(maintenant)
  if (!lu.heure) return { journee: true, debut: jour, fin: lu.jourFin ?? jour }
  const debut = `${jour}T${lu.heure}`
  return { journee: false, debut, fin: plusMin(debut, lu.duree ?? 60) }
}
