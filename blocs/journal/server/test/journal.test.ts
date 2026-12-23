import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Numero } from '../../types.ts'
import { doitFaire, lireHeure, prochain, quebec } from '../horaire.ts'
import { register } from '../index.ts'
import { lireCredit, lirePage } from '../page.ts'
import { choisir, ecrire, francais, inventes, nombres, type Matiere } from '../redaction.ts'
import { adresse, lireFil, SOURCES } from '../sources.ts'

const src = { nom: 'Média', rubrique: 'quebec' as const, url: 'https://www.media.ca/rss' }
const item = (t: string, lien: string, date = 'Tue, 22 Dec 2026 10:00:00 GMT') => `<item><title><![CDATA[${t}]]></title><link>${lien}</link><description>&lt;p&gt;Un r&amp;eacute;sum&amp;eacute;&lt;/p&gt;</description><pubDate>${date}</pubDate></item>`

describe('les fils', () => {
  it('lit un RSS, enlève le suivi, refuse les autres domaines et les communiqués', () => {
    const l = lireFil(`<rss>${item('L’été', 'https://www.media.ca/a?utm=1')}${item('Ailleurs', 'https://autre.com/b')}${item('Pub', 'https://www.media.ca/communique-de-presse/c')}${item('Sans date', 'https://www.media.ca/d', 'bof')}</rss>`, src)
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ titre: 'L’été', url: 'https://www.media.ca/a', resume: 'Un résumé' })
  })
  it('lit un Atom', () => {
    const l = lireFil('<feed><entry><title>Un</title><link rel="alternate" type="text/html" href="https://www.media.ca/x" /><published>2026-12-22T10:00:00-05:00</published></entry></feed>', src)
    expect(l[0].url).toBe('https://www.media.ca/x')
  })
  it('n’accepte que des adresses publiques', () => {
    for (const u of ['http://a.ca', 'https://127.0.0.1/x', 'https://localhost/x', 'https://a.ts.net/x', 'https://a.ca:8080/', 'https://[::1]/', 'file:///etc/passwd']) expect(adresse(u), u).toBeNull()
    expect(adresse('/p.jpg', 'https://a.ca/b')).toBe('https://a.ca/p.jpg')
  })
})

describe('les pages', () => {
  it('trouve le texte, la photo et le crédit (attributs sans guillemets, comme Radio-Canada)', () => {
    const p = lirePage(`<head><meta data-rh=true property=og:image content=https://images.media.ca/p.jpg><meta property=og:image:alt content="Des cabanes."></head><nav><p>${'menu '.repeat(20)}</p></nav><p>${'Le marché bat son record. '.repeat(4)}</p><figure><figcaption>Le marché. <span>Photo : Radio-Canada / Vincent Gosselin</span></figcaption></figure>`, 'https://www.media.ca/a')
    expect(p).toMatchObject({ image: 'https://images.media.ca/p.jpg', description: 'Des cabanes.', credit: 'Radio-Canada / Vincent Gosselin', genre: 'Photo' })
    expect(p.texte).toContain('record')
    expect(p.texte).not.toContain('menu')
  })
  it('lit les crédits de La Presse et de The Verge', () => {
    expect(lireCredit('<span>PHOTO HAVEN DALEY, ASSOCIATED PRESS</span>')).toEqual({ credit: 'HAVEN DALEY, ASSOCIATED PRESS', genre: 'Photo' })
    expect(lireCredit('<figcaption>PHOTO JOSIE DESMARAIS, ARCHIVES LA PRESSE Le député voudrait mieux.</figcaption>')?.credit).toBe('JOSIE DESMARAIS, ARCHIVES LA PRESSE')
    expect(lireCredit('<figcaption>Photo: Adil Boukind Le Devoir Une station-service au printemps</figcaption>')?.credit).toBe('Adil Boukind Le Devoir')
    expect(lireCredit('<cite>Image: Cath Virginia / The Verge</cite>')).toEqual({ credit: 'Cath Virginia / The Verge', genre: 'Image' })
    expect(lireCredit('<script>"Photo : non"</script><p>rien</p>')).toBeNull()
  })
})

const matiere = (texte: string, bref = false): Matiere => ({ bref, nouvelle: { rubrique: 'ia', source: 'M', titre: 'T', resume: '', url: 'https://m.ca/a', date: Date.UTC(2026, 11, 22) }, page: { texte, image: null, description: '', credit: '', genre: 'Photo' } })
const brut = (n: number, p: string) => ({ n, titre: 'Un titre', paragraphes: [p], pour_toi: '', legende: 'inventée', accroche: 'un titre' })

