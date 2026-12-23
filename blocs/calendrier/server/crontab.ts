/**
 * La crontab de l’utilisateur, en texte : lecture (tâches, groupes, variables), noms lisibles, journal redirigé,
 * et modifications ligne par ligne qui ne touchent à rien d'autre.
 */
import { createHash } from 'node:crypto'
import { basename } from 'node:path'

export type TacheCron = {
  id: string
  /** Index de la ligne dans le texte. */
  ligne: number
  horaire: string
  commande: string
  nom: string
  /** Nom donné par l’utilisateur (commentaire « # @nom … » juste au-dessus). */
  nomDonne?: string
  groupe?: string
}

export type Crontab = { taches: TacheCron[]; env: Record<string, string> }
export type Saisie = { horaire: string; commande: string; nom?: string }

const NOM = /^#\s*@nom\s+(.+?)\s*$/
const ENV = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/
const MACRO = /^(@\w+)\s+(.+)$/
const CINQ = /^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/

export const version = (texte: string) => createHash('sha256').update(texte).digest('hex').slice(0, 16)
const empreinte = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 10)

function groupeDe(commentaire: string): string {
  const t = commentaire.replace(/^#+\s*/, '').split(/\s[(:—–]|[(:,]\s/)[0].trim()
  return t.length > 40 ? t.slice(0, 39) + '…' : t
}

function sansGuillemets(v: string) {
  const t = v.trim()
  return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t
}

export function lireCrontab(texte: string): Crontab {
  const lignes = texte.split('\n')
  const taches: TacheCron[] = []
  const env: Record<string, string> = {}
  const vus = new Map<string, number>()
  let groupe: string | undefined
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i].trim()
    if (!l) continue
    if (l.startsWith('#')) {
      const avant = i === 0 ? '' : lignes[i - 1].trim()
      if (!NOM.test(l) && (i === 0 || avant === '')) groupe = groupeDe(l) || groupe
      continue
    }
    const v = l.match(ENV)
    if (v) {
      env[v[1]] = sansGuillemets(v[2])
      continue
    }
    const m = l.match(MACRO) ?? l.match(CINQ)
    if (!m) continue
    const horaire = m[1].replace(/\s+/g, ' ')
    const commande = m[2]
    const n = vus.get(l) ?? 0
    vus.set(l, n + 1)
    const nomDonne = i > 0 ? lignes[i - 1].trim().match(NOM)?.[1] : undefined
    taches.push({
      id: empreinte(l) + (n ? `-${n}` : ''),
      ligne: i,
      horaire,
      commande,
      nom: nomDonne || nomDe(commande),
      ...(nomDonne ? { nomDonne } : {}),
      ...(groupe ? { groupe } : {}),
    })
  }
  return { taches, env }
}

/* ---------- Noms lisibles ---------- */

const INTERPRETES = new Set(['bash', 'sh', 'zsh', 'python', 'python3', 'node', 'env', 'nice', 'ionice', 'flock', 'timeout', 'exec'])
const OUTILS = new Set(['find', 'rm', 'tar', 'rsync', 'curl', 'wget', 'docker', 'cp', 'mv'])
const sansExt = (s: string) => basename(s).replace(/\.(sh|py|ts|js|mjs|rb|pl)$/, '')

