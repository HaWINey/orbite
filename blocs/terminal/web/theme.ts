/**
 * Les couleurs de xterm, tirées des jetons du thème (aucune couleur à nous) : elles suivent le moment de la journée.
 * --flag (corail) n'est utilisé que pour le curseur : c'est là que l’utilisateur doit agir.
 */
import type { ITheme } from '@xterm/xterm'

type Read = (token: string) => string

const css: Read = (t) => getComputedStyle(document.documentElement).getPropertyValue(t).trim()

/** La police du texte d'Orbite (--f). */
export const xtermFont = (read: Read = css): string => read('--f') || 'monospace'

export function xtermTheme(read: Read = css): ITheme {
  const v = (t: string, fallback?: string) => read(t) || (fallback ? read(fallback) : '') || undefined
  return {
    background: v('--panel'),
    foreground: v('--ink'),
    cursor: v('--flag'),
    cursorAccent: v('--panel'),
    selectionBackground: v('--sky', '--raised'),
    selectionForeground: v('--ink'),
    black: v('--ink'),
    red: v('--fault'),
    green: v('--calm'),
    yellow: v('--caution'),
    blue: v('--deep'),
    magenta: v('--stripe'),
    cyan: v('--mid'),
    white: v('--ink-3'),
    brightBlack: v('--ink-3'),
    brightRed: v('--fault'),
    brightGreen: v('--calm'),
    brightYellow: v('--sun'),
    brightBlue: v('--mid'),
    brightMagenta: v('--stripe'),
    brightCyan: v('--light'),
    brightWhite: v('--ink-2'),
  }
}
