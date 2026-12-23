// Faux Claude Code pour les tests (copié sous le nom « claude » dans un dossier temporaire, lancé dans une
// session tmux orbite-test-* sur un serveur tmux à part). Il imite les trois écrans : repos, travail, permission,
// et écrit ce qu'il reçoit, pour vérifier les touches envoyées par Orbite.
const RULE = '─'.repeat(70)
let mode = 'idle'
let cursor = 1
let buf = ''
const log = []

function draw() {
  const out = ['\x1b[2J\x1b[H', ...log.slice(-8)]
  if (mode === 'perm') {
    out.push(
      '',
      ' Bash command',
      '',
      '   npm test',
      '   Lance la suite de tests',
      '',
      ' Do you want to proceed?',
      ` ${cursor === 1 ? '❯' : ' '} 1. Yes`,
      ` ${cursor === 2 ? '❯' : ' '} 2. Yes, and don't ask again for npm test commands`,
      ` ${cursor === 3 ? '❯' : ' '} 3. No, and tell Claude what to do differently (esc)`,
    )
  } else {
    if (mode === 'work') out.push('', '✻ Working… (2s · esc to interrupt)')
    out.push('', RULE, `❯ ${buf}`, RULE, '  ⏵⏵ auto mode on')
  }
  process.stdout.write(out.join('\r\n'))
}

function line(text) {
  if (text === 'go') mode = 'perm'
  else if (text === 'travail') mode = 'work'
  else log.push(`REÇU: ${text}`)
}

process.stdin.setRawMode(true)
process.stdout.write('\x1b[?2004h') // comme Claude Code : collage entre crochets (bracketed paste)
process.stdin.setEncoding('utf8')
let pasting = null
process.stdin.on('data', (d) => {
  // Collage (bracketed paste) : il peut arriver en plusieurs morceaux.
  if (pasting !== null || d.startsWith('\x1b[200~')) {
    pasting = (pasting ?? '') + d.replace('\x1b[200~', '')
    if (!pasting.includes('\x1b[201~')) return
    const [text, rest] = pasting.split('\x1b[201~')
    buf += text.replace(/\r?\n|\r/g, ' / ')
    pasting = null
    if (rest === '\r') line(buf), (buf = '')
  } else if (d === '\x1b[B') cursor = Math.min(3, cursor + 1)
  else if (d === '\x1b[A') cursor = Math.max(1, cursor - 1)
  else if (d === '\x1b') {
    if (mode === 'work') log.push('INTERROMPU')
    if (mode === 'perm') log.push('REFUSÉ')
    mode = 'idle'
  } else if (d === '\r') {
    if (mode === 'perm') {
      log.push(cursor === 1 ? 'APPROUVÉ' : cursor === 2 ? 'TOUJOURS' : 'NON')
      mode = 'idle'
      cursor = 1
    } else {
      line(buf)
      buf = ''
    }
  } else if (d === '\x03') process.exit(0)
  else buf += d
  draw()
})
draw()
