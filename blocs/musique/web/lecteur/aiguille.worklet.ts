/**
 * Le son sous l'aiguille : ce code tourne dans le fil audio du navigateur (AudioWorklet), d'où le texte.
 * Il lit la chanson à la vitesse de la main, dans les deux sens. Positions en secondes à l'entrée, en échantillons dedans.
 *   { son, taux }  la chanson en mono       { cible }      la main est rendue là
 *   { pose }       l'aiguille se pose ici   { libre }      1 = le disque tourne seul, 0 = la main le tient
 *   { begaie }     bégaie `begaie` secondes { cale }       se recale sur le vrai lecteur, puis s'efface
 *   { stop }       s'efface
 */
export const CODE = `
class Aiguille extends AudioWorkletProcessor {
  constructor() {
    super()
    this.d = null; this.r = 1; this.p = 0; this.c = 0; this.v = 0; this.libre = false
    this.g = 0; this.but = 0; this.b = 0; this.bn = 0; this.b0 = 0; this.h = 0; this.n = 0; this.n2 = 0
    this.port.onmessage = ({ data: m }) => {
      const s = (x) => x * sampleRate
      if (m.son) { this.d = m.son; this.r = m.taux / sampleRate }
      if (m.vide) this.d = null
      if (m.pose !== undefined) { this.p = this.c = s(m.pose); this.v = 0; this.but = 1; this.b = 0; this.libre = false }
      if (m.cible !== undefined) this.c = s(m.cible)
      if (m.libre !== undefined) this.libre = !!m.libre
      if (m.begaie) { this.b = this.bn = s(m.begaie); this.b0 = this.p }
      if (m.cale !== undefined) { this.p = s(m.cale); this.v = 1; this.b = 0; this.libre = true; this.but = 0 }
      if (m.stop) this.but = 0
    }
  }
  lit(p) {
    const x = p * this.r, i = Math.floor(x), d = this.d
    if (!d || i < 0 || i + 1 >= d.length) return 0
    return d[i] + (d[i + 1] - d[i]) * (x - i)
  }
  process(_, [[o]]) {
    const K = 1 / (0.012 * sampleRate), L = 1 / (0.004 * sampleRate), R = 1 / (0.03 * sampleRate), G = 1 / (0.04 * sampleRate)
    for (let i = 0; i < o.length; i++) {
      this.g += Math.max(-G, Math.min(G, this.but - this.g))
      if (this.b > 0) {
        // Le bégaiement : la même tranche, de plus en plus courte, en gros échantillons.
        const f = 1 - this.b / this.bn, t = this.bn - this.b
        const l = sampleRate * (f < 0.5 ? 0.11 : f < 0.75 ? 0.055 : 0.0275)
        const q = t % l
        if (i % 5 === 0) this.h = this.lit(this.b0 + q)
        const bord = Math.min(1, q / 90, (l - q) / 90)
        o[i] = this.h * bord * this.g
        if (--this.b <= 0) { this.p = this.c = this.b0 + this.bn; this.v = 1 }
        continue
      }
      if (this.libre) this.v += (1 - this.v) * R
      else this.v += ((this.c - this.p) * K - this.v) * L
      this.p += this.v
      const a = Math.abs(this.v)
      // Le frottement dans le sillon : seul tant que la chanson n'est pas décodée, presque rien ensuite.
      this.n += (Math.random() * 2 - 1 - this.n) * Math.min(0.6, 0.08 + a * 0.09)
      this.n2 += (this.n - this.n2) * 0.03
      const frotte = this.libre ? 0 : (this.n - this.n2) * Math.min(1, a / 4) * (this.d ? 0.05 : 0.35)
      o[i] = (this.lit(this.p) * Math.min(1, a * 1.6) + frotte) * this.g
    }
    return true
  }
}
registerProcessor('aiguille', Aiguille)
`
