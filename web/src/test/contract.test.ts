import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// npm test -w web tourne dans web/
const web = process.cwd()
const repo = join(web, '..')

function files(dir: string, ext: RegExp): string[] {
  let out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name !== 'test' && name !== 'node_modules') out = out.concat(files(p, ext))
    } else if (ext.test(name)) out.push(p)
  }
  return out
}

const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab)\(/

describe('contrat de style : aucune couleur en dur hors de tokens.css', () => {
  const sources = [
    ...files(join(web, 'src'), /\.(tsx?|css)$/).filter((f) => !f.endsWith('tokens.css') && !f.endsWith('sw.ts')),
    ...readdirSync(join(repo, 'blocs')).flatMap((b) => {
      try {
        return files(join(repo, 'blocs', b, 'web'), /\.(tsx?|css)$/)
      } catch {
        return []
      }
    }),
  ]
  it('trouve des fichiers à vérifier', () => expect(sources.length).toBeGreaterThan(3))
  it.each(sources.map((f) => [f.slice(repo.length)]))('%s', (rel) => {
    const lines = readFileSync(join(repo, rel), 'utf8').split('\n')
    const bad = lines.map((l, i) => [i + 1, l] as const).filter(([, l]) => COLOR.test(l.replace(/https?:\/\/\S+/g, '')))
    expect(bad).toEqual([])
  })
})

/** Une police écrite en toutes lettres (ni `inherit`, ni --f / --fd ; `monospace` seul est permis comme repli). */
export function badFonts(src: string, css: boolean): string[] {
  const found = css
    ? [...src.matchAll(/(?<![\w-])font(?:-family)?\s*:\s*([^;}]+)/g)]
    : [...src.matchAll(/\bfont(?:Family)?\s*[:=]\s*(['"`][^\n]*)/g)]
  return found.filter((m) => !/^['"`]?(?:inherit|monospace)\b|var\(--fd?\)/.test(m[1].trim())).map((m) => m[0])
}

/** Les fichiers d'un autre bloc (ou de n'importe quel bloc, pour le cœur) importés par `file`. */
export function foreignImports(file: string, src: string, blocs: string, own?: string): string[] {
  const specs = [...src.matchAll(/(?:\bfrom|\bimport|\bimport\(|@import(?:\s+url\()?)\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
  return specs.filter((s) => {
    if (!s.startsWith('.')) return false
    const to = relative(blocs, resolve(file, '..', s))
    return !to.startsWith('..') && to.split('/')[0] !== own
  })
}

const blocsDir = join(repo, 'blocs')
const names = readdirSync(blocsDir).filter((b) => statSync(join(blocsDir, b)).isDirectory())
const short = (f: string) => f.slice(repo.length)

describe('contrat de style : les polices viennent du thème (--f, --fd)', () => {
  const sources = [
    ...files(join(web, 'src'), /\.(tsx?|css)$/).filter((f) => !f.endsWith('tokens.css')),
    ...names.flatMap((b) => files(join(blocsDir, b), /\.(tsx?|css)$/)),
  ]
  it.each(sources.map((f) => [short(f)]))('%s', (rel) => {
    expect(badFonts(readFileSync(join(repo, rel), 'utf8'), rel.endsWith('.css'))).toEqual([])
  })
  it('attrape une police à soi', () => {
    expect(badFonts('.a { font-family: Arial }', true)).toHaveLength(1)
    expect(badFonts('.a { font: 700 12px Arial }', true)).toHaveLength(1)
    expect(badFonts("x = { fontFamily: 'Arial' }", false)).toHaveLength(1)
    expect(badFonts('.a { font: inherit; font-family: var(--fd) }', true)).toEqual([])
  })
})

describe('blocs Lego : un bloc n’importe jamais un autre bloc', () => {
  const sources = names.flatMap((b) => files(join(blocsDir, b), /\.(tsx?|css)$/).map((f) => [short(f), b]))
  it.each(sources)('%s', (rel, own) => {
    const f = join(repo, rel)
    expect(foreignImports(f, readFileSync(f, 'utf8'), blocsDir, own)).toEqual([])
  })
  it('le cœur n’importe aucun bloc', () => {
    const core = [...files(join(web, 'src'), /\.(tsx?|css)$/), ...files(join(repo, 'server', 'src'), /\.ts$/)]
    expect(core.filter((f) => foreignImports(f, readFileSync(f, 'utf8'), blocsDir).length).map(short)).toEqual([])
  })
  it('attrape un import d’un autre bloc', () => {
    const f = join(blocsDir, 'a', 'web', 'index.tsx')
    expect(foreignImports(f, "import { x } from '../../b/web/x.ts'\nimport '../../b/web/b.css'\nimport y from './y.ts'", blocsDir, 'a')).toHaveLength(2)
  })
})
