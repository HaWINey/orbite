import { buildApp } from './app.ts'
import { defaultConfigPath, loadConfig } from './config.ts'
import { listenOrbite } from './listen.ts'

const cfg = loadConfig()
if (!cfg.dev && cfg.allowedUsers.length === 0) {
  console.warn(`Aucun compte autorisé dans ${defaultConfigPath()} : tout sera refusé (403).`)
}
const app = await buildApp(cfg)
for (const b of app.orbite.blocs) console.log(`bloc ${b.name} : ${b.status}${b.error ? ` (${b.error})` : ''}`)
const where = await listenOrbite(app, cfg)
console.log(`Orbite écoute sur ${where}${cfg.dev ? ' (ORBITE_DEV=1 : sans contrôle Tailscale)' : ''}`)

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0))
  })
}
