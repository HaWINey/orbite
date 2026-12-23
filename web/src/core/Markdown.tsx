/**
 * Le texte de Claude, mis en page comme dans Claude Code : Markdown (tableaux GFM), code coloré (highlight.js,
 * couleurs = jetons du thème), diagrammes Mermaid et graphiques Vega-Lite chargés à la demande.
 * Un bloc ```json de données (liste d'objets avec des nombres) devient aussi un graphique.
 * Tout passe par DOMPurify : le texte vient d'un modèle et peut citer du HTML.
 */
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import ini from 'highlight.js/lib/languages/ini'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import { Marked } from 'marked'
import { memo, useEffect, useMemo, useRef } from 'react'
import { readTokens, type Tokens } from './pixels.ts'
import './markdown.css'

for (const [name, lang] of Object.entries({ bash, css, diff, dockerfile, ini, javascript, json, markdown, python, sql, typescript, xml, yaml })) {
  hljs.registerLanguage(name, lang)
}
hljs.registerAliases(['ts', 'tsx', 'mts'], { languageName: 'typescript' })
hljs.registerAliases(['js', 'jsx', 'mjs', 'cjs'], { languageName: 'javascript' })
hljs.registerAliases(['sh', 'shell', 'zsh', 'console'], { languageName: 'bash' })
hljs.registerAliases(['html', 'svg', 'vue'], { languageName: 'xml' })
hljs.registerAliases(['yml'], { languageName: 'yaml' })
hljs.registerAliases(['py'], { languageName: 'python' })
hljs.registerAliases(['toml', 'env'], { languageName: 'ini' })

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Coloration d'un bout de code (langue inconnue : texte brut). */
export function highlight(code: string, lang?: string): string {
  const l = (lang ?? '').toLowerCase()
  if (l && hljs.getLanguage(l)) {
    try {
      return hljs.highlight(code, { language: l, ignoreIllegals: true }).value
    } catch {
      /* repli : texte brut */
    }
  }
  return esc(code)
}

/** Une liste d'objets avec au moins un champ numérique → une spec Vega-Lite (barres, ou ligne si dates). */
export function dataSpec(v: unknown): Record<string, unknown> | null {
  if (!Array.isArray(v) || v.length < 2 || v.length > 500) return null
  if (!v.every((r) => r && typeof r === 'object' && !Array.isArray(r))) return null
  const keys = Object.keys(v[0] as object)
  const all = (k: string, f: (x: unknown) => boolean) => v.every((r: any) => f(r[k]))
  const nums = keys.filter((k) => all(k, (x) => typeof x === 'number' && Number.isFinite(x))).slice(0, 4)
  if (!nums.length) return null
  const x = keys.find((k) => !nums.includes(k) && all(k, (s) => typeof s === 'string' || typeof s === 'number'))
  const dates = !!x && all(x, (s) => typeof s === 'string' && /^\d{4}-\d{2}(-\d{2})?([T ].*)?$/.test(s))
  const base: Record<string, unknown> = {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    data: { values: v },
    width: 'container',
    height: 180,
    mark: dates ? { type: 'line', point: true } : { type: 'bar' },
  }
  const xEnc = x ? { field: x, type: dates ? 'temporal' : 'nominal', sort: null, title: x } : { field: '__i', type: 'ordinal', title: '' }
  if (!x) base.transform = [{ window: [{ op: 'row_number', as: '__i' }] }]
  if (nums.length === 1) base.encoding = { x: xEnc, y: { field: nums[0], type: 'quantitative', title: nums[0] } }
  else {
    base.transform = [...((base.transform as unknown[]) ?? []), { fold: nums, as: ['série', 'valeur'] }]
    base.encoding = {
      x: xEnc,
      y: { field: 'valeur', type: 'quantitative', title: '' },
      color: { field: 'série', type: 'nominal', title: '' },
      ...(dates ? {} : { xOffset: { field: 'série' } }),
    }
  }
  return base
}

const VEGA_LANGS = new Set(['vega-lite', 'vegalite', 'vl', 'vega'])

