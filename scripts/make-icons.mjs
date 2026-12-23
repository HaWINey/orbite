// Dessine les icônes de l'app (hublot en pixels, couleurs de midi) : node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const C = {
  ground: [0xf4, 0xfb, 0xfb], hero: [0xdf, 0xf7, 0xf7], rim: [0x0b, 0x2a, 0x3a], rim2: [0x6f, 0xe3, 0xdc],
  sky: [0xbf, 0xee, 0xf3], sky2: [0xe9, 0xfb, 0xfb], sun: [0xff, 0xb3, 0x47], foam: [0xff, 0xff, 0xff],
  light: [0x6f, 0xe3, 0xdc], mid: [0x16, 0xa9, 0xbd], deep: [0x0a, 0x5f, 0x80], night: [0x0b, 0x2a, 0x3a], flag: [0xff, 0x5a, 0x3c],
}
const dither = (x, y) => ((x + y) & 1) === 0

/** Grille logique N×N : fond, hublot avec rivets, ciel, soleil, mer, aiguilles (10 h 10). */
function porthole(N, pad) {
  const g = Array.from({ length: N }, () => Array(N).fill(C.ground))
  const set = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < N && y < N) g[y][x] = c }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) g[y][x] = y < N * 0.55 ? C.hero : C.ground
  const c = N / 2, R = N / 2 - pad, ri = R - Math.max(2, Math.round(N / 14)), hz = c + N / 16
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c)
    if (d > R) continue
    if (d > ri) {
      const a = Math.atan2(y - c, x - c)
      const riv = Math.abs((((a + Math.PI) / (Math.PI / 4)) % 1) - 0.5) < 0.09 && d > ri + 1 && d < R - 1
      set(x, y, riv ? C.rim2 : d > R - 1 || d < ri + 1 ? C.rim : dither(x, y) ? C.rim : C.rim2)
      continue
    }
    if (y < hz) { set(x, y, y < hz - ri * 0.5 ? C.sky : dither(x, y) ? C.sky : C.sky2); continue }
    const w = hz + Math.round(Math.sin(x * 0.5) * 0.6), dd = y - w
    set(x, y, y < w ? C.sky2 : dd === 0 ? C.foam : dd < 2 ? C.light : dd < 4 ? (dither(x, y) ? C.light : C.mid) : dither(x, y) ? C.mid : C.deep)
  }
  const sx = c + ri * 0.4, sy = hz - ri * 0.5, r = Math.max(1.5, N / 18)
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) set(sx + x, sy + y, C.sun)
  const hand = (ang, len, col) => { for (let i = 0; i <= len; i += 0.5) set(c + Math.sin(ang) * i, c - Math.cos(ang) * i, col) }
  hand((10 / 12) * Math.PI * 2, ri * 0.5, C.night)
  hand((2 / 12) * Math.PI * 2, ri * 0.78, C.night)
  set(c - 0.5, c - 0.5, C.flag)
  return g
}

function png(grid, size) {
  const N = grid.length, k = size / N
  const raw = Buffer.alloc((size * 3 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const p = grid[Math.floor(y / k)][Math.floor(x / k)], o = y * (size * 3 + 1) + 1 + x * 3
      raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]
    }
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const out = new URL('../web/public/', import.meta.url)
writeFileSync(new URL('icon-192.png', out), png(porthole(48, 3), 192))
writeFileSync(new URL('icon-512.png', out), png(porthole(64, 4), 512))
writeFileSync(new URL('icon-512-maskable.png', out), png(porthole(64, 10), 512))
writeFileSync(new URL('apple-touch-icon.png', out), png(porthole(60, 5), 180))
console.log('icônes écrites dans web/public/')
