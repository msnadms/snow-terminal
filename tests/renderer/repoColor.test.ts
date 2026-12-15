import { describe, expect, it } from 'vitest'
import { repoColor, themeGroupPalette } from '@renderer/repoColor'

const syntax = {
  comment: '#6b6b6b',
  keyword: '#9d8dce',
  string: '#5fd97a',
  number: '#cba886',
  function: '#7ea5c8',
  className: '#5fd9c4',
  variable: '#e6e6e6',
  constant: '#cba886',
  operator: '#5fd9c4',
  punctuation: '#a3a3a3',
  tag: '#ff6b6b',
  attrName: '#5fd9c4',
  regex: '#ff8ad8'
}

type ThemeColors = Parameters<typeof themeGroupPalette>[0]

const theme = (git: { lanes: string[]; groups?: string[] }): ThemeColors =>
  ({ git, syntax }) as ThemeColors

describe('themeGroupPalette', () => {
  it('uses git.groups alone when the theme sets it', () => {
    expect(
      themeGroupPalette(theme({ lanes: ['#ff6b6b'], groups: ['#7ea5c8', '#9d8dce', '#808080'] }))
    ).toEqual(['#7ea5c8', '#9d8dce', '#808080'])
  })

  it('dedupes git.groups case-insensitively', () => {
    expect(themeGroupPalette(theme({ lanes: [], groups: ['#7EA5C8', '#7ea5c8'] }))).toEqual([
      '#7EA5C8'
    ])
  })

  it('falls back to lanes and syntax colors without greys', () => {
    const palette = themeGroupPalette(theme({ lanes: ['#7ea5c8', '#e8d55e'] }))
    expect(palette).toContain('#e8d55e')
    expect(palette).toContain('#5fd9c4')
    expect(palette).not.toContain('#6b6b6b')
    expect(palette).not.toContain('#e6e6e6')
    expect(palette.filter((color) => color === '#7ea5c8')).toHaveLength(1)
  })
})

describe('repoColor', () => {
  it('only hands out git.groups colors while they last', () => {
    const groups = ['#7ea5c8', '#9d8dce', '#b998cd']
    const colors = groups.map((_, i) => repoColor(`C:/repos/group-${i}`, groups))
    expect([...colors].sort()).toEqual([...groups].sort())
  })

  it('keeps a repo on the color it was first given', () => {
    const groups = ['#7ea5c8', '#9d8dce']
    const first = repoColor('C:/repos/kept', groups)
    repoColor('C:/repos/other', groups)
    expect(repoColor('c:\\repos\\kept\\', groups)).toBe(first)
  })

  it('keeps colors distinct past the palette and its first lightness variants', () => {
    const groups = ['#7ea5c8', '#9d8dce', '#b998cd']
    const colors = Array.from({ length: 15 }, (_, i) => repoColor(`C:/repos/many-${i}`, groups))
    expect(new Set(colors).size).toBe(colors.length)
  })
})
