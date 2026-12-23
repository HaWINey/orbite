import { describe, expect, it } from 'vitest'
import { artistePrincipal, choisit, clesDe, decoupe, memeChanson, norm, noteFichier, requetes, type Cible, type FichierSlskd, type ReponseSlskd } from '../appariement.ts'

const OMT: Cible = { titre: 'One More Time', artiste: 'Daft Punk', album: 'Discovery', duree: 320 }
const pair = (o: Partial<ReponseSlskd> = {}) => ({ username: 'x', hasFreeUploadSlot: true, queueLength: 0, uploadSpeed: 2_000_000, ...o })
const f = (filename: string, length?: number, size = 41_000_000, o: Partial<FichierSlskd> = {}): FichierSlskd => ({ filename, size, ...(length ? { length } : {}), ...o })
const note = (c: Cible, x: FichierSlskd, format: 'flac' | 'mp3' = 'flac') => noteFichier(c, x, pair(), format)
const ok = (c: Cible, x: FichierSlskd) => expect(note(c, x), x.filename).toHaveProperty('note')
const non = (c: Cible, x: FichierSlskd, raison?: string) => expect(note(c, x), x.filename).toEqual({ refus: raison ? expect.stringContaining(raison) : expect.any(String) })

describe('les titres', () => {
  it('normalise accents, apostrophes et signes', () => {
    expect(norm('Cœur de Pirate – Étoile!')).toBe('coeur de pirate etoile')
    expect(norm('Don’t Stop')).toBe(norm("Dont stop"))
    expect(norm('A$AP Rocky')).toBe('asap rocky')
    expect(norm('01-daft_punk-one_more_time')).toBe('01 daft punk one more time')
  })
  it('sépare le titre, les invités et la version', () => {
    expect(decoupe('Cold Heart (PNAU Remix)')).toMatchObject({ base: 'cold heart', ajouts: ['pnau remix'] })
    expect(decoupe('Sunflower (feat. Swae Lee)')).toMatchObject({ base: 'sunflower', ajouts: [] })
    expect(decoupe('Heroes - 2017 Remaster')).toMatchObject({ base: 'heroes', ajouts: [] })
    expect(decoupe("(I Can't Get No) Satisfaction").base).toBe('i cant get no satisfaction')
    expect(decoupe('Live Forever').versions.size).toBe(0)
    expect([...decoupe('Live Forever (Live at Knebworth)').versions]).toEqual(['live'])
  })
  it('reconnaît la même chanson, pas une autre version ni un autre numéro', () => {
    const a = { artiste: 'Daft Punk', titre: 'One More Time', duree: 320 }
    expect(memeChanson(a, { artiste: 'Daft Punk', titre: 'One More Time (Remastered)', duree: 321 })).toBe(true)
    expect(memeChanson(a, { artiste: 'Daft Punk', titre: 'One More Time (Live)', duree: 320 })).toBe(false)
    expect(memeChanson(a, { artiste: 'Daft Punk', titre: 'One More Time', duree: 235 })).toBe(false)
    expect(memeChanson({ artiste: 'X', titre: 'Part 3' }, { artiste: 'X', titre: 'Part 13' })).toBe(false)
    expect(memeChanson({ artiste: 'The Beatles', titre: 'Help!' }, { artiste: 'Beatles', titre: 'Help' })).toBe(true)
    expect(memeChanson({ artiste: 'A', titre: 'S (PNAU Remix)' }, { artiste: 'A', titre: 'S (Kygo Remix)' })).toBe(false)
  })
  it('garde un duo entier et coupe les invités', () => {
    expect(artistePrincipal('Elton John, Dua Lipa')).toBe('Elton John')
    expect(artistePrincipal('Simon & Garfunkel')).toBe('Simon & Garfunkel')
  })
})

