import { describe, expect, it } from 'vitest'
import { shellQuote } from '../src/main/commitMessage'
import { externalProtocolEntry, reviewCutoff } from '../src/main/snowconfig'

describe('reviewCutoff', () => {
  const now = Date.parse('2026-12-16T10:00:00Z')

  it('reads a relative age back from now', () => {
    expect(reviewCutoff('6mo', now)?.toISOString()).toBe('2026-06-16T10:00:00.000Z')
    expect(reviewCutoff('90d', now)?.toISOString()).toBe('2026-09-17T10:00:00.000Z')
    expect(reviewCutoff('2w', now)?.toISOString()).toBe('2026-12-02T10:00:00.000Z')
    expect(reviewCutoff(' 1Y ', now)?.toISOString()).toBe('2025-12-16T10:00:00.000Z')
  })

  it('clamps a month or year age to the end of a shorter month', () => {
    const endOfAugust = Date.parse('2026-08-31T10:00:00Z')
    expect(reviewCutoff('6mo', endOfAugust)?.toISOString()).toBe('2026-02-28T10:00:00.000Z')
    expect(reviewCutoff('1mo', Date.parse('2026-03-31T10:00:00Z'))?.toISOString()).toBe(
      '2026-02-28T10:00:00.000Z'
    )
    expect(reviewCutoff('1y', Date.parse('2028-02-29T10:00:00Z'))?.toISOString()).toBe(
      '2027-02-28T10:00:00.000Z'
    )
  })

  it('refuses a cutoff that is not in the past', () => {
    expect(reviewCutoff('0d', now)).toBeNull()
    expect(reviewCutoff('2026-12-17', now)).toBeNull()
    expect(reviewCutoff('2027-06-01', now)).toBeNull()
  })

  it('reads a fixed date', () => {
    expect(reviewCutoff('2026-03-01', now)?.toISOString()).toBe('2026-03-01T00:00:00.000Z')
  })

  it('clamps an age or date past the epoch to the epoch', () => {
    const epoch = new Date(0).toISOString()
    expect(reviewCutoff('300000y', now)?.toISOString()).toBe(epoch)
    expect(reviewCutoff('99999999999999999999d', now)?.toISOString()).toBe(epoch)
    expect(reviewCutoff('5000y', now)?.toISOString()).toBe(epoch)
    expect(reviewCutoff('1900-01-01', now)?.toISOString()).toBe(epoch)
  })

  it('refuses anything else', () => {
    expect(reviewCutoff('6 months', now)).toBeNull()
    expect(reviewCutoff('6m', now)).toBeNull()
    expect(reviewCutoff('2026-02-30', now)).toBeNull()
    expect(reviewCutoff('', now)).toBeNull()
  })
})

describe('externalProtocolEntry', () => {
  it('accepts a bare protocol and an origin-scoped one', () => {
    expect(externalProtocolEntry(' Slack: ')).toBe('slack:')
    expect(externalProtocolEntry('https://zoom.us  zoommtg:')).toBe('https://zoom.us zoommtg:')
  })

  it('refuses malformed origins and protocols', () => {
    expect(externalProtocolEntry('slack')).toBeNull()
    expect(externalProtocolEntry('null zoommtg:')).toBeNull()
    expect(externalProtocolEntry('https://zoom.us/path zoommtg:')).toBeNull()
    expect(externalProtocolEntry('file:///c zoommtg:')).toBeNull()
    expect(externalProtocolEntry('a b c:')).toBeNull()
  })
})

describe('shellQuote', () => {
  it('quotes only arguments the shell would split or interpret', () => {
    expect(shellQuote('-p')).toBe('-p')
    expect(shellQuote('C:/Users/a b/x.txt')).toBe('"C:/Users/a b/x.txt"')
    expect(shellQuote('a&b')).toBe('"a&b"')
  })

  it('refuses an embedded quote', () => {
    expect(() => shellQuote('a"b')).toThrow()
  })
})