/** Découpe grossière en mots (guillemets simples et doubles respectés). */
function mots(s: string): string[] {
  return [...s.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
}

/** « appel-worker jobs », « sauvegarde-db », « import-rqa », « find tmp-chunks », « tmux claude ». */
export function nomDe(commande: string): string {
  // la dernière étape d'un « cd x && … », avant les redirections et les tuyaux
  const etapes = commande.split(/&&|;/)
  const etape = etapes.find((e) => !/^\s*cd\s/.test(e)) ?? etapes[0]
  const tete = etape.split(/\s(?:\d?>>?|&>>?|\|)/)[0]
  let m = mots(tete).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
  while (m.length > 1 && INTERPRETES.has(basename(m[0]))) {
    m = m.slice(1)
    while (m.length > 1 && m[0].startsWith('-')) m = m.slice(1)
  }
  if (!m.length) return commande.slice(0, 30)
  const outil = basename(m[0])
  const args = m.slice(1)
  if (outil === 'tmux') {
    const i = args.indexOf('-s')
    return i >= 0 && args[i + 1] ? `tmux ${args[i + 1]}` : 'tmux'
  }
  if (OUTILS.has(outil)) {
    const chemin = args.find((a) => a.includes('/') && !a.startsWith('-'))
    return chemin ? `${outil} ${basename(chemin.replace(/\/+$/, ''))}` : outil
  }
  const premier = args[0]
  if (premier && /\/.+\.(ts|js|mjs|py|sh)$/.test(premier)) return sansExt(premier)
  if (premier && /^[a-z][\w-]*$/.test(premier)) return `${sansExt(outil)} ${premier}`
  return sansExt(outil)
}

/* ---------- Journal redirigé ---------- */

/** Le fichier où va la sortie standard de la commande (`>> fichier`, `> ~/x.log`, `&>> f`), sinon null. */
export function journalDe(commande: string, home: string): string | null {
  let trouve: string | null = null
  for (const m of commande.matchAll(/(^|[^\d&>])(1|&)?>>?\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)) {
    const chemin = m[3] ?? m[4] ?? m[5]
    if (chemin.startsWith('&')) continue
    trouve = chemin
  }
  if (!trouve || trouve === '/dev/null') return null
  let c = trouve.replace(/^~(?=\/)/, home).replace(/^\$\{?HOME\}?(?=\/)/, home)
  if (!c.startsWith('/')) c = `${home}/${c}`
  return c
}

/* ---------- Écriture ---------- */

/** null si la commande peut aller dans la crontab, sinon un message pour l’utilisateur. */
export function valideCommande(commande: string): string | null {
  if (!commande.trim()) return 'Écris une commande.'
  if (/[\r\n]/.test(commande)) return 'Une commande tient sur une seule ligne.'
  if (commande.length > 2000) return 'Cette commande est trop longue (2000 caractères au plus).'
  if (/(^|[^\\])%/.test(commande)) return 'Dans cron, « % » veut dire « nouvelle ligne » : écris \\% pour un vrai %.'
  return null
}

export function valideNom(nom: string | undefined): string | null {
  if (!nom) return null
  if (/[\r\n]/.test(nom)) return 'Le nom tient sur une seule ligne.'
  if (nom.length > 60) return 'Le nom est trop long (60 caractères au plus).'
  return null
}

const ligneDe = (s: Saisie) => `${s.horaire.trim().replace(/\s+/g, ' ')} ${s.commande.trim()}`
const nomLigne = (nom?: string) => (nom?.trim() ? [`# @nom ${nom.trim()}`] : [])

function trouver(texte: string, id: string) {
  const t = lireCrontab(texte).taches.find((x) => x.id === id)
  if (!t) throw new Error('Cette tâche n’existe plus dans la crontab.')
  return t
}

function remplacer(texte: string, id: string, par: string[]): string {
  const t = trouver(texte, id)
  const lignes = texte.split('\n')
  const debut = t.nomDonne ? t.ligne - 1 : t.ligne
  lignes.splice(debut, t.ligne - debut + 1, ...par)
  return lignes.join('\n')
}

export function ajouter(texte: string, s: Saisie): string {
  const bloc = [...nomLigne(s.nom), ligneDe(s)].join('\n') + '\n'
  if (!texte.trim()) return bloc
  const base = texte.endsWith('\n') ? texte : texte + '\n'
  return base + (base.endsWith('\n\n') ? '' : '\n') + bloc
}

export function modifier(texte: string, id: string, s: Saisie): string {
  return remplacer(texte, id, [...nomLigne(s.nom), ligneDe(s)])
}

export function supprimer(texte: string, id: string): string {
  return remplacer(texte, id, [])
}
