import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { dayBounds, quebecDate, register } from '../index.ts'

/* ---------- Un faux Immich : jamais le vrai serveur dans les tests ---------- */

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

type Call = { url: string; method: string; headers: Record<string, string>; body?: any }

function asset(n: number, local: string, extra: Record<string, unknown> = {}) {
  return { id: ID(n), type: 'IMAGE', localDateTime: local, isTrashed: false, exifInfo: { city: 'Gaspé', country: 'Canada' }, ...extra }
}

function fakeImmich(routes: { memories?: (url: URL) => Response; search?: (body: any) => Response; thumb?: (id: string) => Response } = {}) {
  const calls: Call[] = []
  const fetch = async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const headers = Object.fromEntries(new Headers(init.headers).entries())
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url: url.toString(), method: init.method ?? 'GET', headers, body })
    if (url.pathname === '/api/memories') return routes.memories ? routes.memories(url) : Response.json([])
    if (url.pathname === '/api/search/metadata') return routes.search ? routes.search(body) : Response.json({ assets: { items: [], nextPage: null } })
    const m = url.pathname.match(/^\/api\/assets\/([^/]+)\/thumbnail$/)
    if (m) return routes.thumb ? routes.thumb(m[1]) : new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })
    return new Response('introuvable', { status: 404 })
  }
  return { fetch: fetch as typeof globalThis.fetch, calls }
}

const memories = [
  { id: 'm1', type: 'on_this_day', data: { year: 2023 }, memoryAt: '2023-12-20T00:00:00.000Z', assets: [asset(1, '2023-12-20T14:03:00.000Z'), asset(2, '2023-12-20T15:10:00.000Z', { exifInfo: { country: 'Canada' } })] },
  { id: 'm2', type: 'on_this_day', data: { year: 2019 }, memoryAt: '2019-12-20T00:00:00.000Z', assets: [asset(3, '2019-12-20T09:00:00.000Z', { type: 'VIDEO', exifInfo: null })] },
  { id: 'm3', type: 'on_this_day', data: { year: 2025 }, memoryAt: '2025-12-20T00:00:00.000Z', assets: [asset(4, '2025-12-20T11:00:00.000Z', { isTrashed: true })] },
  { id: 'm4', type: 'birthday', data: { year: 2024 }, memoryAt: '2024-12-20T00:00:00.000Z', assets: [asset(5, '2024-12-20T11:00:00.000Z')] },
]

// 20 décembre 2026, 22 h 30 à Québec (= 21 décembre, 3 h 30 UTC)
const NOW = () => new Date('2026-12-21T03:30:00.000Z')
const KEY = 'cle-de-test'

describe('dates du Québec', () => {
  it('prend la date du jour à l’heure du Québec, pas en UTC', () => {
    expect(quebecDate(new Date('2026-12-21T03:30:00.000Z'))).toBe('2026-12-20')
    expect(quebecDate(new Date('2026-07-01T12:00:00.000Z'))).toBe('2026-07-01')
  })
  it('donne les bornes d’une journée du Québec (heure normale et heure d’été)', () => {
    expect(dayBounds(2023, 12, 20)).toEqual({ after: '2023-12-20T05:00:00.000Z', before: '2023-12-21T05:00:00.000Z' })
    expect(dayBounds(2021, 7, 1)).toEqual({ after: '2021-07-01T04:00:00.000Z', before: '2021-07-02T04:00:00.000Z' })
  })
})

