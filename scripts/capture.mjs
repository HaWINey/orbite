#!/usr/bin/env node
/**
 * Capture d'écran d'une page d'Orbite avec Chrome sans interface, en attendant VRAIMENT les données.
 * (`chrome --headless --screenshot`, même avec --virtual-time-budget, prend l'image avant que le WebSocket
 * ait reçu ses sujets : on pilote Chrome par le protocole DevTools et on attend en temps réel.)
 *
 *   node scripts/capture.mjs <url> <fichier.png> [largeur=1440] [hauteur=900] [--mobile] [--attente=ms] [--pleine]
 *
 *   --mobile      : écran de téléphone (tactile, échelle 3, agent iPhone)
 *   --attente=ms  : temps d'attente après le chargement (défaut 2500 ms)
 *   --pleine      : toute la hauteur de la page, pas seulement l'écran
 *   --sombre      : prefers-color-scheme: dark
 *
 * Chrome : CHROME=/chemin/vers/chrome, sinon l'emplacement habituel (macOS ou Linux). Aucune dépendance : Node 22+.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')))
const [url, out, w = '1440', h = '900'] = args.filter((a) => !a.startsWith('--'))
if (!url || !out) {
  console.error('usage : node scripts/capture.mjs <url> <fichier.png> [largeur] [hauteur] [--mobile] [--attente=ms] [--pleine] [--sombre]')
  process.exit(2)
}
const width = Number(w), height = Number(h)
const mobile = 'mobile' in flags
const wait = Number(flags.attente ?? 2500)

const candidates = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)
const chrome = candidates.find((p) => existsSync(p))
if (!chrome) {
  console.error('Chrome introuvable (CHROME=/chemin/vers/chrome).')
  process.exit(2)
}

const profile = mkdtempSync(join(tmpdir(), 'orbite-capture-'))
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], {
  stdio: 'ignore',
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  let port
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100)
    try {
      port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
    } catch {
      /* pas encore */
    }
  }
  if (!port) throw new Error('Chrome n’a pas ouvert son port DevTools.')
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
  let id = 0
  const pending = new Map()
  const events = []
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    } else if (msg.method) events.push(msg)
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id
      pending.set(i, { resolve, reject })
      ws.send(JSON.stringify({ id: i, method, params }))
    })

  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 2, mobile })
  if (mobile) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    })
  }
  if ('sombre' in flags) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await send('Page.navigate', { url })
  for (let i = 0; i < 200 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) await sleep(50)
  await sleep(wait) // en temps réel : le WebSocket reçoit ses sujets, les canevas dessinent
  let clip
  if ('pleine' in flags) {
    const { contentSize } = await send('Page.getLayoutMetrics')
    clip = { x: 0, y: 0, width, height: Math.ceil(contentSize.height), scale: 1 }
  }
  const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) })
  writeFileSync(out, Buffer.from(data, 'base64'))
  ws.close()
  console.log(`${out} (${width}×${height}${mobile ? ', téléphone' : ''})`)
} finally {
  proc.kill()
  await sleep(200)
  rmSync(profile, { recursive: true, force: true })
}
