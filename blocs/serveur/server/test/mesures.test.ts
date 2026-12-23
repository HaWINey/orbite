import { describe, expect, it } from 'vitest'
import {
  Episode,
  debutTraine,
  heureQuebec,
  lireCoeurs,
  lireDf,
  lireLoadavg,
  lireMeminfo,
  lireNetDev,
  lireSadf,
  lireUptime,
  mediane,
  reechantillonner,
  sysstatFichiers,
  tauxReseau,
} from '../mesures.ts'

describe('lecture de /proc', () => {
  it('lit la charge 1/5/15 de /proc/loadavg', () => {
    expect(lireLoadavg('3.63 5.49 6.88 7/4645 1265678\n')).toEqual([3.63, 5.49, 6.88])
    expect(() => lireLoadavg('')).toThrow()
  })

  it('lit le temps en ligne de /proc/uptime (secondes)', () => {
    expect(lireUptime('70848.57 671237.58\n')).toBe(70848.57)
  })

  it('lit la mémoire : utilisée = totale − disponible', () => {
    const txt = 'MemTotal:       32758124 kB\nMemFree:          371296 kB\nMemAvailable:   23488752 kB\nBuffers: 1 kB\n'
    expect(lireMeminfo(txt)).toEqual({ total: 32758124 * 1024, utilise: (32758124 - 23488752) * 1024 })
  })

  it('compte les cœurs dans /proc/cpuinfo', () => {
    const txt = Array.from({ length: 12 }, (_, i) => `processor\t: ${i}\nmodel name\t: x\n`).join('\n')
    expect(lireCoeurs(txt)).toBe(12)
    expect(lireCoeurs('')).toBe(0)
  })

  it('lit /proc/net/dev sans lo, veth, br- ni docker', () => {
    const txt = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 326468232  889057    0    0    0     0          0         0 326468232  889057    0    0    0     0       0          0
  eno1: 85757692089 111249915    0 28642    0     0          0    167087 47409070904 111985982    0    0    0     0       0          0
tailscale0: 14933101  164228    0    0    0     0          0         0 531223616  278973    0    0    0     0       0          0
br-c1a12e06e1da: 66461764  112698    0    0    0     0          0         0 154792184  155481    0    0    0     0       0          0
docker0: 1 1 0 0 0 0 0 0 1 1 0 0 0 0 0 0
veth2fab289:     126       3    0    0    0     0          0         0    25514     360    0    0    0     0       0          0
`
    expect(lireNetDev(txt)).toEqual([
      { nom: 'eno1', rx: 85757692089, tx: 47409070904 },
      { nom: 'tailscale0', rx: 14933101, tx: 531223616 },
    ])
  })

  it('calcule le débit réseau entre deux lectures (octets par seconde)', () => {
    const avant = [{ nom: 'eno1', rx: 1000, tx: 500 }]
    const apres = [{ nom: 'eno1', rx: 3000, tx: 600 }, { nom: 'wg0', rx: 10, tx: 10 }]
    expect(tauxReseau(avant, apres, 2000)).toEqual([
      { nom: 'eno1', rx: 1000, tx: 50 },
      { nom: 'wg0', rx: 0, tx: 0 },
    ])
    // compteur remis à zéro (interface relancée) : jamais de débit négatif
    expect(tauxReseau([{ nom: 'eno1', rx: 5000, tx: 5000 }], [{ nom: 'eno1', rx: 10, tx: 10 }], 1000)).toEqual([{ nom: 'eno1', rx: 0, tx: 0 }])
  })
})

describe('lecture de df', () => {
  it('garde les vraies partitions, en octets', () => {
    const out = `Filesystem                              1-blocks           Used      Available Capacity Mounted on
/dev/mapper/ubuntu--vg-ubuntu--lv   500802019328   330528641024   144758800384      70% /
1:2:3                             47620898246656 28813899886592 16406813040640      64% /mnt/nas
/dev/sde2                             2040373248      195993600     1720229888      11% /boot
/dev/loop0 1000 1000 0 100% /snap/core22/3177
/dev/sdd1                         15873631350784  9610016206848  5463553441792      64% /mnt/disk 3
`
    expect(lireDf(out)).toEqual([
      { point: '/', taille: 500802019328, utilise: 330528641024, libre: 144758800384 },
      { point: '/mnt/nas', taille: 47620898246656, utilise: 28813899886592, libre: 16406813040640 },
      { point: '/boot', taille: 2040373248, utilise: 195993600, libre: 1720229888 },
      { point: '/mnt/disk 3', taille: 15873631350784, utilise: 9610016206848, libre: 5463553441792 },
    ])
  })
})

describe('historique sysstat', () => {
  it('lit la sortie de sadf -U -d -- -q (epoch en secondes → ms)', () => {
    const out = `# hostname;interval;timestamp;runq-sz;plist-sz;ldavg-1;ldavg-5;ldavg-15;blocked
monserveur;600;1797725401;13;4771;2.37;1.96;1.89;0
monserveur;600;1797726001;12;4763;0.72;1.40;1.73;0
monserveur;-1;1797726100;LINUX-RESTART	(12 CPU)
`
    expect(lireSadf(out)).toEqual([
      { t: 1797725401000, l: 2.37 },
      { t: 1797726001000, l: 0.72 },
    ])
  })

  it('choisit les fichiers d’hier et d’aujourd’hui (jour du serveur)', () => {
    const now = new Date(2026, 11, 1, 3, 0) // 1er décembre, heure locale du serveur
    expect(sysstatFichiers('/var/log/sysstat', now)).toEqual(['/var/log/sysstat/sa30', '/var/log/sysstat/sa01'])
  })

  it('rééchantillonne sur une grille régulière et bouche les trous', () => {
    const t0 = 1_000_000_000_000
    const m = 60_000
    const pts = [
      { t: t0 + 5 * m, l: 2 },
      { t: t0 + 25 * m, l: 6 }, // le créneau 10–20 min est vide : interpolé
      { t: t0 + 26 * m, l: 8 },
      { t: t0 - 60 * m, l: 99 }, // hors fenêtre
    ]
    expect(reechantillonner(pts, t0, t0 + 40 * m, 10 * m)).toEqual({ debut: t0, pas: 10 * m, l: [2, 4.5, 7, 7] })
    expect(reechantillonner([], t0, t0 + 40 * m, 10 * m)).toEqual({ debut: t0, pas: 10 * m, l: [] })
  })

  it('médiane (« d’habitude autour de »)', () => {
    expect(mediane([1, 9, 2, 3, 2])).toBe(2)
    expect(mediane([1, 2, 3, 4])).toBe(2.5)
    expect(mediane([])).toBeNull()
  })

  it('début de l’épisode élevé en cours dans l’historique', () => {
    const pts = [1, 9, 2, 9, 10, 11].map((l, i) => ({ t: i * 1000, l }))
    expect(debutTraine(pts, 8)).toBe(3000)
    expect(debutTraine([...pts, { t: 6000, l: 3 }], 8)).toBeNull()
    expect(debutTraine([], 8)).toBeNull()
  })
})

describe('épisode de charge', () => {
  it('commence au premier dépassement et se termine après le délai de grâce', () => {
    const e = new Episode(12, 120_000)
    expect(e.update(0, 5)).toBeNull()
    expect(e.update(1000, 13)).toBe(1000)
    expect(e.update(2000, 14)).toBe(1000)
    expect(e.update(3000, 4)).toBe(1000) // un creux bref ne coupe pas l'épisode
    expect(e.update(60_000, 13)).toBe(1000)
    expect(e.update(70_000, 3)).toBe(1000)
    expect(e.update(190_000, 3)).toBeNull()
  })

  it('reprend un épisode déjà commencé avant le démarrage', () => {
    const e = new Episode(12)
    expect(e.update(10_000, 13, 2000)).toBe(2000)
    expect(e.update(11_000, 13, 500)).toBe(2000)
  })

  it('l’historique ne sert qu’à la première mesure : un nouvel épisode commence maintenant', () => {
    const e = new Episode(12, 0)
    expect(e.update(10_000, 13, 2000)).toBe(2000)
    expect(e.update(20_000, 5, 2000)).toBeNull()
    expect(e.update(30_000, 13, 2000)).toBe(30_000)
  })

  it('l’historique est ignoré si la première mesure est sous le seuil', () => {
    const e = new Episode(12, 0)
    expect(e.update(10_000, 5, 2000)).toBeNull()
    expect(e.update(20_000, 13, 2000)).toBe(20_000)
  })
})

describe('heure du Québec', () => {
  it('formate « 17 h 20 » à l’heure de Montréal, même si le serveur est en UTC', () => {
    expect(heureQuebec(Date.UTC(2026, 11, 20, 22, 20))).toBe('17 h 20')
    expect(heureQuebec(Date.UTC(2026, 6, 1, 4, 5))).toBe('0 h 05')
  })
})
