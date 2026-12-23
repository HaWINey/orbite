import type { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Atoi } from './atoi.ts'
import type { OrbiteConfig } from './config.ts'
import type { Hub } from './hub.ts'
import type { BlocContext, BlocHub, BlocManifest, BlocServer, BlocStatus, Notice, Run } from './types.ts'

export type CoreServices = {
  hub: Hub
  app: FastifyInstance
  config: OrbiteConfig
  atoi: Atoi
  events: EventEmitter
  run: Run
  log: (bloc: string, msg: string) => void
  fetch?: typeof fetch
  now?: () => number
}

const NAME = /^[a-z][a-z0-9-]{0,30}$/
/** Noms réservés au cœur : un bloc nommé ainsi pourrait publier core:atoi, core:blocs, core:host… */
export const RESERVED = new Set(['core'])

/** Le hub restreint au préfixe du bloc : '<nom>' et '<nom>:…'. */
export function scopedHub(hub: Hub, name: string): BlocHub {
  const check = (topic: string) => {
    if (topic !== name && !topic.startsWith(name + ':')) {
      throw new Error(`Le bloc ${name} ne peut pas utiliser « ${topic} » : ses sujets ont le préfixe ${name}:`)
    }
  }
  return {
    publish: (topic, data) => (check(topic), hub.publish(topic, data)),
    provide: (prefix, fn) => (check(prefix), hub.provide(prefix, fn)),
    onAction: (prefix, action, fn) => (check(prefix), hub.onAction(prefix, action, fn)),
    watched: (prefix) => hub.watched(prefix),
  }
}

export function makeContext(name: string, core: CoreServices): BlocContext {
  const dataDir = join(core.config.dataDir, name)
  mkdirSync(dataDir, { recursive: true })
  return {
    name,
    hub: scopedHub(core.hub, name),
    app: core.app,
    config: core.config,
    blocConfig: core.config.blocs[name] ?? {},
    dataDir,
    run: core.run,
    atoi: { set: (key, item) => core.atoi.set(name, key, item) },
    events: core.events,
    notify: (n: Notice) => void core.events.emit('notify', n),
    log: (msg) => core.log(name, msg),
    fetch: core.fetch ?? globalThis.fetch,
    now: core.now ?? Date.now,
  }
}

function readManifest(dir: string, folder: string): BlocManifest | null {
  const file = join(dir, folder, 'bloc.json')
  if (!existsSync(file)) return null
  const m = JSON.parse(readFileSync(file, 'utf8')) as Partial<BlocManifest>
  return {
    name: String(m.name ?? folder),
    title: String(m.title ?? folder),
    icon: String(m.icon ?? 'spark'),
    order: typeof m.order === 'number' ? m.order : 100,
    ...(m.enabled === false ? { enabled: false } : {}),
  }
}

/**
 * Découvre blocs/<nom>/bloc.json et appelle server/index.ts → register(ctx) pour chacun.
 * Chaque bloc est isolé : s'il plante, il est marqué « error » et ce qu'il avait enregistré est retiré.
 */
export async function loadBlocs(dir: string, core: CoreServices): Promise<BlocStatus[]> {
  const folders = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []
  const out: BlocStatus[] = []
  for (const folder of folders) {
    let manifest: BlocManifest | null
    try {
      manifest = readManifest(dir, folder)
    } catch (err) {
      out.push({ name: folder, title: folder, icon: 'spark', order: 100, status: 'error', error: `bloc.json illisible : ${msg(err)}`, server: false })
      continue
    }
    if (!manifest) continue
    const serverFile = join(dir, folder, 'server', 'index.ts')
    const server = existsSync(serverFile)
    const { enabled: byDefault, ...shown } = manifest
    const base = { ...shown, server }
    if (manifest.name !== folder || !NAME.test(folder)) {
      out.push({ ...base, status: 'error', error: `Le nom « ${manifest.name} » doit être celui du dossier (${folder}), en minuscules.` })
      continue
    }
    if (RESERVED.has(folder)) {
      out.push({ ...base, status: 'error', error: `Le nom « ${folder} » est réservé au cœur d'Orbite.` })
      continue
    }
    const enabled = core.config.blocs[folder]?.enabled ?? byDefault ?? true
    if (!enabled) {
      out.push({ ...base, status: 'disabled' })
      continue
    }
    if (!server) {
      out.push({ ...base, status: 'ok' })
      continue
    }
    try {
      const mod = (await import(pathToFileURL(serverFile).href)) as Partial<BlocServer>
      if (typeof mod.register !== 'function') throw new Error('server/index.ts doit exporter register(ctx).')
      await mod.register(makeContext(folder, core))
      out.push({ ...base, status: 'ok' })
    } catch (err) {
      core.hub.drop(folder)
      core.atoi.clear(folder)
      core.log(folder, `en erreur : ${msg(err)}`)
      out.push({ ...base, status: 'error', error: msg(err) })
    }
  }
  return out.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name))
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err))
