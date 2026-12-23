import { describe, expect, it } from 'vitest'
import { classify, keysFor, parseScreen } from '../screen.ts'

const RULE = '─'.repeat(80)

// Observé au repos dans claude-crm (essai du Plan 1, Claude Code v2.1.353).
const IDLE = [
  ' ▐▛███▛█   Claude Code v2.1.353',
  '▝▜██████▀  Opus 5.5 · Claude Ultra',
  ' ▝▝   ▝▝   /docker/crm',
  '',
  RULE,
  '❯ Try "create a util logging.py that…"',
  RULE,
  '  ⏵⏵ auto mode on (shift+tab to cycle) · ← 1 agent',
].join('\n')

const WORKING = [
  '⏺ Je regarde les rapports de la semaine.',
  '',
  '⏺ Read(src/rapports/semaine.ts)',
  '  ⎿  Read 120 lines',
  '',
  '✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt)',
  '',
  RULE,
  '❯ ',
  RULE,
  '  ⏵⏵ auto mode on (shift+tab to cycle)',
].join('\n')

const PERMISSION = [
  '⏺ Je lance les tests.',
  '',
  '╭──────────────────────────────────────────────╮',
  '│ Bash command                                 │',
  '│                                              │',
  '│   npm test                                   │',
  '│   Lance la suite de tests                    │',
  '│                                              │',
  '│ Do you want to proceed?                      │',
  '│ ❯ 1. Yes                                     │',
  "│   2. Yes, and don't ask again for npm test commands in /docker/crm │",
  '│   3. No, and tell Claude what to do differently (esc) │',
  '╰──────────────────────────────────────────────╯',
].join('\n')

const PERMISSION_FLAT = [
  ' Bash command',
  '',
  '   rm -rf build',
  '   Supprime le dossier de build',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  "   2. Yes, and don't ask again for rm commands in /docker/crm",
  '   3. No, and tell Claude what to do differently (esc)',
].join('\n')

// Observé avec la v2.1.356 : « esc to interrupt » est dans le pied, et part dès qu'un texte est tapé.
const V356 = (boite: string, pied: string) =>
  ['● Running 1 shell command…', '  ⎿  $ sleep 8', '', '✽ Mulling… (2s · ↓ 8 tokens)             ', '  ⎿  Tip: Run /install-github-app', '', RULE, boite, RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)' + pied].join('\n')

describe('Claude Code 2.1.356', () => {
  it('au travail même quand un texte est tapé dans la boîte', () => {
    for (const s of [V356('❯ ', ' · esc to interrupt · ← 1 agent'), V356('❯ ajoute aussi le mot BANANE', ''), V356('❯ une ligne\n  et une autre', '')]) {
      expect(parseScreen(s)).toMatchObject({ kind: 'working', verb: 'Mulling…', secs: 2, live: ['● Running 1 shell command…', '  ⎿  $ sleep 8'] })
    }
    expect(classify(V356('❯ ', '').replace(/✽.*/, '✶ Mulling…'))).toBe('working')
  })
  it('au repos une fois fini, même si la réponse finit par des points', () => {
    expect(classify(V356('❯ ', '').replace(/✽.*/, '✻ Brewed for 41s · done 12:17 AM'))).toBe('idle')
    expect(classify(V356('❯ ', '').replace(/✽.*/, '● Je regarde ça…'))).toBe('idle')
  })
})

