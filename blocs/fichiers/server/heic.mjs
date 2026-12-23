// HEIC (iPhone) → pixels bruts. Dans un processus à part : le décodage bloquerait Orbite (terminaux) 1 à 3 secondes.
import { readFile, writeFile } from 'node:fs/promises'
import decode from 'heic-decode'

const [, , src, dst] = process.argv
const { width, height, data } = await decode({ buffer: await readFile(src) })
await writeFile(dst, data)
console.log(JSON.stringify({ width, height }))
