import { describe, expect, it } from 'vitest'
import { browseUrl, loggedUrl, shQuote } from '../src/main/cli'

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

describe('shQuote', () => {
  it.each([
    ['C:/Program Files/snow/snow.exe', `'C:/Program Files/snow/snow.exe'`],
    ['/home/a$b/`x`/snow', `'/home/a$b/\`x\`/snow'`],
    [`/opt/it's/snow`, `'/opt/it'\\''s/snow'`]
  ])('quotes %s', (raw, expected) => {
    expect(shQuote(raw)).toBe(expected)
  })
})
