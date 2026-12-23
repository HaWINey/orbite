import { describe, expect, it } from 'vitest'
import { chercher, extraitDe, idDuMoment, lire, ecrire, normaliser, titreDe, versionDe } from '../format.ts'

describe('notes : le format des fichiers', () => {
  it('le titre est la première ligne non vide, sans les dièses du Markdown', () => {
    expect(titreDe('# Serveur à faire\nSauvegarder Plex')).toBe('Serveur à faire')
    expect(titreDe('\n\n  Idées Orbite  \nBouton')).toBe('Idées Orbite')
    expect(titreDe('')).toBe('Sans titre')
    expect(titreDe('   \n  ')).toBe('Sans titre')
    expect(titreDe('x'.repeat(300)).length).toBeLessThanOrEqual(120)
  })

  it('l’extrait suit le titre, sans la syntaxe Markdown', () => {
    expect(extraitDe('# Serveur à faire\n- [ ] Sauvegarder **Plex** et `robot-musique`.\n> Voir [banc](https://x.y) plante.')).toBe(
      'Sauvegarder Plex et robot-musique. Voir banc plante.',
    )
    expect(extraitDe('Titre seul')).toBe('')
    expect(extraitDe('T\n' + 'mot '.repeat(200)).length).toBeLessThanOrEqual(161)
  })

  it('lit et écrit le front-matter (épingle, session, conteneur)', () => {
    const raw = ecrire({ epingle: true, session: 'claude-crm', conteneur: 'plex' }, '# Plex\nà sauvegarder\n')
    expect(raw).toBe('---\nepingle: true\nsession: claude-crm\nconteneur: plex\n---\n# Plex\nà sauvegarder\n')
    expect(lire(raw)).toEqual({ meta: { epingle: true, session: 'claude-crm', conteneur: 'plex' }, texte: '# Plex\nà sauvegarder\n' })
  })

  it('une note sans réglage reste un Markdown tout simple', () => {
    expect(ecrire({ epingle: false }, 'Bonjour')).toBe('Bonjour')
    expect(lire('Bonjour\n---\npas un front-matter')).toEqual({ meta: { epingle: false }, texte: 'Bonjour\n---\npas un front-matter' })
  })

  it('un texte qui commence par « --- » survit à l’aller-retour (SKILL.md, Jekyll, ligne horizontale)', () => {
    const textes = [
      '---\nname: skill\nepingle: true\n---\n# Corps',
      '---\n# Après une ligne\n---\nfin\n',
      '---\n---\nvide',
      '---',
      '---\n',
      '----\nquatre tirets\n---\n',
    ]
    for (const texte of textes) {
      for (const meta of [{ epingle: false }, { epingle: true, session: 'claude-crm' }, { epingle: false, conteneur: 'plex' }]) {
        expect(lire(ecrire(meta, texte))).toEqual({ meta, texte })
      }
    }
  })

  it('« epingle: true » dans le texte collé n’épingle pas la note', () => {
    const texte = '---\nepingle: true\nsession: claude\n---\n# Corps'
    expect(lire(ecrire({ epingle: false }, texte)).meta).toEqual({ epingle: false })
    expect(ecrire({ epingle: false }, texte)).toBe('---\n---\n' + texte)
  })

  it('un front-matter inconnu ou mal formé ne casse rien', () => {
    expect(lire('---\nepingle: oui\nautre: 3\n---\nTexte')).toEqual({ meta: { epingle: false }, texte: 'Texte' })
    expect(lire('---\nepingle: true\nsans fin')).toEqual({ meta: { epingle: false }, texte: '---\nepingle: true\nsans fin' })
  })

  it('normalise les fins de ligne Windows', () => {
    expect(normaliser('a\r\nb\rc')).toBe('a\nb\nc')
    expect(lire('---\r\nepingle: true\r\n---\r\nT\r\n')).toEqual({ meta: { epingle: true }, texte: 'T\n' })
  })

  it('la version ne dépend que du texte', () => {
    expect(versionDe('abc')).toBe(versionDe('abc'))
    expect(versionDe('abc')).not.toBe(versionDe('abd'))
    expect(versionDe('abc')).toMatch(/^[0-9a-f]{12}$/)
  })

  it('un nouvel identifiant suit la date et l’heure du Québec, sans collision', () => {
    // 20 déc. 2026 19:02 UTC = 14 h 02 à Québec (UTC−5)
    const t = Date.UTC(2026, 11, 20, 19, 2)
    expect(idDuMoment(t, new Set())).toBe('2026-12-20-14h02')
    expect(idDuMoment(t, new Set(['2026-12-20-14h02']))).toBe('2026-12-20-14h02-2')
    expect(idDuMoment(t, new Set(['2026-12-20-14h02', '2026-12-20-14h02-2']))).toBe('2026-12-20-14h02-3')
  })

  it('la recherche plein texte ignore les accents et la casse, et trouve tous les mots', () => {
    const notes = [
      { id: 'a', texte: '# Serveur à faire\nSauvegarder Plex et robot-musique.' },
      { id: 'b', texte: '# Idées Orbite\nBouton « redémarrer plex » sur le téléphone.' },
      { id: 'c', texte: '# Épicerie\nlait, pain' },
    ]
    expect(chercher(notes, 'PLEX').map((r) => r.id)).toEqual(['a', 'b'])
    expect(chercher(notes, 'redemarrer plex').map((r) => r.id)).toEqual(['b'])
    expect(chercher(notes, 'epicerie').map((r) => r.id)).toEqual(['c'])
    expect(chercher(notes, 'plex lait')).toEqual([])
    expect(chercher(notes, '   ')).toEqual([])
  })

  it('la recherche met le titre en premier et donne un extrait autour du mot', () => {
    const notes = [
      { id: 'corps', texte: '# Divers\n' + 'bla '.repeat(60) + 'immich à mettre à jour' },
      { id: 'titre', texte: '# Immich\nmettre à jour' },
    ]
    const r = chercher(notes, 'immich')
    expect(r.map((x) => x.id)).toEqual(['titre', 'corps'])
    expect(r[1].extrait).toContain('immich à mettre à jour')
    expect(r[1].extrait.startsWith('…')).toBe(true)
    expect(r[1].titre).toBe('Divers')
  })
})
