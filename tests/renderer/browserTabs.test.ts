import { describe, expect, it } from 'vitest'
import { browserTabShowing, type Tab } from '../../src/renderer/src/appModel'

const tabs: Tab[] = [
  { kind: 'browser', id: 1, url: 'https://github.com/o/r/pull/1' },
  { kind: 'browser', id: 2, url: 'https://github.com/o/r/pull/2' }
]

describe('browserTabShowing', () => {
  it('finds a tab by its opened url, ignoring hash and trailing slash', () => {
    expect(browserTabShowing(tabs, {}, 'https://github.com/o/r/pull/2/')).toBe(2)
    expect(browserTabShowing(tabs, {}, 'https://github.com/o/r/pull/1#top')).toBe(1)
  })

  it('prefers where the tab has navigated to', () => {
    const urls = { 1: 'https://github.com/o/r/pull/3' }
    expect(browserTabShowing(tabs, urls, 'https://github.com/o/r/pull/1')).toBeUndefined()
    expect(browserTabShowing(tabs, urls, 'https://github.com/o/r/pull/3')).toBe(1)
  })

  it('returns undefined when no tab shows the page', () => {
    expect(browserTabShowing(tabs, {}, 'https://github.com/o/r/pull/9')).toBeUndefined()
  })
})
