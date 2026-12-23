/** Renommer une série : le même calcul fait l'aperçu à l'écran et sert aux tests. Le serveur revérifie tout. */
export type Regle = { mode: 'numeroter'; base: string; debut: number } | { mode: 'remplacer'; cherche: string; par: string }
export type Paire = { nom: string; nouveau: string; erreur?: string }

const couper = (nom: string) => {
  const i = nom.lastIndexOf('.')
  return i > 0 ? [nom.slice(0, i), nom.slice(i)] : [nom, '']
}

/** `noms` dans l'ordre voulu ; `autres` : ce qui est déjà dans le dossier et ne change pas de nom. */
export function calculer(noms: string[], regle: Regle, autres: Iterable<string> = []): Paire[] {
  const pris = new Map<string, number>()
  for (const n of autres) pris.set(n, 1)
  // Une photo et ses compagnons (DSC01.ARW, DSC01.JPG, DSC01.xmp) gardent le même numéro.
  const tiges = [...new Set(noms.map((n) => couper(n)[0]))]
  const rang = new Map(tiges.map((t, i) => [t, i]))
  const chiffres = Math.max(2, String((regle.mode === 'numeroter' ? regle.debut : 0) + tiges.length - 1).length)
  const l: Paire[] = noms.map((nom) => {
    const [tige, ext] = couper(nom)
    if (regle.mode === 'numeroter') return { nom, nouveau: `${regle.base.trim()} ${String(regle.debut + rang.get(tige)!).padStart(chiffres, '0')}${ext}`.trim() }
    return { nom, nouveau: regle.cherche ? tige.split(regle.cherche).join(regle.par) + ext : nom }
  })
  for (const p of l) pris.set(p.nouveau, (pris.get(p.nouveau) ?? 0) + 1)
  for (const p of l) if (pris.get(p.nouveau)! > 1) p.erreur = 'Ce nom existe déjà'
  return l
}
