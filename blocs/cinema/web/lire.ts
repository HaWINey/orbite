import { getLink } from '@orbite/core'

/** Attend que la connexion soit là (page rechargée, iPhone qui se réveille). */
const branche = () => new Promise<void>((ok) => {
  const link = getLink()
  if (link.status === 'online') return ok()
  const fin = link.onStatus((s) => { if (s === 'online') { fin(); ok() } })
})

/** Une lecture du bloc : coupée en route, elle est redemandée. Jamais pour une action qui change quelque chose. */
export async function lire<T>(action: 'fiche' | 'episodes' | 'personne' | 'partenaires' | 'categorie' | 'chercher', data: object): Promise<T> {
  for (let essai = 0; ; essai++) {
    await branche()
    try {
      return await getLink().act<T>('cinema', action, data)
    } catch (e) {
      if (essai >= 3 || !(e instanceof Error) || e.message !== 'déconnecté') throw e
    }
  }
}