describe('les fichiers de Soulseek (vrais chemins vus sur le réseau)', () => {
  it('accepte les façons courantes de nommer la bonne chanson', () => {
    for (const p of [
      '@@xihun\\Music\\Daft Punk\\Discovery\\01-daft_punk-one_more_time.flac',
      'Artists\\Daft Punk\\Albums\\[2001] Daft Punk - Discovery\\01 Daft Punk - One More Time.flac',
      '@@qzsdn\\Music\\complete\\Palt\\Daft Punk\\Studio Album\\2001 – Discovery\\01 – one more time.flac',
      '@@puclh\\AllMusic\\Daft Punk\\One More Time (2000)\\Daft Punk - One More Time - 02 - One More Time (radio edit).flac',
      '@@kcone\\Lossless\\Daft.Punk\\Daft Punk - Discovery (WPCR-80083) (JP) [2014]\\01 - One More Time.flac',
      'music\\Daft Punk\\01.Daft Punk - One More Time-TDS.flac',
    ]) ok(OMT, f(p, 320))
    ok(OMT, f('Daft Punk\\(2001) Daft Punk - Discovery [16Bit-44.1kHz]\\01. One More Time.flac'))
  })
  it('refuse les autres versions, les autres durées et les autres chansons', () => {
    non(OMT, f('library\\Mixing\\Daft Punk - One More Time (Medun Remix) [Extended].flac', 320), 'remix')
    non(OMT, f('@@puclh\\Daft Punk\\Daft Club (2003)\\Daft Punk - Daft Club - 13 - One More Time (Romanthony’s unplugged).flac'), 'live')
    non(OMT, f('Music\\Daft Punk\\!Live\\(2007) Alive 2007 (Deluxe Edition)\\09 One More Time.flac'), 'live')
    non(OMT, f('Daft Punk\\One More Time (2000)\\03 - One More Time (club mix).flac', 480), 'durée')
    non(OMT, f('Karaoke Hits\\Daft Punk - One More Time.flac', 320), 'karaoke')
    non(OMT, f('Daft Punk\\Discovery\\02 - Aerodynamic.flac', 320), 'titre')
    non(OMT, f('Other Band\\Album\\01 - One More Time.flac', 320), 'artiste')
    non(OMT, f('Daft Punk\\Discovery\\01 - One More Time 2.flac', 320), 'numéro')
  })
  it('demande des mots entiers et les mêmes numéros', () => {
    non({ titre: 'You', artiste: 'Radiohead', duree: 208 }, f('Radiohead\\x\\Radiohead - Without You.flac', 208), 'titre')
    non({ titre: 'Shine On Pt. 3', artiste: 'Pink Floyd', duree: 200 }, f('Pink Floyd\\W\\Pink Floyd - Shine On Pt. 13.flac', 200))
    ok({ titre: '7 rings', artiste: 'Ariana Grande', duree: 178 }, f('Ariana Grande\\thank u, next\\10 - 7 rings.flac', 178, 20e6))
    ok({ titre: '1979', artiste: 'The Smashing Pumpkins', duree: 266 }, f('Smashing Pumpkins\\Mellon Collie\\05 1979.flac', 266, 30e6))
  })
  it('un nom d’artiste court doit être seul dans son morceau du chemin', () => {
    const air: Cible = { titre: 'La femme d’argent', artiste: 'Air', duree: 428 }
    non(air, f('Radio\\On Air Tonight\\La femme dargent.flac', 428), 'artiste')
    ok(air, f('Music\\Air\\Moon Safari (1998)\\01 - La Femme D’Argent.flac', 428))
  })
  it('cherche bien la version demandée quand c’est un live ou un remix', () => {
    const live: Cible = { titre: 'Hallelujah (Live at Sin-é)', artiste: 'Jeff Buckley', duree: 420 }
    non(live, f('Jeff Buckley\\Grace\\06 - Hallelujah.flac', 420), 'live')
    ok(live, f('Jeff Buckley\\Live at Sin-e\\06 - Hallelujah.flac', 420))
    const pnau: Cible = { titre: 'Cold Heart (PNAU Remix)', artiste: 'Elton John', artistes: ['Elton John', 'Dua Lipa', 'PNAU'], duree: 202 }
    ok(pnau, f('Pop\\Elton John & Dua Lipa - Cold Heart (PNAU Remix).flac', 202, 25e6))
    non(pnau, f('Pop\\Elton John & Dua Lipa - Cold Heart (Claptone Remix).flac', 202, 25e6), 'remix')
  })
  it('vérifie le format, la taille et le débit', () => {
    non(OMT, f('Daft Punk\\Discovery\\01 - One More Time.mp3', 320), 'format')
    non(OMT, f('Daft Punk\\Discovery\\01 - One More Time.flac', 320, 2_000_000), 'taille')
    expect(note(OMT, f('Daft Punk\\D\\01 One More Time.mp3', 320, 12_842_317, { bitRate: 320 }), 'mp3')).toHaveProperty('note')
    expect(note(OMT, f('Daft Punk\\D\\01 One More Time.mp3', 320, 7_770_845, { bitRate: 192 }), 'mp3')).toEqual({ refus: 'débit' })
  })
  it('préfère un partageur libre et rapide, un fichier par partageur, sans les refusés', () => {
    const p = 'Daft Punk\\Discovery (2001)\\Daft Punk - 01 - One More Time.flac'
    const reponses: ReponseSlskd[] = [
      { ...pair({ username: 'occupe', hasFreeUploadSlot: false, queueLength: 2181, uploadSpeed: 885_341 }), files: [f(p, 320, 41e6)] },
      { ...pair({ username: 'lent', uploadSpeed: 40_000 }), files: [f(p, 320, 42e6)] },
      { ...pair({ username: 'rapide', uploadSpeed: 35_467_906 }), files: [f(p, 320, 43e6), f(`copie\\${p}`, 320, 43.5e6)] },
    ]
    const l = choisit(OMT, reponses, 'flac')
    expect(l.map((x) => x.utilisateur)).toEqual(['rapide', 'lent', 'occupe', 'rapide'])
    expect(choisit(OMT, reponses, 'flac', { refus: clesDe(l[0]) }).map((x) => x.taille)).not.toContain(43e6)
    expect(choisit(OMT, reponses, 'flac', { prefere: 'lent' })[0].utilisateur).toBe('rapide')
  })
})

it('les recherches vont de la plus précise à la plus large', () => {
  expect(requetes(OMT)).toEqual(['daft punk one more time', 'one more time discovery'])
  expect(requetes({ titre: "L'échec (feat. Koriass)", artiste: 'Loud', album: "L'échec", duree: 200 })).toEqual(['loud échec', 'loud echec', 'echec'])
  expect(requetes({ titre: 'Cold Heart (PNAU Remix)', artiste: 'Elton John, Dua Lipa', duree: 202 })[0]).toBe('elton john cold heart pnau remix')
})
