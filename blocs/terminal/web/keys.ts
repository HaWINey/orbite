/** Les touches que le clavier de l'iPhone n'a pas, et le « ctrl » collant. */

export type Key = { label: string; aria: string; seq?: string; arrow?: 'A' | 'B' | 'C' | 'D'; ctrl?: true }

export const KEYS: Key[] = [
  { label: 'esc', aria: 'Échap', seq: '\x1b' },
  { label: 'ctrl', aria: 'Contrôle (la prochaine lettre)', ctrl: true },
  { label: 'tab', aria: 'Tabulation', seq: '\t' },
  { label: '↑', aria: 'Flèche haut', arrow: 'A' },
  { label: '↓', aria: 'Flèche bas', arrow: 'B' },
  { label: '←', aria: 'Flèche gauche', arrow: 'D' },
  { label: '→', aria: 'Flèche droite', arrow: 'C' },
  { label: '^C', aria: 'Interrompre (Ctrl+C)', seq: '\x03' },
  { label: '|', aria: 'Barre verticale', seq: '|' },
  { label: '~', aria: 'Tilde', seq: '~' },
  { label: '/', aria: 'Barre oblique', seq: '/' },
]

/** Flèche : \x1b[A en temps normal, \x1bOA quand le programme (vim, less) demande le mode « curseur application ». */
export const arrowSeq = (dir: 'A' | 'B' | 'C' | 'D', appCursor = false) => (appCursor ? `\x1bO${dir}` : `\x1b[${dir}`)

const SPECIAL: Record<string, number> = { '@': 0, ' ': 0, '[': 27, '\\': 28, ']': 29, '^': 30, _: 31, '?': 127 }

/** Le code de contrôle d'un caractère (a → \x01, c → \x03, [ → Échap), ou null s'il n'en a pas. */
export function ctrlCode(ch: string): string | null {
  if (ch.length !== 1) return null
  if (/[a-z]/i.test(ch)) return String.fromCharCode(ch.toUpperCase().charCodeAt(0) - 64)
  return ch in SPECIAL ? String.fromCharCode(SPECIAL[ch]) : null
}

/** Applique le ctrl collant à une frappe : { data à envoyer, ctrl encore armé ? }. */
export function applyCtrl(data: string, armed: boolean): { data: string; armed: boolean } {
  if (!armed) return { data, armed: false }
  const c = ctrlCode(data)
  return { data: c ?? data, armed: false }
}

export const FONT_MIN = 10
export const FONT_MAX = 22
export const FONT_KEY = 'orbite.term.fontSize'
export const clampFont = (n: number) => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n)))

export function readFont(dflt: number): number {
  try {
    const v = Number(localStorage.getItem(FONT_KEY))
    return v ? clampFont(v) : dflt
  } catch {
    return dflt
  }
}

export function saveFont(n: number): void {
  try {
    localStorage.setItem(FONT_KEY, String(clampFont(n)))
  } catch {
    /* stockage indisponible : la taille ne dure que le temps de la page */
  }
}

/** Pincer : la nouvelle taille d'après l'écart des deux doigts. */
export const pinchFont = (start: number, d0: number, d: number) => clampFont(d0 > 0 ? (start * d) / d0 : start)
