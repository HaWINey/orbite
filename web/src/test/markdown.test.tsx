import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dataSpec, loaders, Markdown, renderMarkdown, vegaConfig } from '../core/Markdown.tsx'

afterEach(cleanup)

describe('renderMarkdown', () => {
  it('tableaux GFM, code coloré, liens dans un nouvel onglet, rien de dangereux', () => {
    const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n```python\ndef f(): return 1\n```\n\n[doc](https://exemple.org) <img src=x onerror=alert(1)> <script>x</script>')
    expect(html).toContain('<table>')
    expect(html).toContain('<span class="hljs-keyword">def</span>')
    expect(html).toContain('target="_blank"')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('<script')
  })

  it('un bloc mermaid garde son code en attendant le dessin', () => {
    const html = renderMarkdown('```mermaid\ngraph TD; A-->B\n```')
    expect(html).toContain('class="cl-mermaid"')
    expect(html).toContain(`data-src="${encodeURIComponent('graph TD; A-->B')}"`)
  })

  it('vega-lite et json de données deviennent des graphiques ; un json ordinaire reste du code', () => {
    expect(renderMarkdown('```vega-lite\n{"mark":"bar"}\n```')).toContain('class="cl-chart"')
    expect(renderMarkdown('```json\n[{"mois":"jan","leads":3},{"mois":"fév","leads":5}]\n```')).toContain('class="cl-chart"')
    expect(renderMarkdown('```json\n{"nom":"crm"}\n```')).not.toContain('cl-chart')
  })
})

describe('dataSpec', () => {
  it('barres par catégorie, ligne pour des dates, séries multiples repliées', () => {
    expect(dataSpec([{ m: 'a', n: 1 }, { m: 'b', n: 2 }])).toMatchObject({ mark: { type: 'bar' }, encoding: { x: { field: 'm' }, y: { field: 'n' } } })
    expect(dataSpec([{ d: '2026-12-01', n: 1 }, { d: '2026-12-02', n: 2 }])).toMatchObject({ mark: { type: 'line' }, encoding: { x: { type: 'temporal' } } })
    expect(dataSpec([{ m: 'a', x: 1, y: 2 }, { m: 'b', x: 3, y: 4 }])).toMatchObject({ transform: [{ fold: ['x', 'y'] }] })
    expect(dataSpec([{ m: 'a' }, { m: 'b' }])).toBeNull()
    expect(dataSpec({ a: 1 })).toBeNull()
  })
})

describe('vegaConfig', () => {
  it('prend ses couleurs dans les jetons', () => {
    const k = { ink: 'I', ink2: 'I2', ink3: 'I3', line: 'L', deep: 'D', mid: 'M', calm: 'C', caution: 'A', light: 'LI', fault: 'F' } as any
    const c = vegaConfig(k)
    expect(c.mark.color).toBe('M')
    expect(c.range.category).toEqual(['M', 'C', 'A', 'LI', 'I3', 'F'])
    expect(c.axis.labelColor).toBe('I2')
  })
})

describe('<Markdown>', () => {
  it('charge Mermaid et Vega à la demande seulement', async () => {
    const render1 = vi.fn(async () => ({ svg: '<svg><text>A</text></svg>' }))
    const embed = vi.fn(async () => undefined)
    const m = vi.spyOn(loaders, 'mermaid').mockResolvedValue({ initialize: vi.fn(), render: render1 })
    const v = vi.spyOn(loaders, 'vega').mockResolvedValue(embed)
    render(<Markdown text="Bonjour" />)
    expect(m).not.toHaveBeenCalled()
    render(<Markdown text={'```mermaid\ngraph TD; A-->B\n```\n\n```vega-lite\n{"mark":"bar"}\n```'} />)
    await vi.waitFor(() => expect(embed).toHaveBeenCalled())
    expect(render1).toHaveBeenCalledWith(expect.stringMatching(/^cl-mermaid-/), 'graph TD; A-->B')
    expect(document.querySelector('.cl-mermaid.ok svg')).toBeTruthy()
    expect((embed.mock.calls[0] as any[])[1]).toEqual({ mark: 'bar' })
    m.mockRestore()
    v.mockRestore()
  })
})