describe('la rédaction', () => {
  it('compare les nombres sans se soucier des séparateurs', () => {
    expect([...nombres('15 000 messages, 4,2 %, 3 agents, 15,000')]).toEqual(['15000', '42'])
    const e = { titre: '', paragraphes: ['15\u00a0000 personnes en 2026, 77 autres'], pourToi: '', legende: '', accroche: '' }
    expect(inventes(e, matiere('about 15,000 people'))).toEqual(['77'])
  })
  it('redemande un article au chiffre inventé, puis l’écarte s’il insiste', async () => {
    let tours = 0
    const ia = async () => ({ articles: tours++ ? [brut(0, 'Il y en a 250.')] : [brut(0, 'Il y en a 999.'), brut(1, 'Il y en a 888.')] })
    const r = await ecrire(ia, 'ia', [matiere('250 choses'), matiere('rien')], () => {})
    expect(tours).toBe(2)
    expect(r[0]?.paragraphes).toEqual(['Il y en a 250.'])
    expect(r[0]?.legende).toBe('') // pas de description : pas de légende inventée
    expect(r[1]).toBeNull()
  })
  it('ne garde que les choix valides, une fois chacun', async () => {
    const n = [0, 1, 2].map((i) => ({ ...matiere('').nouvelle, url: `https://m.ca/${i}`, rubrique: i === 2 ? ('metier' as const) : ('ia' as const) }))
    const c = await choisir(async () => ({ ia: { pleins: [0, 0, 2, 99, 'x'], brefs: [0, 1] }, quebec: {}, metier: { pleins: [2] } }), n, [], [])
    expect(c.ia).toEqual({ pleins: [0], brefs: [1] })
    expect(c.metier.pleins).toEqual([2])
  })
  it('met les espaces insécables', () => expect(francais("« L'or » : 15 000 $")).toBe('«\u00a0L’or\u00a0»\u00a0: 15\u00a0000\u00a0$'))
})

describe('l’horaire du Québec', () => {
  const mer = Date.parse('2026-12-23T11:05:00Z') // mercredi 6 h 05
  it('sait quand commencer', () => {
    expect(quebec(Date.parse('2026-12-23T00:30:00Z'))).toEqual({ id: '2026-12-22', jour: 2, min: 1170 })
    expect(doitFaire(mer - 60_000, [1, 3, 5], 390)).toBe(false)
    expect(doitFaire(mer, [1, 3, 5], 390)).toBe(true)
    expect(doitFaire(mer + 86_400_000, [1, 3, 5], 390)).toBe(false)
    expect(lireHeure('7:15')).toBe(435)
    expect(lireHeure('bof')).toBe(390)
  })
  it('donne le prochain, aussi autour du changement d’heure', () => {
    expect(new Date(prochain(mer, [1, 3, 5], 390, (i) => i === '2026-12-23')!).toISOString()).toBe('2026-12-25T11:30:00.000Z')
    expect(new Date(prochain(Date.parse('2027-03-13T12:00:00Z'), [0], 390, () => false)!).toISOString()).toBe('2027-03-14T10:30:00.000Z')
  })
})