describe('bloc souvenirs (serveur)', () => {
  let t: TestContext
  afterEach(() => t?.close())

  it('sans clé d’API : état « sans-cle », et Immich n’est jamais appelé', async () => {
    const im = fakeImmich()
    t = makeTestContext('souvenirs', { blocConfig: {} })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(20)
    expect(c.value('souvenirs:jour')).toEqual({ etat: 'sans-cle' })
    expect(im.calls).toEqual([])
    expect(t.atoi()).toEqual([])
  })

  it('lit les souvenirs « ce jour-là » d’Immich avec la clé, les années passées seulement', async () => {
    const im = fakeImmich({ memories: () => Response.json(memories) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(im.calls[0].url).toBe('http://127.0.0.1:2283/api/memories?for=2026-12-20&type=on_this_day')
    expect(im.calls[0].headers['x-api-key']).toBe(KEY)
    expect(c.value('souvenirs:jour')).toEqual({
      etat: 'ok',
      date: '2026-12-20',
      annees: [
        {
          annee: 2023,
          ilya: 3,
          photos: [
            { id: ID(1), date: '2023-12-20', lieu: 'Gaspé', lien: `http://serveur-test:2283/photos/${ID(1)}` },
            { id: ID(2), date: '2023-12-20', lieu: 'Canada', lien: `http://serveur-test:2283/photos/${ID(2)}` },
          ],
        },
        { annee: 2019, ilya: 7, photos: [{ id: ID(3), date: '2019-12-20', video: true, lien: `http://serveur-test:2283/photos/${ID(3)}` }] },
      ],
    })
  })

  it('utilise l’adresse d’Immich et le lien d’ouverture de la config', async () => {
    const im = fakeImmich({ memories: () => Response.json(memories.slice(0, 1)) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY, url: 'http://immich.local:9000/', lien: 'https://photos.exemple.ts.net/' } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(im.calls[0].url.startsWith('http://immich.local:9000/api/memories?')).toBe(true)
    expect(c.value('souvenirs:jour').annees[0].photos[0].lien).toBe(`https://photos.exemple.ts.net/photos/${ID(1)}`)
  })

  it('limite le nombre de photos par année (parAnnee)', async () => {
    const many = [{ ...memories[0], assets: Array.from({ length: 30 }, (_, i) => asset(100 + i, '2023-12-20T10:00:00.000Z')) }]
    const im = fakeImmich({ memories: () => Response.json(many) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY, parAnnee: 5 } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(c.value('souvenirs:jour').annees[0].photos).toHaveLength(5)
  })

  it('un jour sans souvenir : état « vide »', async () => {
    const im = fakeImmich({ memories: () => Response.json([]) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY, annees: 3 } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(c.value('souvenirs:jour')).toEqual({ etat: 'vide', date: '2026-12-20' })
  })

  it('si Immich n’a pas de souvenirs prêts, cherche les photos du même jour, année par année', async () => {
    const im = fakeImmich({
      memories: () => Response.json([]),
      search: (body) =>
        Response.json({
          assets: { items: body.takenAfter.startsWith('2024-12-20') ? [asset(7, '2024-12-20T18:00:00.000Z')] : [], nextPage: null },
        }),
    })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY, annees: 3 } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(40)
    const searches = im.calls.filter((x) => x.url.endsWith('/api/search/metadata'))
    expect(searches.map((s) => s.method)).toEqual(['POST', 'POST', 'POST'])
    expect(searches[0].headers['x-api-key']).toBe(KEY)
    expect(searches.map((s) => [s.body.takenAfter, s.body.takenBefore])).toEqual([
      ['2025-12-20T05:00:00.000Z', '2025-12-21T05:00:00.000Z'],
      ['2024-12-20T05:00:00.000Z', '2024-12-21T05:00:00.000Z'],
      ['2023-12-20T05:00:00.000Z', '2023-12-21T05:00:00.000Z'],
    ])
    expect(searches[0].body).toMatchObject({ withExif: true, visibility: 'timeline', size: 12 })
    expect(c.value('souvenirs:jour')).toEqual({
      etat: 'ok',
      date: '2026-12-20',
      annees: [{ annee: 2024, ilya: 2, photos: [{ id: ID(7), date: '2024-12-20', lieu: 'Gaspé', lien: `http://serveur-test:2283/photos/${ID(7)}` }] }],
    })
  })

  it('si la route des souvenirs n’existe pas (404), passe aussi par la recherche', async () => {
    const im = fakeImmich({
      memories: () => new Response('Not Found', { status: 404 }),
      search: () => Response.json({ assets: { items: [asset(8, '2025-12-20T18:00:00.000Z')], nextPage: null } }),
    })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY, annees: 1 } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(c.value('souvenirs:jour').annees).toEqual([
      { annee: 2025, ilya: 1, photos: [{ id: ID(8), date: '2025-12-20', lieu: 'Gaspé', lien: `http://serveur-test:2283/photos/${ID(8)}` }] },
    ])
  })

  it('une clé refusée (401) : un message clair, en français', async () => {
    const im = fakeImmich({ memories: () => new Response('{"message":"Invalid API key"}', { status: 401 }) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY }, fetch: im.fetch, now: () => NOW().getTime() }) // ctx.fetch / ctx.now du cœur
    await register(t.ctx)
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(c.value('souvenirs:jour')).toEqual({
      etat: 'erreur',
      date: '2026-12-20',
      message: 'Immich refuse la clé d’API (401). Vérifie-la dans ~/.config/orbite/config.json.',
    })
  })

  it('Immich injoignable : un message clair, sans planter', async () => {
    const fetch = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof globalThis.fetch
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY } })
    await register(t.ctx, { fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(c.value('souvenirs:jour')).toMatchObject({ etat: 'erreur', message: 'Immich ne répond pas (http://127.0.0.1:2283).' })
  })

  it('garde le résultat en cache : un deuxième abonné ne rappelle pas Immich', async () => {
    const im = fakeImmich({ memories: () => Response.json(memories) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const a = t.client()
    a.sub('souvenirs:jour')
    await tick(30)
    const b = t.client()
    b.sub('souvenirs:jour')
    await tick(30)
    expect(b.value('souvenirs:jour').etat).toBe('ok')
    expect(im.calls.filter((x) => x.url.includes('/api/memories'))).toHaveLength(1)
  })

  it('l’action « rafraichir » relit Immich et publie', async () => {
    let list: unknown[] = []
    const im = fakeImmich({ memories: () => Response.json(list) })
    t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY, annees: 0 } })
    await register(t.ctx, { fetch: im.fetch, now: NOW })
    const c = t.client()
    c.sub('souvenirs:jour')
    await tick(30)
    expect(c.value('souvenirs:jour').etat).toBe('vide')
    list = memories
    expect(await c.act('souvenirs', 'rafraichir')).toMatchObject({ etat: 'ok' })
    expect(c.value('souvenirs:jour').etat).toBe('ok')
  })

  describe('vignettes servies par Orbite', () => {
    const setup = async (routes: Parameters<typeof fakeImmich>[0] = {}) => {
      const im = fakeImmich({ memories: () => Response.json(memories), ...routes })
      t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY } })
      await register(t.ctx, { fetch: im.fetch, now: NOW })
      return im
    }

    it('va chercher l’aperçu dans Immich avec la clé, puis le garde en cache dans dataDir', async () => {
      const im = await setup()
      const r1 = await t.app.inject({ url: `/api/b/souvenirs/thumb/${ID(1)}` })
      expect(r1.statusCode).toBe(200)
      expect(r1.headers['content-type']).toBe('image/jpeg')
      expect(r1.headers['cache-control']).toContain('private')
      expect([...r1.rawPayload]).toEqual([0xff, 0xd8, 0xff, 1, 2, 3])
      const thumbs = im.calls.filter((x) => x.url.includes('/thumbnail'))
      expect(thumbs.map((x) => x.url)).toEqual([`http://127.0.0.1:2283/api/assets/${ID(1)}/thumbnail?size=preview`])
      expect(thumbs[0].headers['x-api-key']).toBe(KEY)
      expect(readdirSync(join(t.ctx.dataDir, 'thumbs'))).toEqual([`${ID(1)}.jpg`])

      const r2 = await t.app.inject({ url: `/api/b/souvenirs/thumb/${ID(1)}` })
      expect(r2.statusCode).toBe(200)
      expect([...r2.rawPayload]).toEqual([0xff, 0xd8, 0xff, 1, 2, 3])
      expect(im.calls.filter((x) => x.url.includes('/thumbnail'))).toHaveLength(1)
    })

    it('refuse un id qui n’est pas un uuid (400), sans appeler Immich', async () => {
      const im = await setup()
      for (const bad of ['..%2F..%2Fetc%2Fpasswd', 'abc', `${ID(1)}x`]) {
        const r = await t.app.inject({ url: `/api/b/souvenirs/thumb/${bad}` })
        expect(r.statusCode).toBe(400)
      }
      expect(im.calls.filter((x) => x.url.includes('/thumbnail'))).toEqual([])
    })

    it('ne sert que les photos des souvenirs du jour (404 sinon)', async () => {
      const im = await setup()
      const r = await t.app.inject({ url: `/api/b/souvenirs/thumb/${ID(999)}` })
      expect(r.statusCode).toBe(404)
      expect(im.calls.filter((x) => x.url.includes('/thumbnail'))).toEqual([])
    })

    it('Immich en erreur : 502, et rien en cache', async () => {
      await setup({ thumb: () => new Response('boom', { status: 500 }) })
      const r = await t.app.inject({ url: `/api/b/souvenirs/thumb/${ID(1)}` })
      expect(r.statusCode).toBe(502)
      expect(existsSync(join(t.ctx.dataDir, 'thumbs', `${ID(1)}.jpg`))).toBe(false)
    })

    it('sans clé : 404', async () => {
      t = makeTestContext('souvenirs', { blocConfig: {} })
      await register(t.ctx, { fetch: fakeImmich().fetch, now: NOW })
      expect((await t.app.inject({ url: `/api/b/souvenirs/thumb/${ID(1)}` })).statusCode).toBe(404)
    })

    it('vidéo : passe la plage demandée à Immich, cache la clé, et rend un type que Chrome accepte', async () => {
      const vus: Array<{ url: string; headers: Record<string, string> }> = []
      const im = fakeImmich({ memories: () => Response.json(memories) })
      let rep = () => new Response('abcd', { status: 206, headers: { 'content-type': 'video/quicktime', 'content-range': 'bytes 2-5/10', 'content-length': '4' } })
      const fetch = (async (u: string, init: RequestInit = {}) => {
        if (!String(u).includes('/video/playback')) return im.fetch(u, init)
        const headers = Object.fromEntries(new Headers(init.headers).entries())
        if (!headers.range) return new Response('', { status: 404 }) // préparation de la version légère
        vus.push({ url: String(u), headers })
        return rep()
      }) as typeof globalThis.fetch
      t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY } })
      await register(t.ctx, { fetch, now: NOW })
      const get = (id: string) => t.app.inject({ url: `/api/b/souvenirs/video/${id}`, headers: { range: 'bytes=2-5' } })
      const r = await get(ID(3))
      expect(r.statusCode).toBe(206)
      expect(r.body).toBe('abcd')
      expect(r.headers).toMatchObject({ 'content-type': 'video/mp4', 'content-range': 'bytes 2-5/10', 'content-length': '4', 'accept-ranges': 'bytes' })
      expect(JSON.stringify(r.headers)).not.toContain(KEY)
      expect(vus[0].url).toBe(`http://127.0.0.1:2283/api/assets/${ID(3)}/video/playback`)
      expect(vus[0].headers).toMatchObject({ range: 'bytes=2-5', 'x-api-key': KEY })
      // Une photo, un inconnu ou un faux id ne demandent rien à Immich.
      expect((await get(ID(1))).statusCode).toBe(404)
      expect((await get(ID(999))).statusCode).toBe(404)
      expect((await get('..%2Fetc')).statusCode).toBe(400)
      expect(vus).toHaveLength(1)
      rep = () => new Response('non', { status: 500 })
      expect((await get(ID(3))).statusCode).toBe(502)
      rep = () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })
      expect((await get(ID(3))).statusCode).toBe(502)
    })

    it('version légère : préparée une fois, annoncée, puis servie par plages', async () => {
      const im = fakeImmich({ memories: () => Response.json(memories) })
      const fetch = (async (u: string, init: RequestInit = {}) =>
        String(u).includes('/video/playback')
          ? new Response('original', { headers: { 'content-type': 'video/quicktime', 'content-length': '9000000' } })
          : im.fetch(u, init)) as typeof globalThis.fetch
      const lances: string[][] = []
      const run = async (cmd: string, args: string[]) => {
        lances.push([cmd, ...args])
        writeFileSync(args.at(-1)!, '0123456789')
        return { stdout: '', stderr: '', code: 0 }
      }
      t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY }, run })
      await register(t.ctx, { fetch, now: NOW })
      const c = t.client()
      c.sub('souvenirs:jour')
      await tick(80)
      const v = c.value('souvenirs:jour').annees.flatMap((a: any) => a.photos).find((p: any) => p.id === ID(3))
      expect(v).toMatchObject({ video: true, leger: true })
      expect(lances).toHaveLength(1)
      expect(JSON.stringify(lances)).not.toContain(KEY)
      expect(readdirSync(join(t.ctx.dataDir, 'legeres'))).toEqual([`${ID(3)}.mp4`])
      const get = (range?: string) => t.app.inject({ url: `/api/b/souvenirs/video/${ID(3)}?leger=1`, headers: range ? { range } : {} })
      expect((await get()).body).toBe('0123456789')
      const r = await get('bytes=2-5')
      expect([r.statusCode, r.body, r.headers['content-range']]).toEqual([206, '2345', 'bytes 2-5/10'])
      expect((await get('bytes=-3')).body).toBe('789')
      expect((await get('bytes=7-')).body).toBe('789')
      expect((await get('bytes=50-')).statusCode).toBe(416)
      expect((await t.app.inject({ url: `/api/b/souvenirs/video/${ID(3)}` })).body).toBe('original')
    })

    it('efface les vignettes de plus de 30 jours en relisant Immich', async () => {
      t = makeTestContext('souvenirs', { blocConfig: { apiKey: KEY } })
      const dir = join(t.ctx.dataDir, 'thumbs')
      mkdirSync(dir, { recursive: true })
      const old = join(dir, `${ID(50)}.jpg`)
      const recent = join(dir, `${ID(51)}.jpg`)
      writeFileSync(old, 'x')
      writeFileSync(recent, 'x')
      const longAgo = new Date(NOW().getTime() - 40 * 86_400_000)
      utimesSync(old, longAgo, longAgo)
      await register(t.ctx, { fetch: fakeImmich({ memories: () => Response.json(memories) }).fetch, now: NOW })
      const c = t.client()
      c.sub('souvenirs:jour')
      await tick(30)
      expect(existsSync(old)).toBe(false)
      expect(existsSync(recent)).toBe(true)
    })
  })
})