describe('classify', () => {
  it('reconnaît le repos, le travail et la permission', () => {
    expect(classify(IDLE)).toBe('idle')
    expect(classify(WORKING)).toBe('working')
    expect(classify(PERMISSION)).toBe('permission')
    expect(classify(PERMISSION_FLAT)).toBe('permission')
  })
  it('une édition de fichier est une permission', () => {
    expect(classify(' Edit file\n src/a.ts\n Do you want to make this edit to a.ts?\n ❯ 1. Yes\n   2. No')).toBe('permission')
  })
  it('« 1. Yes » seul dans du texte n’est pas une permission', () => {
    expect(classify('Voici la liste :\n1. Yes we can\n2. Peut-être')).toBe('idle')
  })
  it('une question de Claude dans sa réponse (« Do you want to create … ? ») au-dessus de l’invite reste au repos', () => {
    const screen = [
      '❯ ajoute le champ téléphone',
      '',
      '⏺ C’est fait, les tests passent. Do you want to create a PR for this?',
      '',
      RULE,
      '❯ ',
      RULE,
      '  ⏵⏵ auto mode on (shift+tab to cycle)',
    ].join('\n')
    expect(classify(screen)).toBe('idle')
    expect(parseScreen(screen).prompt).toBeUndefined()
  })
  it('un vieux panneau d’options resté au-dessus de l’invite n’est plus une permission', () => {
    const screen = [
      ' Do you want to proceed?',
      ' ❯ 1. Yes',
      '   2. No, and tell Claude what to do differently (esc)',
      '',
      '⏺ Fini.',
      '',
      RULE,
      '❯ ',
      RULE,
    ].join('\n')
    expect(classify(screen)).toBe('idle')
  })
  it('le panneau en bas avec son pied « Esc to cancel » est une permission ; la question vient de la ligne au-dessus des options', () => {
    const screen = [
      '⏺ Do you want to run this? Je vérifie.',
      '',
      RULE,
      ' Bash command',
      '',
      '   ls',
      '',
      ' Do you want to proceed?',
      ' ❯ 1. Yes',
      '   2. No, and tell Claude what to do differently (esc)',
      '',
      ' Esc to cancel · Tab to add additional instructions',
    ].join('\n')
    expect(classify(screen)).toBe('permission')
    const p = parseScreen(screen).prompt!
    expect(p.title).toBe('Bash command')
    expect(p.body).toEqual(['ls'])
    expect(p.question).toBe('Do you want to proceed?')
    expect(p.options.map((o) => o.n)).toEqual([1, 2])
  })
})

describe('parseScreen', () => {
  it('au repos : pas de demande, pas de verbe', () => {
    const s = parseScreen(IDLE)
    expect(s.kind).toBe('idle')
    expect(s.prompt).toBeUndefined()
    expect(s.verb).toBeUndefined()
  })

  it('au travail : verbe, secondes et texte en cours au-dessus de l’invite', () => {
    const s = parseScreen(WORKING)
    expect(s.kind).toBe('working')
    expect(s.verb).toBe('Pondering…')
    expect(s.secs).toBe(12)
    expect(s.live).toEqual(['⏺ Je regarde les rapports de la semaine.', '⏺ Read(src/rapports/semaine.ts)', '  ⎿  Read 120 lines'])
  })

  it('compte les minutes : « 2m 5s »', () => {
    expect(parseScreen('✶ Cooking… (2m 5s · esc to interrupt)\n' + RULE + '\n❯ \n' + RULE).secs).toBe(125)
  })

  it('lit la demande de permission dans un cadre', () => {
    const s = parseScreen(PERMISSION)
    expect(s.kind).toBe('permission')
    expect(s.prompt).toMatchObject({
      title: 'Bash command',
      body: ['npm test', 'Lance la suite de tests'],
      question: 'Do you want to proceed?',
      cursor: 1,
      options: [
        { n: 1, label: 'Yes' },
        { n: 2, label: "Yes, and don't ask again for npm test commands in /docker/crm" },
        { n: 3, label: 'No, and tell Claude what to do differently (esc)' },
      ],
    })
    expect(s.prompt!.key).toMatch(/^[0-9a-f]{12}$/)
    expect(s.live).toEqual(['⏺ Je lance les tests.'])
  })

  it('lit la demande sans cadre et donne la même empreinte pour le même contenu', () => {
    const a = parseScreen(PERMISSION_FLAT)
    expect(a.prompt?.title).toBe('Bash command')
    expect(a.prompt?.body).toEqual(['rm -rf build', 'Supprime le dossier de build'])
    expect(parseScreen(PERMISSION_FLAT + '\n').prompt?.key).toBe(a.prompt?.key)
    expect(parseScreen(PERMISSION).prompt?.key).not.toBe(a.prompt?.key)
  })
})

describe('keysFor', () => {
  const p = parseScreen(PERMISSION).prompt!
  it('Approuver = Entrée sur « 1. Yes » quand le curseur y est', () => {
    expect(keysFor(p, 'yes')).toEqual(['Enter'])
  })
  it('Toujours = descendre jusqu’à l’option « don’t ask again », puis Entrée', () => {
    expect(keysFor(p, 'always')).toEqual(['Down', 'Enter'])
  })
  it('Refuser = Échap', () => {
    expect(keysFor(p, 'no')).toEqual(['Escape'])
  })
  it('remonte si le curseur est plus bas', () => {
    expect(keysFor({ ...p, cursor: 3 }, 'yes')).toEqual(['Up', 'Up', 'Enter'])
  })
  it('sans option « toujours », refuse de deviner', () => {
    expect(() => keysFor({ ...p, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] }, 'always')).toThrow(/Toujours/)
  })
})
