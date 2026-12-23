import { describe, expect, it } from 'vitest'

describe('fumée web', () => {
  it('a un document', () => {
    expect(document.createElement('div').tagName).toBe('DIV')
  })
})
