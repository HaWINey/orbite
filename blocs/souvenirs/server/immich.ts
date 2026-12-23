/**
 * Un petit client Immich (v3), en lecture seulement : souvenirs, recherche par date, vignettes.
 * `fetch` est injecté : les tests passent un faux Immich, jamais le vrai serveur.
 */

export type Fetch = typeof globalThis.fetch

/** Un élément Immich, tel que le bloc en a besoin (AssetResponseDto, partiel). */
export type ImmichAsset = {
  id: string
  type?: string
  localDateTime?: string
  fileCreatedAt?: string
  isTrashed?: boolean
  isArchived?: boolean
  visibility?: string
  exifInfo?: { city?: string | null; state?: string | null; country?: string | null } | null
}

export type ImmichMemory = {
  id: string
  type: string
  data?: { year?: number }
  memoryAt?: string
  isTrashed?: boolean
  deletedAt?: string | null
  assets?: ImmichAsset[]
}

/** Une erreur d'Immich, avec un message pour l’utilisateur. */
export class ImmichError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

export type Immich = ReturnType<typeof makeImmich>

export function makeImmich(opts: { base: string; apiKey: string; fetch: Fetch; timeoutMs?: number }) {
  const base = opts.base.replace(/\/+$/, '')
  const timeoutMs = opts.timeoutMs ?? 15_000

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    let res: Response
    try {
      res = await opts.fetch(`${base}${path}`, {
        ...init,
        headers: { 'x-api-key': opts.apiKey, accept: 'application/json', ...(init.headers as Record<string, string>) },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw new ImmichError(`Immich ne répond pas (${base}).`)
    }
    if (res.status === 401 || res.status === 403) {
      throw new ImmichError(`Immich refuse la clé d’API (${res.status}). Vérifie-la dans ~/.config/orbite/config.json.`, res.status)
    }
    if (!res.ok) throw new ImmichError(`Immich a répondu ${res.status} sur ${path.split('?')[0]}.`, res.status)
    return res
  }

  return {
    base,
    /** GET /api/memories?for=AAAA-MM-JJ&type=on_this_day */
    async memories(date: string): Promise<ImmichMemory[]> {
      const q = new URLSearchParams({ for: date, type: 'on_this_day' })
      const data = await (await call(`/api/memories?${q}`)).json()
      return Array.isArray(data) ? (data as ImmichMemory[]) : []
    },
    /** POST /api/search/metadata : les photos prises entre deux instants (UTC). */
    async takenBetween(after: string, before: string, size: number): Promise<ImmichAsset[]> {
      const body = { takenAfter: after, takenBefore: before, withExif: true, visibility: 'timeline', size, order: 'asc' }
      const res = await call('/api/search/metadata', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      })
      const data = (await res.json()) as { assets?: { items?: ImmichAsset[] } }
      return data?.assets?.items ?? []
    },
    /** GET /api/assets/<id>/thumbnail?size=preview : l'aperçu (JPEG ou WebP). */
    async thumbnail(id: string): Promise<{ type: string; bytes: Buffer }> {
      const res = await call(`/api/assets/${encodeURIComponent(id)}/thumbnail?size=preview`, { headers: { accept: 'image/*' } })
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      return { type, bytes: Buffer.from(await res.arrayBuffer()) }
    },
    /**
     * GET /api/assets/<id>/video/playback : la vidéo, en flux. `range` permet d'avancer sans tout télécharger.
     * Le délai ne vaut que pour l'en-tête : une longue vidéo peut ensuite couler aussi longtemps qu'il faut.
     */
    async video(id: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
      const lent = new AbortController()
      const t = setTimeout(() => lent.abort(), timeoutMs)
      try {
        return await opts.fetch(`${base}/api/assets/${encodeURIComponent(id)}/video/playback`, {
          headers: { ...headers, 'x-api-key': opts.apiKey, accept: 'video/*' },
          signal: AbortSignal.any([signal, lent.signal]),
        })
      } catch {
        throw new ImmichError(`Immich ne répond pas (${base}).`)
      } finally {
        clearTimeout(t)
      }
    },
  }
}
