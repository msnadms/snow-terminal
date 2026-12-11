import { describe, expect, it } from 'vitest'
import { browseUrl, loggedUrl } from '../src/main/cli'

describe('browseUrl', () => {
  it.each([
    ['https://example.com', 'https://example.com/'],
    ['http://localhost:5173/app?a=1&b=2', 'http://localhost:5173/app?a=1&b=2']
  ])('accepts %s', (raw, expected) => {
    expect(browseUrl(raw)).toBe(expected)
  })

  it.each(['example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'slack://open', ''])(
    'refuses %s',
    (raw) => {
      expect(browseUrl(raw)).toBeNull()
    }
  )
})

describe('loggedUrl', () => {
  it('drops the query and fragment', () => {
    expect(loggedUrl('https://app.example.com/callback?code=secret&state=x#frag')).toBe(
      'https://app.example.com/callback'
    )
  })

  it.each([
    ['localhost:5173/app?token=x', 'localhost:5173/app'],
    ['file:///etc/passwd', 'file:///etc/passwd']
  ])('keeps a refused argument up to its query: %s', (raw, expected) => {
    expect(loggedUrl(raw)).toBe(expected)
  })
})
