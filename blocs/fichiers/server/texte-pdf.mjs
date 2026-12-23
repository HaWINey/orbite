// Le texte d'un PDF, sur la sortie. Dans son propre processus : un PDF abîmé ne touche pas Orbite.
import { readFile } from 'node:fs/promises'
import { getDocumentProxy } from 'unpdf'

const MAX = 400_000
const pdf = await getDocumentProxy(new Uint8Array(await readFile(process.argv[2])), { verbosity: 0 })
let n = 0
for (let i = 1; i <= pdf.numPages && n < MAX; i++) {
  const page = await pdf.getPage(i)
  const { items } = await page.getTextContent()
  const t = items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : '') : '')).join(' ').replace(/\s+/g, ' ')
  n += t.length
  process.stdout.write(t + '\n')
  page.cleanup()
}