describe('le bloc', () => {
  let t: TestContext
  afterEach(() => t?.close())
  const numero = (id: string, annonce = true): Numero => ({ v: 1, id, fait: 1, resume: 'Au menu : un test.', annonce, articles: [{ id: 'ia-1', rubrique: 'ia', place: 'une', titre: 'Un titre', paragraphes: ['Un.'], sources: [{ nom: 'M', url: 'https://m.ca/vieux' }] }] })
  const poser = (n: Numero) => {
    mkdirSync(join(t.ctx.dataDir, 'numeros'), { recursive: true })
    writeFileSync(join(t.ctx.dataDir, 'numeros', `${n.id}.json`), JSON.stringify(n))
  }

  it('fait un numéro au complet à l’heure dite, avec photo, et l’annonce une seule fois', async () => {
    let now = Date.parse('2026-12-23T11:06:00Z')
    const img = await sharp({ create: { width: 900, height: 500, channels: 3, background: 'red' } }).jpeg().toBuffer()
    const net = (async (u: string) => {
      const s = SOURCES.find((x) => x.url === u)
      const b = new URL(u)
      const rep = (corps: BodyInit, type: string) => new Response(corps, { headers: { 'content-type': type } })
      if (s) return rep(`<rss>${[0, 1, 2].map((i) => item(`Titre ${i}`, `https://${b.hostname}/${s.rubrique}${SOURCES.indexOf(s)}/${i}`)).join('')}</rss>`, 'application/rss+xml')
      if (b.pathname.endsWith('.jpg')) return rep(new Uint8Array(img), 'image/jpeg')
      return rep(`<meta property="og:image" content="https://${b.hostname}/p.jpg"><p>${'Un texte assez long pour un article. '.repeat(40)}</p>`, 'text/html')
    }) as unknown as typeof fetch
    const demandes: string[] = []
    t = makeTestContext('journal', {
      now: () => now, fetch: net, blocConfig: { battementMs: 5, claude: '/bin/claude' },
      run: async (_c, args, o) => {
        const entree = String(o?.input ?? '')
        demandes.push(entree)
        expect(args.join(' ')).not.toContain('Titre 0') // les données passent par l'entrée
        const lis = (nom: string) => JSON.parse(new RegExp(`<${nom}>\\n([\\s\\S]*?)\\n</${nom}>`).exec(entree)![1])
        const structured_output = entree.startsWith('<titres>')
          ? Object.fromEntries(['ia', 'quebec', 'metier'].map((r) => [r, { pleins: lis('titres').filter((x: any) => x.rubrique === r).slice(0, 3).map((x: any) => x.n), brefs: [] }]))
          : { articles: lis('sujets').map((x: any) => brut(x.n, 'Un paragraphe.')) }
        return { stdout: JSON.stringify({ structured_output }), stderr: '', code: 0 }
      },
    })
    await register(t.ctx)
    const c = t.client()
    c.sub('journal:etat')
    for (let i = 0; i < 200 && !c.value('journal:etat')?.numeros.length; i++) await tick(10)
    const e = c.value('journal:etat')
    expect(e.numeros[0]).toMatchObject({ id: '2026-12-23', photo: { fichier: 'ia-1.jpg', credit: 'The Verge' } })
    expect(e.numeros[0].titres).toHaveLength(9)
    expect(e.enCours).toBeNull()
    expect(demandes).toHaveLength(4)
    expect(t.notices).toEqual([]) // 6 h 06 : on se tait
    now = Date.parse('2026-12-23T11:30:00Z')
    await tick(40)
    expect(t.notices).toHaveLength(1)
    expect(t.notices[0].href).toBe('#/s/journal/2026-12-23')
    const r = await t.app.inject({ url: '/api/b/journal/photo/2026-12-23/ia-1.jpg' })
    expect([r.statusCode, r.headers['content-type']]).toEqual([200, 'image/jpeg'])
  })

  it('réessaie quatre fois au plus, puis le dit dans « À toi »', async () => {
    let now = Date.parse('2026-12-23T11:06:00Z')
    let appels = 0
    t = makeTestContext('journal', { now: () => now, blocConfig: { battementMs: 5 }, fetch: (async () => (appels++, new Response('', { status: 500 }))) as unknown as typeof fetch })
    await register(t.ctx)
    await tick(40)
    expect(appels).toBe(SOURCES.length) // pas d'acharnement
    for (let i = 0; i < 6; i++) {
      now += 11 * 60_000
      await tick(40)
    }
    expect(appels).toBe(SOURCES.length * 4)
    expect(t.atoi()[0]).toMatchObject({ severity: 'caution', title: 'Pas de journal ce matin' })
  })

  it('garde les avis, sert les numéros et refuse les chemins tordus', async () => {
    t = makeTestContext('journal', { now: () => Date.parse('2026-12-22T23:00:00Z') })
    poser(numero('2026-12-22'))
    writeFileSync(join(t.ctx.dataDir, 'numeros', 'casse.json'), '{')
    await register(t.ctx)
    const c = t.client()
    c.sub('journal:etat')
    await tick()
    expect(new Date(c.value('journal:etat').prochain).toISOString()).toBe('2026-12-23T11:30:00.000Z') // un par jour
    c.sub('journal:avis')
    c.sub('journal:numero:2026-12-22')
    c.sub('journal:numero:../../x')
    await tick()
    expect(c.value('journal:numero:2026-12-22').articles).toHaveLength(1)
    expect(c.value('journal:numero:../../x')).toBeNull()
    await c.act('journal', 'avis', { numero: '2026-12-22', article: 'ia-1', avis: 1 })
    expect(c.value('journal:avis')).toEqual({ '2026-12-22/ia-1': 1 })
    await c.act('journal', 'avis', { numero: '2026-12-22', article: 'ia-1', avis: null })
    expect(c.value('journal:avis')).toEqual({})
    await expect(c.act('journal', 'avis', { numero: '2026-12-22', article: 'zz', avis: 1 })).rejects.toThrow()
    await expect(c.act('journal', 'preparer')).rejects.toThrow('déjà prêt')
    for (const u of ['2026-12-22/..%2f..%2favis.json', '..%2fnumeros/2026-12-22.json', '2026-12-22/absent.jpg']) expect((await t.app.inject({ url: `/api/b/journal/photo/${u}` })).statusCode).toBe(404)
  })
})
