/**
 * Le client de l'API Docker par le socket Unix (alex est dans le groupe docker : aucun sudo).
 * Seules les routes dont le bloc a besoin : liste, inspect, stats, logs, start / stop / restart.
 */
import { request, type IncomingMessage } from 'node:http'
import type { ApiConteneur, ApiInspect, ApiStats } from './model.ts'

export class DockerErreur extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message)
  }
}

/** Les ids et noms que Docker accepte (rien d'autre ne part dans un chemin). */
export const ID_OK = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/

export class DockerApi {
  constructor(
    public socketPath: string,
    private timeout = 10_000,
  ) {}

  private raw(method: string, path: string, timeout = this.timeout): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const req = request({ socketPath: this.socketPath, path, method, headers: { host: 'docker' } }, resolve)
      req.setTimeout(timeout, () => req.destroy(new DockerErreur('Docker ne répond pas (délai dépassé).')))
      req.on('error', (e: NodeJS.ErrnoException) => {
        if (e instanceof DockerErreur) return reject(e)
        if (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') return reject(new DockerErreur(`Docker ne répond pas : pas de socket ${this.socketPath}.`))
        if (e.code === 'EACCES') return reject(new DockerErreur(`Pas le droit de lire ${this.socketPath} (groupe docker ?).`))
        reject(new DockerErreur(`Docker ne répond pas : ${e.message}`))
      })
      req.end()
    })
  }

  private async json<T>(method: string, path: string, timeout?: number): Promise<T> {
    const res = await this.raw(method, path, timeout)
    const chunks: Buffer[] = []
    for await (const c of res) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString('utf8')
    const status = res.statusCode ?? 0
    if (status >= 400) {
      let msg = body
      try {
        msg = JSON.parse(body).message ?? body
      } catch {
        /* texte brut */
      }
      throw new DockerErreur(msg.trim() || `erreur ${status}`, status)
    }
    return (body ? JSON.parse(body) : undefined) as T
  }

  list(): Promise<ApiConteneur[]> {
    return this.json('GET', '/containers/json?all=1')
  }

  inspect(id: string): Promise<ApiInspect> {
    return this.json('GET', `/containers/${enc(id)}/json`)
  }

  /** Un échantillon sans attendre (one-shot) : le CPU se calcule entre deux échantillons. */
  stats(id: string): Promise<ApiStats> {
    return this.json('GET', `/containers/${enc(id)}/stats?stream=false&one-shot=true`)
  }

  /** start / stop / restart. 304 (déjà dans cet état) n'est pas une erreur. */
  async action(id: string, verbe: 'start' | 'stop' | 'restart'): Promise<void> {
    // docker stop attend jusqu'à 10 s que le conteneur s'arrête (puis le tue) : on laisse 60 s.
    await this.json('POST', `/containers/${enc(id)}/${verbe}`, 60_000)
  }

  /** Les logs en flux (follow), horodatés. Détruire la réponse arrête le flux. */
  async logs(id: string, tail: number): Promise<IncomingMessage> {
    const res = await this.raw('GET', `/containers/${enc(id)}/logs?follow=1&stdout=1&stderr=1&timestamps=1&tail=${Math.floor(tail)}`)
    if ((res.statusCode ?? 0) >= 400) {
      res.resume()
      throw new DockerErreur(`Docker refuse les logs (${res.statusCode}).`, res.statusCode)
    }
    // Le flux de logs reste ouvert longtemps : pas de délai.
    res.socket?.setTimeout(0)
    return res
  }
}

function enc(id: string) {
  if (!ID_OK.test(id)) throw new DockerErreur(`Conteneur inconnu : ${id}`)
  return encodeURIComponent(id)
}