const marked = new Marked({ gfm: true, breaks: false })
marked.use({
  renderer: {
    code({ text, lang }) {
      const l = (lang ?? '').trim().split(/\s+/)[0].toLowerCase()
      if (l === 'mermaid') return `<div class="cl-mermaid" data-src="${encodeURIComponent(text)}"><pre class="cl-code"><code>${esc(text)}</code></pre></div>`
      let spec: unknown = null
      if (VEGA_LANGS.has(l)) spec = safeJson(text)
      else if (l === 'json') {
        const v = safeJson(text)
        spec = v && typeof v === 'object' && typeof (v as any).$schema === 'string' && /vega/.test((v as any).$schema) ? v : null
        if (!spec) {
          const d = dataSpec(v)
          if (d) {
            return `<div class="cl-chart" data-spec="${encodeURIComponent(JSON.stringify(d))}"></div><details class="cl-src"><summary>données</summary>${codeBlock(text, 'json')}</details>`
          }
        }
      }
      if (spec) return `<div class="cl-chart" data-spec="${encodeURIComponent(JSON.stringify(spec))}"></div><details class="cl-src"><summary>spec</summary>${codeBlock(text, 'json')}</details>`
      return codeBlock(text, l)
    },
  },
})

function codeBlock(text: string, lang: string) {
  return `<pre class="cl-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code class="hljs">${highlight(text, lang)}</code></pre>`
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

let hooked = false
function purify(html: string): string {
  if (!hooked) {
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank')
        node.setAttribute('rel', 'noopener noreferrer')
      }
    })
    hooked = true
  }
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'] })
}

export function renderMarkdown(text: string): string {
  return purify(marked.parse(text, { async: false }) as string)
}

/* ---------- Mermaid et Vega : chargés seulement quand un bloc en a besoin ---------- */

type MermaidApi = { initialize(c: object): void; render(id: string, src: string): Promise<{ svg: string }> }
type EmbedFn = (el: HTMLElement, spec: object, opts: object) => Promise<unknown>

/** Chargeurs (remplaçables en test). */
export const loaders = {
  mermaid: async (): Promise<MermaidApi> => (await import('mermaid')).default as unknown as MermaidApi,
  vega: async (): Promise<EmbedFn> => (await import('vega-embed')).default as unknown as EmbedFn,
}

const font = () => (typeof document !== 'undefined' ? getComputedStyle(document.body).fontFamily : 'monospace')

function mermaidConfig(k: Tokens) {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    fontFamily: font(),
    themeVariables: {
      background: k.panel,
      mainBkg: k.panel,
      primaryColor: k.panel,
      primaryTextColor: k.ink,
      primaryBorderColor: k.ink,
      secondaryColor: k.panel,
      tertiaryColor: k.panel,
      lineColor: k.ink2,
      textColor: k.ink,
      noteBkgColor: k.panel,
      noteTextColor: k.ink,
      edgeLabelBackground: k.panel,
      fontFamily: font(),
    },
  }
}

export function vegaConfig(k: Tokens) {
  const f = font()
  return {
    background: null,
    font: f,
    view: { stroke: k.line, strokeOpacity: 0.25 },
    axis: { labelColor: k.ink2, titleColor: k.ink, gridColor: k.line, gridOpacity: 0.15, domainColor: k.line, tickColor: k.line, labelFont: f, titleFont: f },
    legend: { labelColor: k.ink2, titleColor: k.ink, labelFont: f, titleFont: f },
    title: { color: k.ink, font: f },
    mark: { color: k.mid },
    range: { category: [k.mid, k.calm, k.caution, k.light, k.ink3, k.fault] },
  }
}

let mermaidN = 0

async function enhance(root: HTMLElement) {
  const k = readTokens()
  for (const el of root.querySelectorAll<HTMLElement>('.cl-mermaid:not([data-done])')) {
    el.dataset.done = '1'
    try {
      const m = await loaders.mermaid()
      m.initialize(mermaidConfig(k))
      const { svg } = await m.render(`cl-mermaid-${++mermaidN}`, decodeURIComponent(el.dataset.src ?? ''))
      el.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'] })
      el.classList.add('ok')
    } catch {
      el.classList.add('err') // le code reste affiché
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('.cl-chart:not([data-done])')) {
    el.dataset.done = '1'
    try {
      const embed = await loaders.vega()
      const spec = JSON.parse(decodeURIComponent(el.dataset.spec ?? '%7B%7D'))
      await embed(el, spec, { actions: false, renderer: 'svg', config: vegaConfig(k) })
      el.classList.add('ok')
    } catch {
      el.classList.add('err')
      el.textContent = 'Graphique illisible.'
    }
  }
}

/** Un texte Markdown de Claude (mémorisé : on ne refait le rendu que si le texte change). */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current && /cl-(mermaid|chart)/.test(html)) void enhance(ref.current)
  }, [html])
  return <div ref={ref} className="cl-md" dangerouslySetInnerHTML={{ __html: html }} />
})
